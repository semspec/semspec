// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The review store. A person decides for a node: sign it off, or return it for revision with a comment.
// A decision stays pending in a private file of the git folder of the worktree, and changes no node file.
// The person is the git identity of the repository. See signoff-commit.ts for the commit of the decisions.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import {
  SIGNOFF_FILE_HASHES_KEY,
  SIGNOFF_STALE_TEXT,
  addDecision,
  checkDecision,
  COMBINED_TEXT,
  checkState,
  lifecycleInFingerprint,
  lifecycleOf,
  noLifecycleProblem,
  nodeKind,
  parsePendingText,
  pendingText,
  signoffFingerprint,
  signoffTimestamp,
  takesSignoff,
  withdrawDecisions,
  type Graph,
  type Profile,
  type SignoffDecision,
  type SignoffGraphPayload,
  type SignoffPayload,
  type SignoffPendingItem,
} from '@semspec/core';
import type { DecisionGraphRef } from './decisions-api';
import { withLockFile } from './decisions';
import { loadInputs } from './inputs';
import { changedFiles, ensurePrivatePath, gitIdentity, gitPrivatePath, inHead, repoRelative, repoTop, reviewEnvironment } from './signoff-git';

// The name of the pending file in the git folder of the worktree. The git folder is never part of a commit.
export const PENDING_NAME = 'semspec/signoff-pending.json';

// An error of the review with the status that an endpoint gives: 400 for a wrong request, 404 for an unknown graph or node, 409 for a state that refuses the request.
export class ReviewError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export interface ReviewOptions {
  // The settings of each git call. The default is those of the process.
  env?: NodeJS.ProcessEnv;
  // The clock of the decisions, as a time text. The default is the system clock.
  now?: () => string;
}

// The node of a graph with its file.
export interface ReviewNode {
  node: Record<string, unknown>;
  // The absolute path of the file that holds the node.
  file: string;
  // The path of the file relative to the top of the repository.
  rel: string;
}

// A graph of the server that takes sign-offs and lies in a git repository.
export interface ReviewGraph {
  ref: DecisionGraphRef;
  profile: Profile;
  graph: Graph;
  // The top folder of the repository, with no symbolic link.
  top: string;
  // The path of the graph relative to the top. It names the graph in the pending file.
  key: string;
  nodes: Map<string, ReviewNode>;
}

const envOf = (options: ReviewOptions): NodeJS.ProcessEnv => reviewEnvironment(options.env);

// The top folder and the key of a graph, or a ReviewError when the graph is in no repository.
export function graphLocation(ref: DecisionGraphRef, options: ReviewOptions = {}): { top: string; key: string } {
  const top = repoTop(ref.graphPath, envOf(options));
  if (!top) throw new ReviewError(409, `The graph "${ref.id}" is in no git repository, so it takes no sign-off.`);
  return { top, key: repoRelative(top, ref.graphPath) };
}

// Reads a graph for a review. It throws a ReviewError when the profile has no key `signoff` or the graph is in no repository.
export function loadReviewGraph(ref: DecisionGraphRef, options: ReviewOptions = {}): ReviewGraph {
  const { top, key } = graphLocation(ref, options);
  let loaded;
  try {
    loaded = loadInputs(ref.graphPath, ref.profilePath, ref.exclude);
  } catch (e) {
    throw new ReviewError(409, (e as Error).message);
  }
  const { graph, profile, files } = loaded;
  if (!profile.signoff) throw new ReviewError(404, `The graph "${ref.id}" has no key "signoff" in its profile.`);
  const nodes = new Map<string, ReviewNode>();
  const list = graph[profile.source.nodes];
  if (Array.isArray(list)) {
    list.forEach((n: Record<string, unknown> | null, i) => {
      const id = n?.[profile.source.id];
      const file = files[i];
      if ((typeof id === 'string' || typeof id === 'number') && file !== undefined && !nodes.has(String(id))) nodes.set(String(id), { node: n!, file, rel: repoRelative(top, file) });
    });
  }
  return { ref, profile, graph, top, key, nodes };
}

// The fingerprint of a node as the working tree holds it now.
export const fingerprintOf = (g: ReviewGraph, n: ReviewNode): string => signoffFingerprint(g.profile, n.node, g.graph[SIGNOFF_FILE_HASHES_KEY] as Record<string, string> | undefined);

// The message of a node file that takes no decision, or undefined when the file is clean and in HEAD.
// A clean file has no change in the index and none in the working tree, and HEAD holds it.
export function fileProblem(g: ReviewGraph, n: ReviewNode, id: string, changed: Set<string>, env: NodeJS.ProcessEnv): string | undefined {
  const name = `"${n.rel}" of the node "${id}"`;
  if (!/^\.ya?ml$/i.test(extname(n.rel))) return `The file ${name} is not a YAML file, so a sign-off cannot write into it.`;
  if (!inHead(g.top, n.rel, env)) return `The file ${name} is not in HEAD, so the node takes no decision. Commit the file first.`;
  if (changed.has(n.rel)) return `The file ${name} has changes that are not committed, so the node takes no decision. Commit or discard the changes first.`;
  return undefined;
}

