// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The state of the decision dashboard: the decisions that the server listed, what a person has typed
// for each decision, and the state of each answer in flight. The drafts also live in the session storage,
// because a change of a file reloads the page, and a person must not lose a typed reason.
import { create } from 'zustand';
import type { DecisionAnswerBody, DecisionAnswerResult, DecisionsPayload } from '@semspec/core';
import { EMPTY_DRAFT, answerBody, answerProblem, hasDecisionGraphs, keyOf, withDecision, type Draft } from './decisions';
import { fetchDecisions, hasDecisionsToken, sendAnswer } from './decisions-source';

export interface DecisionsState {
  // idle: not asked. loading: asked. ready: the server answered. unavailable: no token, or the server gives no decisions.
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  payload: DecisionsPayload | null;
  // The error of the last read of the list.
  error: string | null;
  drafts: Record<string, Draft>;
  // The error of the last answer of each decision, by key.
  failures: Record<string, string>;
  // The decisions with an answer in flight, by key.
  busy: Record<string, boolean>;
}

const DRAFTS_KEY = 'semspec:decision-drafts';

function readDrafts(): Record<string, Draft> {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(DRAFTS_KEY) ?? '{}') as Record<string, Partial<Draft>>;
    const out: Record<string, Draft> = {};
    for (const [key, d] of Object.entries(raw)) if (d && typeof d === 'object') out[key] = { choice: typeof d.choice === 'string' ? d.choice : '', other: typeof d.other === 'string' ? d.other : '', reason: typeof d.reason === 'string' ? d.reason : '' };
    return out;
  } catch {
    return {};
  }
}

function writeDrafts(drafts: Record<string, Draft>): void {
  try {
    window.sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // The storage is blocked or full. The drafts stay in memory.
  }
}

const fresh = (): DecisionsState => ({ status: 'idle', payload: null, error: null, drafts: readDrafts(), failures: {}, busy: {} });

export const useDecisionsStore = create<DecisionsState>(fresh);

// For tests: forgets the state.
export const resetDecisions = (): void => useDecisionsStore.setState(fresh(), true);

// Reads the list from the server. A page with no token asks nothing and is unavailable.
export async function loadDecisions(read: () => Promise<DecisionsPayload> = fetchDecisions): Promise<void> {
  if (!hasDecisionsToken()) {
    useDecisionsStore.setState({ status: 'unavailable' });
    return;
  }
  useDecisionsStore.setState((s) => ({ status: s.payload ? s.status : 'loading', error: null }));
  try {
    const payload = await read();
    useDecisionsStore.setState({ payload, status: hasDecisionGraphs(payload) ? 'ready' : 'unavailable', error: null });
  } catch (e) {
    // A server with no such endpoint, or a refusal, gives no dashboard.
    useDecisionsStore.setState((s) => ({ status: s.payload ? 'ready' : 'unavailable', error: (e as Error).message }));
  }
}

export function setDraft(graph: string, id: string, draft: Draft): void {
  useDecisionsStore.setState((s) => {
    const key = keyOf(graph, id);
    const drafts = { ...s.drafts, [key]: draft };
    writeDrafts(drafts);
    return { drafts };
  });
}

export const draftOf = (state: DecisionsState, graph: string, id: string): Draft => state.drafts[keyOf(graph, id)] ?? EMPTY_DRAFT;

// Sends the answer of a person. A success puts the new decision into the list and drops the draft.
// A failure keeps the draft and sets the error of the decision. It returns true when the server took the answer.
export async function answerCard(graph: string, id: string, send: (body: DecisionAnswerBody) => Promise<DecisionAnswerResult> = sendAnswer): Promise<boolean> {
  const state = useDecisionsStore.getState();
  const key = keyOf(graph, id);
  const decision = state.payload?.graphs.find((g) => g.id === graph)?.decisions?.find((d) => d.id === id);
  if (!decision || state.busy[key]) return false;
  const draft = draftOf(state, graph, id);
  if (answerProblem(draft, decision)) return false;
  useDecisionsStore.setState((s) => ({ busy: { ...s.busy, [key]: true }, failures: { ...s.failures, [key]: '' } }));
  try {
    const done = await send(answerBody(graph, decision, draft));
    useDecisionsStore.setState((s) => {
      const drafts = { ...s.drafts };
      delete drafts[key];
      writeDrafts(drafts);
      return { payload: s.payload ? withDecision(s.payload, graph, done.decision) : s.payload, drafts, busy: { ...s.busy, [key]: false } };
    });
    return true;
  } catch (e) {
    useDecisionsStore.setState((s) => ({ busy: { ...s.busy, [key]: false }, failures: { ...s.failures, [key]: (e as Error).message } }));
    return false;
  }
}
