// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The decision endpoints of serve: `GET /api/decisions` lists the decisions of the graphs, and
// `POST /api/decisions/answer` records the answer of a person. The answer is a write, so the module
// checks the request before it reads the body: the Host and the Origin header, the method, the secret
// token of the server run, the content type, the size and the shape of the body.
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { dirname, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SAFE_DECISION_ID, type DecisionAnswerBody, type DecisionAnswerResult, type DecisionsGraphPayload, type DecisionsPayload } from '@semspec/core';
import { Refusal, checkReadRequest, checkWriteRequest, parseJsonObject, readBody, requireText, sendJson, sendRefusal } from './api-guard';
import { answerDecision, decisionLogPath, readDecisions, readDecisionsRepaired } from './decisions';
import { loadProfile } from './inputs';

// The shared checks of the write endpoints live in api-guard.ts. These names stay available from this module.
export { MAX_BODY, TOKEN_HEADER, apiOriginProblem, hostAllowed, tokenMatches } from './api-guard';

const MAX_NAME = 100;

// A graph of the server. The paths are absolute.
export interface DecisionGraphRef {
  id: string;
  label: string;
  graphPath: string;
  profilePath: string;
  exclude: string[];
}

// What the decision endpoints need from the server.
export interface DecisionsHost {
  graphs: () => DecisionGraphRef[];
}

export interface DecisionsOptions {
  // The name that the server records for a person. A test sets it. Without it the server asks git, then the operating system.
  person?: string;
  // The clock of the answers, as an ISO 8601 text.
  now?: () => string;
}

// ---------- the person ----------

// The name from `git config user.name` in a folder, or undefined. It runs git with an argument list and no shell.
// The variables that point git to another repository are removed, so the answer is that of the folder.
export function gitUserName(dir: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const clean: NodeJS.ProcessEnv = { ...env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete clean[name];
  try {
    const out = execFileSync('git', ['config', 'user.name'], { cwd: dir, env: clean, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

// The user name of the operating system, or undefined.
function systemUserName(): string | undefined {
  try {
    return userInfo().username.trim() || undefined;
  } catch {
    return undefined;
  }
}

// The name of the person who answers on this server: the option, then git, then the operating system.
export function personName(dir: string, option?: string, env: NodeJS.ProcessEnv = process.env): string {
  const name = option?.trim() || gitUserName(dir, env) || systemUserName() || 'person';
  return name.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, MAX_NAME);
}

const KEYS = ['graph', 'id', 'choice', 'other', 'reason'];

// The body of an answer. It throws a Refusal with the status 400 when the body is not a JSON object with the expected fields.
function parseBody(text: string): DecisionAnswerBody {
  const body = parseJsonObject(text, KEYS);
  for (const key of ['graph', 'id']) requireText(body, key);
  for (const key of ['choice', 'other', 'reason']) requireText(body, key, true);
  return body as unknown as DecisionAnswerBody;
}

// ---------- the answers ----------

// The decisions of the graphs that have the profile key `decisions`. A graph with no such key is left out.
// A graph with an unreadable log or profile has its own error, and the other graphs stay in the answer.
export function listDecisions(graphs: DecisionGraphRef[], person: string): DecisionsPayload {
  const out: DecisionsGraphPayload[] = [];
  for (const g of graphs) {
    try {
      const profile = loadProfile(g.profilePath);
      if (!profile.decisions) continue;
      out.push({ id: g.id, label: g.label, decisions: readDecisionsRepaired({ graphPath: resolve(g.graphPath), profileDir: dirname(resolve(g.profilePath)), profile, exclude: g.exclude }, g.profilePath) });
    } catch (e) {
      out.push({ id: g.id, label: g.label, error: (e as Error).message });
    }
  }
  return { person, graphs: out };
}

// The path of the decision log of each graph that has the key `decisions`. The server watches these paths.
// A graph whose profile cannot be read gives none.
export function decisionLogPaths(graphs: DecisionGraphRef[]): string[] {
  const out: string[] = [];
  for (const g of graphs) {
    try {
      const profile = loadProfile(g.profilePath);
      if (profile.decisions) out.push(decisionLogPath({ graphPath: resolve(g.graphPath), profileDir: dirname(resolve(g.profilePath)), profile }));
    } catch {
      // The profile or the log path is not valid. The list reports it.
    }
  }
  return out;
}

// Records the answer of a person. It returns the status and the body.
function answer(body: DecisionAnswerBody, graphs: DecisionGraphRef[], person: string, now: string): { status: number; body: DecisionAnswerResult } {
  const ref = graphs.find((g) => g.id === body.graph);
  if (!ref) throw new Refusal(404, `Unknown graph "${body.graph}".`);
  let found;
  try {
    const profile = loadProfile(ref.profilePath);
    if (!profile.decisions) throw new Refusal(404, `The graph "${body.graph}" has no key "decisions" in its profile.`);
    found = readDecisions({ graphPath: resolve(ref.graphPath), profileDir: dirname(resolve(ref.profilePath)), profile }).find((d) => d.id === body.id);
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal(400, (e as Error).message);
  }
  if (!found || !SAFE_DECISION_ID.test(body.id)) throw new Refusal(404, `Unknown decision "${body.id}" in the graph "${body.graph}".`);
  const hasOther = body.other !== undefined && body.other.trim() !== '';
  if (hasOther && !(body.reason ?? '').trim()) throw new Refusal(400, 'An answer in other words needs a reason.');
  try {
    const { decision } = answerDecision({ graphPath: ref.graphPath, profilePath: ref.profilePath, exclude: ref.exclude, id: body.id, person, choice: body.choice, other: body.other, reason: body.reason, time: now });
    return { status: 200, body: { graph: body.graph, decision } };
  } catch (e) {
    // A system error such as a full disk is not a fault of the request.
    if (typeof (e as NodeJS.ErrnoException).code === 'string') throw e;
    throw new Refusal(400, (e as Error).message);
  }
}

// Serves the 2 endpoints. The caller passes a request whose path is under `/api/decisions`. The function answers it.
// `bind` and `port` are the address that the server listens on. `token` is the secret of the server run.
export async function handleDecisions(req: IncomingMessage, res: ServerResponse, path: string, host: DecisionsHost, options: DecisionsOptions, token: string, address: { bind: string; port: number }, person: () => string): Promise<boolean> {
  if (path !== '/api/decisions' && path !== '/api/decisions/answer') return false;
  try {
    if (path === '/api/decisions') {
      checkReadRequest(req, address);
      sendJson(res, 200, listDecisions(host.graphs(), person()));
      return true;
    }
    checkWriteRequest(req, address, token);
    const body = parseBody(await readBody(req));
    const done = answer(body, host.graphs(), person(), (options.now ?? (() => new Date().toISOString()))());
    sendJson(res, done.status, done.body);
  } catch (e) {
    if (e instanceof Refusal) sendRefusal(req, res, e);
    else sendJson(res, 500, { error: (e as Error).message });
  }
  return true;
}
