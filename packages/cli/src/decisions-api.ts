// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The decision endpoints of serve: `GET /api/decisions` lists the decisions of the graphs, and
// `POST /api/decisions/answer` records the answer of a person. The answer is a write, so the module
// checks the request before it reads the body: the Host and the Origin header, the method, the secret
// token of the server run, the content type, the size and the shape of the body.
import { execFileSync } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { userInfo } from 'node:os';
import { dirname, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SAFE_DECISION_ID, type DecisionAnswerBody, type DecisionAnswerResult, type DecisionsGraphPayload, type DecisionsPayload } from '@semspec/core';
import { answerDecision, decisionLogPath, readDecisions, readDecisionsRepaired } from './decisions';
import { loadProfile } from './inputs';

// The header of the secret token of a server run.
export const TOKEN_HEADER = 'x-semspec-token';
// The largest body of an answer, in bytes.
export const MAX_BODY = 64 * 1024;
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

// ---------- the checks of the request ----------

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);
const isIpLiteral = (name: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(':');

// Splits the Host header into a name and a port. It returns undefined for a header that is not valid.
function splitHost(value: string): { name: string; port: string } | undefined {
  const match = /^(\[[0-9a-f:.]+\]|[^\s:/?#@\[\]]+)(?::(\d{1,5}))?$/i.exec(value.trim());
  if (!match) return undefined;
  return { name: match[1].replace(/^\[|\]$/g, '').toLowerCase(), port: match[2] ?? '80' };
}

// True when the Host header names this server. The name is the bind host. A server on a loopback address also answers to the other loopback names.
// A server on a wildcard address answers to any IP address, because the name of the interface is not known, and a name that a rebinding attack controls is never an IP address.
export function hostAllowed(header: string | undefined, bind: string, port: number): boolean {
  const got = header === undefined ? undefined : splitHost(header);
  if (!got || got.port !== String(port)) return false;
  const name = bind.replace(/^\[|\]$/g, '').toLowerCase();
  if (got.name === name) return true;
  const wildcard = name === '0.0.0.0' || name === '::' || name === '';
  if (wildcard) return isIpLiteral(got.name) || got.name === 'localhost';
  return (LOOPBACK.has(name) || /^127\./.test(name)) && LOOPBACK.has(got.name);
}

// True when the token of the request is the token of the server run. The comparison takes the same time for each token.
export function tokenMatches(given: string | string[] | undefined, expected: string): boolean {
  const a = createHash('sha256').update(typeof given === 'string' ? given : '').digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b) && typeof given === 'string' && given.length > 0;
}

// A refusal of a request: the status and the message.
class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Checks the Host and the Origin header of a request to a path under `/api/`. It returns the message of the refusal, or undefined.
export function apiOriginProblem(req: IncomingMessage, bind: string, port: number): string | undefined {
  if (!hostAllowed(req.headers.host, bind, port)) return 'The Host header does not name this server, so the server refuses the request.';
  const origin = req.headers.origin;
  if (origin !== undefined && String(origin).toLowerCase() !== `http://${req.headers.host!.toLowerCase()}`) return 'The Origin header is not the origin of this server, so the server refuses the request.';
  return undefined;
}

// Reads the body of a request as text. A body over the limit gives a Refusal with the status 413.
function readBody(req: IncomingMessage): Promise<string> {
  const length = Number(req.headers['content-length']);
  if (Number.isFinite(length) && length > MAX_BODY) return Promise.reject(new Refusal(413, `The body is larger than ${MAX_BODY} bytes.`));
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        done = true;
        fail(new Refusal(413, `The body is larger than ${MAX_BODY} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!done) ok(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', fail);
  });
}

const KEYS = ['graph', 'id', 'choice', 'other', 'reason'];

// The body of an answer. It throws a Refusal with the status 400 when the body is not a JSON object with the expected fields.
function parseBody(text: string): DecisionAnswerBody {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Refusal(400, 'The body is not valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refusal(400, 'The body must be a JSON object.');
  const body = value as Record<string, unknown>;
  const unknown = Object.keys(body).filter((k) => !KEYS.includes(k));
  if (unknown.length) throw new Refusal(400, `The body has the unknown field "${unknown[0]}". The fields are: ${KEYS.join(', ')}.`);
  for (const key of ['graph', 'id']) if (typeof body[key] !== 'string' || !body[key]) throw new Refusal(400, `The field "${key}" must be a text.`);
  for (const key of ['choice', 'other', 'reason']) if (body[key] !== undefined && typeof body[key] !== 'string') throw new Refusal(400, `The field "${key}" must be a text.`);
  return body as unknown as DecisionAnswerBody;
}

// ---------- the answers ----------

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(body));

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
    // The Host and the Origin of the request, for the read and for the write.
    const problem = apiOriginProblem(req, address.bind, address.port);
    if (problem) throw new Refusal(403, problem);
    if (path === '/api/decisions') {
      if (req.method !== 'GET') {
        json(res, 405, { error: 'Use GET for this path.' }, { allow: 'GET', connection: 'close' });
        return true;
      }
      json(res, 200, listDecisions(host.graphs(), person()));
      return true;
    }
    if (req.method !== 'POST') {
      json(res, 405, { error: 'Use POST for this path.' }, { allow: 'POST', connection: 'close' });
      return true;
    }
    if (!tokenMatches(req.headers[TOKEN_HEADER], token)) throw new Refusal(403, `The header ${TOKEN_HEADER} is missing or wrong, so the server refuses the request.`);
    if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] ?? ''))) throw new Refusal(415, 'The content type must be application/json.');
    const body = parseBody(await readBody(req));
    const done = answer(body, host.graphs(), person(), (options.now ?? (() => new Date().toISOString()))());
    json(res, done.status, done.body);
  } catch (e) {
    if (e instanceof Refusal) {
      // A refusal ends the request. The server closes the connection, so an unread body does not stay open.
      json(res, e.status, { error: e.message }, e.status === 413 || e.status === 403 || e.status === 415 ? { connection: 'close' } : {});
      if (e.status === 413) res.once('finish', () => req.destroy());
    } else {
      json(res, 500, { error: (e as Error).message });
    }
  }
  return true;
}
