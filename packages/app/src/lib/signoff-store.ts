// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The state of the review: what serve listed, the comment that a person typed for a return, the state of each decision in flight,
// the changes since a sign-off, the commit and the patch. The comments also live in the session storage, because a change of a
// file reloads the page, and a person must not lose a typed comment. The page reads the list again after each request of its own.
import { create } from 'zustand';
import { SIGNOFF_STALE_TEXT, type SignoffAction, SignoffCommitResult, SignoffPayload, SignoffSincePayload } from '@semspec/core';
import { hasDecisionsToken } from './decisions-source';
import { fetchPatch, fetchSignoff, fetchSince, sendCommit, sendDecision, sendState, sendWithdraw } from './signoff-source';

export interface SinceState {
  status: 'loading' | 'ready' | 'error';
  payload?: SignoffSincePayload;
  error?: string;
}

export interface SignoffStoreState {
  // idle: not asked. loading: asked. ready: the server answered with a graph. unavailable: no token, or the server gives no sign-off.
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  payload: SignoffPayload | null;
  // The error of the last read of the list.
  error: string | null;
  // The comment of a return that a person typed, by key.
  drafts: Record<string, string>;
  // The error of the last request of each node, by key.
  failures: Record<string, string>;
  // The nodes with a request in flight, by key.
  busy: Record<string, boolean>;
  since: Record<string, SinceState>;
  commit: { busy: boolean; error: string | null; done: SignoffCommitResult[] | null };
  patch: { open: boolean; busy: boolean; text: string | null; error: string | null };
}

// The key of a node in the maps of the store.
export const nodeKey = (graph: string, node: string): string => `${graph}\u0000${node}`;

// The key of the state change of a node. It is apart from the key of the sign-off, so the 2 requests do not block each other.
export const stateKey = (graph: string, node: string): string => `${nodeKey(graph, node)}\u0000state`;

const DRAFTS_KEY = 'semspec:signoff-drafts';