// ---------- the pending file ----------

// The path of the pending file of the worktree.
export const pendingPath = (top: string, env: NodeJS.ProcessEnv): string => gitPrivatePath(top, PENDING_NAME, env);

// Runs `fn` with the lock file of the pending file. A nested call does not wait for its own lock.
export function withPendingLock<T>(top: string, env: NodeJS.ProcessEnv, fn: () => T): T {
  return withLockFile(`${ensurePrivatePath(top, PENDING_NAME, env)}.lock`, fn, { what: 'pending file' });
}

// The pending decisions of the worktree, read under the lock file. A missing file gives none.
export function readPending(top: string, env: NodeJS.ProcessEnv): SignoffDecision[] {
  return withPendingLock(top, env, () => {
    try {
      return parsePendingText(readFileSync(pendingPath(top, env), 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  });
}

// Changes the pending decisions under the lock file. `change` gets the list and returns the new list and a value.
// The file is replaced in 1 step, so a reader never sees half a file.
export function updatePending<T>(top: string, env: NodeJS.ProcessEnv, change: (list: SignoffDecision[]) => { list: SignoffDecision[]; value: T }): T {
  const path = ensurePrivatePath(top, PENDING_NAME, env);
  return withPendingLock(top, env, () => {
    const current = readPending(top, env);
    const { list, value } = change(current);
    // A change that returns the same list writes nothing.
    if (list === current) return value;
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, pendingText(list));
    renameSync(temporary, path);
    return value;
  });
}

// ---------- the decisions ----------

// The pending decision as the endpoint lists it.
function itemOf(d: SignoffDecision, g: ReviewGraph, changed: Set<string>, env: NodeJS.ProcessEnv): SignoffPendingItem {
  const n = g.nodes.get(d.node);
  const base = { node: d.node, action: d.action, ...(d.comment !== undefined ? { comment: d.comment } : {}), ...(d.state !== undefined ? { state: d.state } : {}), ...(d.from !== undefined ? { from: d.from } : {}), name: d.name, email: d.email, time: d.time, fingerprint: d.fingerprint };
  if (!n) return { ...base, file: '', clean: false, problem: `The node "${d.node}" is not in the graph any more.` };
  const problem = fileProblem(g, n, d.node, changed, env);
  return { ...base, file: n.rel, clean: problem === undefined, ...(problem !== undefined ? { problem } : {}) };
}

// The ids of the nodes whose file is not clean.
export function changedNodes(g: ReviewGraph, changed: Set<string>): string[] {
  return [...g.nodes].filter(([, n]) => changed.has(n.rel)).map(([id]) => id);
}

// Records the decision of the person for a node. A second decision of the same person for the same node replaces the first.
// A node whose file has changes that git does not hold in HEAD takes no decision.
// `input.fingerprint` is the fingerprint of the node as the person saw it. A decision with another fingerprint is refused.
export function decide(ref: DecisionGraphRef, input: { node: string; action: unknown; comment?: unknown; fingerprint?: string }, options: ReviewOptions = {}): SignoffPendingItem {
  const env = envOf(options);
  let checked;
  try {
    checked = checkDecision(input.action, input.comment);
  } catch (e) {
    throw new ReviewError(400, (e as Error).message);
  }
  const g = loadReviewGraph(ref, options);
  const n = g.nodes.get(input.node);
  if (!n) throw new ReviewError(404, `Unknown node "${input.node}" in the graph "${ref.id}".`);
  const kind = nodeKind(g.profile, n.node);
  if (!takesSignoff(g.profile, kind)) throw new ReviewError(400, `The kind "${kind}" of the node "${input.node}" takes no sign-off.`);
  let person;
  try {
    person = gitIdentity(g.top, env);
  } catch (e) {
    throw new ReviewError(409, (e as Error).message);
  }
  const changed = changedFiles(g.top, g.key, env);
  const problem = fileProblem(g, n, input.node, changed, env);
  if (problem) throw new ReviewError(409, problem);
  if (lifecycleInFingerprint(g.profile) && readPending(g.top, env).some((d) => d.graph === g.key && d.node === input.node && d.action === 'state')) throw new ReviewError(409, COMBINED_TEXT);
  const fingerprint = fingerprintOf(g, n);
  if (input.fingerprint !== undefined && input.fingerprint !== fingerprint) throw new ReviewError(409, `${SIGNOFF_STALE_TEXT} The decision is not saved. Read the node again, and then decide.`);
  const decision: SignoffDecision = {
    graph: g.key,
    node: input.node,
    action: checked.action,
    ...(checked.comment !== undefined ? { comment: checked.comment } : {}),
    ...person,
    time: signoffTimestamp((options.now ?? (() => new Date().toISOString()))()),
    fingerprint,
  };
  updatePending(g.top, env, (list) => ({ list: addDecision(list, decision), value: undefined }));
  return itemOf(decision, g, changed, env);
}

// Records the change of the lifecycle state of a node as a pending decision. A second change of the same person for the same node replaces the first.
// The state must be 1 of the states that the profile allows, and the node must have another state now. The node file must be clean.
// `input.fingerprint` is the fingerprint of the node as the person saw it. A change with another fingerprint is refused.
export function setState(ref: DecisionGraphRef, input: { node: string; state: unknown; from: string; fingerprint: string }, options: ReviewOptions = {}): SignoffPendingItem {
  const env = envOf(options);
  const g = loadReviewGraph(ref, options);
  let state;
  try {
    state = checkState(g.profile, input.state);
  } catch (e) {
    throw new ReviewError(400, (e as Error).message);
  }
  const n = g.nodes.get(input.node);
  if (!n) throw new ReviewError(404, `Unknown node "${input.node}" in the graph "${ref.id}".`);
  const noLifecycle = noLifecycleProblem(g.profile, n.node);
  if (noLifecycle) throw new ReviewError(400, noLifecycle);
  let person;
  try {
    person = gitIdentity(g.top, env);
  } catch (e) {
    throw new ReviewError(409, (e as Error).message);
  }
  const changed = changedFiles(g.top, g.key, env);
  const problem = fileProblem(g, n, input.node, changed, env);
  if (problem) throw new ReviewError(409, problem);
  const fingerprint = fingerprintOf(g, n);
  if (input.fingerprint !== fingerprint) throw new ReviewError(409, `${SIGNOFF_STALE_TEXT} The change is not saved. Read the node again, and then set the state.`);
  // The fingerprint does not cover the lifecycle field, so the state that the person saw is checked apart.
  const now = lifecycleOf(g.profile, n.node);
  if (input.from !== now) throw new ReviewError(409, `${SIGNOFF_STALE_TEXT} The node has the state "${now}" now, and the page showed "${input.from}". The change is not saved. Read the node again, and then set the state.`);
  if (lifecycleInFingerprint(g.profile) && readPending(g.top, env).some((d) => d.graph === g.key && d.node === input.node && d.action !== 'state')) throw new ReviewError(409, COMBINED_TEXT);
  if (now === state) throw new ReviewError(409, `The node "${input.node}" has the state "${state}" already.`);
  const decision: SignoffDecision = {
    graph: g.key,
    node: input.node,
    action: 'state',
    state,
    from: now,
    ...person,
    time: signoffTimestamp((options.now ?? (() => new Date().toISOString()))()),
    fingerprint,
  };
  updatePending(g.top, env, (list) => ({ list: addDecision(list, decision), value: undefined }));
  return itemOf(decision, g, changed, env);
}

// Withdraws the pending decisions for a node. It throws a ReviewError with the status 404 when the node has none.
// With `action` 'state', it withdraws the pending state change of the node. Without it, it withdraws the sign-off or the return.
export function withdraw(ref: DecisionGraphRef, node: string, options: ReviewOptions = {}, action?: 'state'): number {
  const env = envOf(options);
  const { top, key } = graphLocation(ref, options);
  const removed = updatePending(top, env, (list) => {
    const r = withdrawDecisions(list, key, node, action);
    // The list stays the same object when nothing was removed, so the file is not written.
    return { list: r.removed ? r.list : list, value: r.removed };
  });
  if (!removed) throw new ReviewError(404, `The node "${node}" has no pending ${action === 'state' ? 'state change' : 'decision'} in the graph "${ref.id}".`);
  return removed;
}

// The state of the review for the endpoint `GET /api/signoff`: the person, and for each graph the pending decisions.
// A graph that cannot be read has its own error, and the other graphs stay in the answer.
export function listReview(refs: DecisionGraphRef[], options: ReviewOptions = {}): SignoffPayload {
  const env = envOf(options);
  const graphs: SignoffGraphPayload[] = [];
  let person: SignoffPayload['person'];
  let personError: string | undefined;
  // The identity of each repository, read once. The first graph that is read gives the identity of the whole answer.
  type Who = { person?: { name: string; email: string }; personError?: string };
  const identities = new Map<string, Who>();
  let first: Who | undefined;
  for (const ref of refs) {
    try {
      const g = loadReviewGraph(ref, options);
      let who = identities.get(g.top);
      if (!who) {
        try {
          who = { person: gitIdentity(g.top, env) };
        } catch (e) {
          who = { personError: (e as Error).message };
        }
        identities.set(g.top, who);
      }
      if (!first) {
        first = who;
        person = who.person;
        personError = who.personError;
      }
      const changed = changedFiles(g.top, g.key, env);
      const pending = readPending(g.top, env).filter((d) => d.graph === g.key).map((d) => itemOf(d, g, changed, env));
      // A graph with another identity, or another error, than the first graph has its own.
      const own = JSON.stringify(who) === JSON.stringify(first) ? {} : who;
      graphs.push({ id: ref.id, label: ref.label, pending, ...own, changed: changedNodes(g, changed) });
    } catch (e) {
      // A graph with no key `signoff` has no review. It is no error.
      if (e instanceof ReviewError && e.status === 404) continue;
      graphs.push({ id: ref.id, label: ref.label, pending: [], changed: [], error: (e as Error).message });
    }
  }
  return { ...(person ? { person } : {}), ...(personError ? { personError } : {}), graphs };
}
