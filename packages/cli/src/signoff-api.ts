// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The sign-off endpoints of serve:
//   GET  /api/signoff           the git identity and the pending decisions of each graph
//   POST /api/signoff/decide    { graph, node, action: 'signoff' | 'return', comment? }
//   POST /api/signoff/state     { graph, node, state, from, fingerprint }  a change of the lifecycle state, pending like a decision
//   POST /api/signoff/withdraw  { graph, node, action? }  action 'state' withdraws the state change of the node
//   POST /api/signoff/commit    {}
//   GET  /api/signoff/patch     the pending decisions as a patch against HEAD
//   GET  /api/signoff/since?graph=<id>&node=<id>  the changes of a node since the commit of each out-of-date sign-off
// The endpoints exist only when a graph of the server has the key `signoff` in its profile, the graph is in a git repository,
// and the server listens on a loopback address. Each POST has the checks of a write endpoint, see api-guard.ts.
// A person is the git identity of the repository. The page never sends a name.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SignoffDecideBody, SignoffDecideResult, SignoffStateBody, SignoffWithdrawBody } from '@semspec/core';
import { Refusal, checkReadRequest, checkWriteRequest, isLoopbackHost, parseJsonObject, readBody, requireText, sendJson, sendRefusal, type ServerAddress } from './api-guard';
import type { DecisionGraphRef, DecisionsOptions } from './decisions-api';
import { loadProfile } from './inputs';
import { commitPending, patchPending } from './signoff-commit';
import { repoTop, reviewEnvironment } from './signoff-git';
import { ReviewError, decide, listReview, setState, withdraw, type ReviewOptions } from './signoff-review';
import { signoffSince } from './signoff-since';

export const SIGNOFF_PATHS = ['/api/signoff', '/api/signoff/decide', '/api/signoff/withdraw', '/api/signoff/state', '/api/signoff/commit', '/api/signoff/patch', '/api/signoff/since'];

// The graphs of the server that take sign-offs and lie in a git repository. A graph that cannot be read is left out.
export function signoffGraphs(graphs: DecisionGraphRef[], env?: NodeJS.ProcessEnv): DecisionGraphRef[] {
  return graphs.filter((g) => {
    try {
      return loadProfile(g.profilePath).signoff !== undefined && repoTop(g.graphPath, reviewEnvironment(env)) !== undefined;
    } catch {
      return false;
    }
  });
}

const DECIDE_KEYS = ['graph', 'node', 'action', 'comment', 'fingerprint'];
const SINCE_KEYS = ['graph', 'node'];
const WITHDRAW_KEYS = ['graph', 'node', 'action'];
const STATE_KEYS = ['graph', 'node', 'state', 'from', 'fingerprint'];

function refOf(refs: DecisionGraphRef[], graph: string): DecisionGraphRef {
  const ref = refs.find((g) => g.id === graph);
  if (!ref) throw new Refusal(404, `Unknown graph "${graph}", or the graph takes no sign-off.`);
  return ref;
}

// The query of the since endpoint: the graph and the node, each given once. It throws a Refusal with the status 400 for any other query.
function sinceQuery(req: IncomingMessage): { graph: string; node: string } {
  const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
  for (const key of new Set(params.keys())) if (!SINCE_KEYS.includes(key)) throw new Refusal(400, `The query has the unknown field "${key}". The fields are: ${SINCE_KEYS.join(', ')}.`);
  const get = (key: string): string => {
    const all = params.getAll(key);
    if (all.length !== 1 || !all[0]) throw new Refusal(400, `The query "${key}" is required once, with a text.`);
    return all[0];
  };
  return { graph: get('graph'), node: get('node') };
}

// Serves the sign-off endpoints. It returns false when the path is not a sign-off path, or when the endpoints do not exist for this server.
export async function handleSignoff(req: IncomingMessage, res: ServerResponse, path: string, graphs: () => DecisionGraphRef[], options: DecisionsOptions, token: string, address: ServerAddress): Promise<boolean> {
  if (!SIGNOFF_PATHS.includes(path) || !isLoopbackHost(address.bind)) return false;
  const refs = signoffGraphs(graphs());
  if (!refs.length) return false;
  const review: ReviewOptions = { ...(options.now ? { now: options.now } : {}) };
  try {
    if (path === '/api/signoff' || path === '/api/signoff/patch' || path === '/api/signoff/since') {
      checkReadRequest(req, address);
      if (path === '/api/signoff') sendJson(res, 200, listReview(refs, review));
      else if (path === '/api/signoff/since') {
        const { graph, node } = sinceQuery(req);
        sendJson(res, 200, signoffSince(refOf(refs, graph), node, review));
      } else {
        // The patch is made before the answer starts, so a failure can still send its own status.
        const patch = patchPending(refs, review);
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(patch);
      }
      return true;
    }
    checkWriteRequest(req, address, token);
    const text = await readBody(req);
    if (path === '/api/signoff/commit') {
      parseJsonObject(text, []);
      sendJson(res, 200, { commits: commitPending(refs, review) });
      return true;
    }
    if (path === '/api/signoff/decide') {
      const body = parseJsonObject(text, DECIDE_KEYS);
      for (const key of ['graph', 'node', 'action']) requireText(body, key);
      requireText(body, 'comment', true);
      requireText(body, 'fingerprint');
      const { graph, node, action, comment, fingerprint } = body as unknown as SignoffDecideBody;
      const decision = decide(refOf(refs, graph), { node, action, comment, fingerprint }, review);
      sendJson(res, 200, { graph, decision } satisfies SignoffDecideResult);
      return true;
    }
    if (path === '/api/signoff/state') {
      const body = parseJsonObject(text, STATE_KEYS);
      for (const key of STATE_KEYS) requireText(body, key);
      const { graph, node, state, from, fingerprint } = body as unknown as SignoffStateBody;
      const decision = setState(refOf(refs, graph), { node, state, from, fingerprint }, review);
      sendJson(res, 200, { graph, decision } satisfies SignoffDecideResult);
      return true;
    }
    const body = parseJsonObject(text, WITHDRAW_KEYS);
    for (const key of ['graph', 'node']) requireText(body, key);
    requireText(body, 'action', true);
    const { graph, node, action } = body as unknown as SignoffWithdrawBody;
    if (action !== undefined && action !== 'state') throw new Refusal(400, 'The field "action" must be "state" or missing.');
    sendJson(res, 200, { graph, node, withdrawn: withdraw(refOf(refs, graph), node, review, action) });
  } catch (e) {
    if (e instanceof Refusal) sendRefusal(req, res, e);
    else if (e instanceof ReviewError) sendJson(res, e.status, { error: e.message });
    else sendJson(res, 500, { error: (e as Error).message });
  }
  return true;
}