function readDrafts(): Record<string, string> {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(DRAFTS_KEY) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

function writeDrafts(drafts: Record<string, string>): void {
  try {
    window.sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // The storage is blocked or full. The drafts stay in memory.
  }
}

const NO_COMMIT = { busy: false, error: null, done: null };
const NO_PATCH = { open: false, busy: false, text: null, error: null };
const fresh = (): SignoffStoreState => ({ status: 'idle', payload: null, error: null, drafts: readDrafts(), failures: {}, busy: {}, since: {}, commit: NO_COMMIT, patch: NO_PATCH });

export const useSignoffStore = create<SignoffStoreState>(fresh);

// For tests: forgets the state.
export const resetSignoff = (): void => useSignoffStore.setState(fresh(), true);

// Reads the list from the server. A page with no token asks nothing and is unavailable.
export async function loadSignoff(read: () => Promise<SignoffPayload> = fetchSignoff): Promise<void> {
  if (!hasDecisionsToken()) {
    useSignoffStore.setState({ status: 'unavailable' });
    return;
  }
  useSignoffStore.setState((s) => ({ status: s.payload ? s.status : 'loading', error: null }));
  try {
    const payload = await read();
    useSignoffStore.setState({ payload, status: payload.graphs.length ? 'ready' : 'unavailable', error: null });
  } catch (e) {
    // A server with no such endpoint, or a refusal, gives no review.
    useSignoffStore.setState((s) => ({ status: s.payload ? 'ready' : 'unavailable', error: (e as Error).message }));
  }
}

export function setComment(graph: string, node: string, text: string): void {
  useSignoffStore.setState((s) => {
    const drafts = { ...s.drafts, [nodeKey(graph, node)]: text };
    writeDrafts(drafts);
    return { drafts };
  });
}

export const commentOf = (s: SignoffStoreState, graph: string, node: string): string => s.drafts[nodeKey(graph, node)] ?? '';

// Runs a request for 1 node. The node is busy while it runs. A failure sets the error of the node.
// A success reads the list again. It returns true when the server took the request.
async function forNode(graph: string, node: string, run: () => Promise<unknown>, after?: () => void, key = nodeKey(graph, node)): Promise<boolean> {
  if (useSignoffStore.getState().busy[key]) return false;
  useSignoffStore.setState((s) => ({ busy: { ...s.busy, [key]: true }, failures: { ...s.failures, [key]: '' } }));
  try {
    await run();
    after?.();
    useSignoffStore.setState((s) => ({ busy: { ...s.busy, [key]: false } }));
    await loadSignoff();
    return true;
  } catch (e) {
    useSignoffStore.setState((s) => ({ busy: { ...s.busy, [key]: false }, failures: { ...s.failures, [key]: (e as Error).message } }));
    if ((e as Error).message.startsWith(SIGNOFF_STALE_TEXT)) reader();
    // The state of the server can have changed, as when another person changed a file. Read it again.
    await loadSignoff();
    return false;
  }
}

// Reads the page again, so the card shows the node as it is now. A test replaces it.
let reader: () => void = () => window.location.reload();
export const setPageReader = (next: () => void): void => {
  reader = next;
};

// Sign off a node, or return it for revision with the comment of the person. The page sends no name.
// `fingerprint` is the fingerprint of the node as the card showed it. serve refuses the decision when the node has another one now,
// and the page then reads itself again, so the card shows the node as it is.
export async function decideNode(graph: string, node: string, action: SignoffAction, fingerprint: string): Promise<boolean> {
  const comment = action === 'return' ? commentOf(useSignoffStore.getState(), graph, node).trim() : undefined;
  if (action === 'return' && !comment) return false;
  return forNode(
    graph,
    node,
    () => sendDecision({ graph, node, action, fingerprint, ...(comment !== undefined ? { comment } : {}) }),
    () => {
      if (action === 'return') setComment(graph, node, '');
    },
  );
}

export const withdrawNode = (graph: string, node: string): Promise<boolean> => forNode(graph, node, () => sendWithdraw({ graph, node }));

// Sets the lifecycle state of a node as a pending change. `fingerprint` is the fingerprint of the node as the item showed it.
// serve refuses the change when the node has another fingerprint now, and the page then reads itself again.
export const setNodeState = (graph: string, node: string, state: string, from: string, fingerprint: string): Promise<boolean> =>
  forNode(graph, node, () => sendState({ graph, node, state, from, fingerprint }), undefined, stateKey(graph, node));

// Withdraws the pending state change of a node.
export const withdrawNodeState = (graph: string, node: string): Promise<boolean> => forNode(graph, node, () => sendWithdraw({ graph, node, action: 'state' }), undefined, stateKey(graph, node));

// Makes the commit of the pending decisions. A failure keeps the pending decisions and sets the error of the bar.
export async function commitDecisions(): Promise<boolean> {
  if (useSignoffStore.getState().commit.busy) return false;
  useSignoffStore.setState({ commit: { busy: true, error: null, done: null } });
  try {
    const { commits } = await sendCommit();
    useSignoffStore.setState({ commit: { busy: false, error: null, done: commits } });
    await loadSignoff();
    return true;
  } catch (e) {
    useSignoffStore.setState({ commit: { busy: false, error: (e as Error).message, done: null } });
    await loadSignoff();
    return false;
  }
}

// Reads the patch of the pending decisions and opens the dialog with it.
export async function openPatch(read: () => Promise<string> = fetchPatch): Promise<void> {
  useSignoffStore.setState({ patch: { open: true, busy: true, text: null, error: null } });
  try {
    useSignoffStore.setState({ patch: { open: true, busy: false, text: await read(), error: null } });
  } catch (e) {
    useSignoffStore.setState({ patch: { open: true, busy: false, text: null, error: (e as Error).message } });
  }
}

export const closePatch = (): void => useSignoffStore.setState({ patch: NO_PATCH });

// Reads the changes of a node since each out-of-date sign-off. A node is read once, until the page reads the list again after a reload.
export async function loadSince(graph: string, node: string): Promise<void> {
  const key = nodeKey(graph, node);
  if (useSignoffStore.getState().since[key]?.status === 'loading') return;
  useSignoffStore.setState((s) => ({ since: { ...s.since, [key]: { status: 'loading' } } }));
  try {
    const payload = await fetchSince(graph, node);
    useSignoffStore.setState((s) => ({ since: { ...s.since, [key]: { status: 'ready', payload } } }));
  } catch (e) {
    useSignoffStore.setState((s) => ({ since: { ...s.since, [key]: { status: 'error', error: (e as Error).message } } }));
  }
}
