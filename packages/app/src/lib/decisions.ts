// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The pure logic of the decision dashboard: the lists, the sort, the filters, the join with the nodes of a graph
// and the check of an answer. This module has no React and no network call.
import { buildIndex, statusOf, type Decision, type DecisionAnswerBody, type DecisionRoute, type DecisionsPayload, type Index, type Model, type StatusTone } from '@semspec/core';

// A decision with the graph that holds it.
export interface Item {
  graph: string;
  label: string;
  decision: Decision;
}

// The decisions of the payload, in the order of the payload.
export const itemsOf = (payload: DecisionsPayload | null, status: Decision['status']): Item[] =>
  (payload?.graphs ?? []).flatMap((g) => (g.decisions ?? []).filter((d) => d.status === status).map((decision) => ({ graph: g.id, label: g.label, decision })));

// The key of a decision on the page. A graph id and a decision id never hold a line feed.
export const keyOf = (graph: string, id: string): string => `${graph}\n${id}`;

// The open decisions: the blocking ones first, then the newest first. Equal times keep the order of the key.
export function sortOpen(items: Item[]): Item[] {
  return [...items].sort((a, b) => Number(b.decision.blocking) - Number(a.decision.blocking) || b.decision.askedAt.localeCompare(a.decision.askedAt) || keyOf(a.graph, a.decision.id).localeCompare(keyOf(b.graph, b.decision.id)));
}

// The answered decisions, the newest answer first.
export function sortHistory(items: Item[]): Item[] {
  return [...items].sort((a, b) => (b.decision.answer?.time ?? '').localeCompare(a.decision.answer?.time ?? '') || keyOf(a.graph, a.decision.id).localeCompare(keyOf(b.graph, b.decision.id)));
}

// The filters of the Open tab. `null` means all.
export interface DecisionFilters {
  graph: string | null;
  kind: string | null;
  agent: string | null;
}

export const NO_FILTERS: DecisionFilters = { graph: null, kind: null, agent: null };

export const filtered = (items: Item[], f: DecisionFilters): Item[] =>
  items.filter((i) => (f.graph === null || i.graph === f.graph) && (f.kind === null || i.decision.kind === f.kind) && (f.agent === null || i.decision.askedBy.includes(f.agent)));

export interface Facets {
  graphs: { id: string; label: string }[];
  kinds: string[];
  agents: string[];
}

// The values that a filter can take, from the items. A filter shows only values that some item has.
export function facetsOf(items: Item[]): Facets {
  const graphs = new Map<string, string>();
  const kinds = new Set<string>();
  const agents = new Set<string>();
  for (const i of items) {
    graphs.set(i.graph, i.label);
    if (i.decision.kind) kinds.add(i.decision.kind);
    i.decision.askedBy.forEach((a) => agents.add(a));
  }
  return { graphs: [...graphs].map(([id, label]) => ({ id, label })), kinds: [...kinds].sort(), agents: [...agents].sort() };
}

// A filter value that no item has any more, as after an answer, falls back to all.
export const cleanFilters = (f: DecisionFilters, facets: Facets): DecisionFilters => ({
  graph: f.graph !== null && facets.graphs.some((g) => g.id === f.graph) ? f.graph : null,
  kind: f.kind !== null && facets.kinds.includes(f.kind) ? f.kind : null,
  agent: f.agent !== null && facets.agents.includes(f.agent) ? f.agent : null,
});

// The counts of the entry in the header: the open decisions and the blocking ones among them.
export function countOpen(payload: DecisionsPayload | null): { open: number; blocking: number } {
  const open = itemsOf(payload, 'open');
  return { open: open.length, blocking: open.filter((i) => i.decision.blocking).length };
}

// True when the dashboard has something to show: at least 1 graph has decisions on.
export const hasDecisionGraphs = (payload: DecisionsPayload | null): boolean => (payload?.graphs.length ?? 0) > 0;

// ---------- the text ----------

// The time as text, in UTC, so the text is the same on each device.
export const timeText = (iso: string): string => (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(iso) ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : iso);

// Where the decision goes.
export function routeText(route: DecisionRoute | undefined): string {
  if (!route) return 'Goes to a person';
  if (route.to === 'agent') return 'Goes to the agent';
  if (route.to === 'person') return route.name ? `Goes to ${route.name}` : 'Goes to a person';
  return route.name ? `Goes to the role ${route.name}` : 'Goes to a role';
}

// The text of an answer: the label of the chosen option, or the other text.
export function answerText(decision: Decision, answer: { choice?: string; other?: string }): string {
  if (answer.choice !== undefined) return decision.options.find((o) => o.id === answer.choice)?.label ?? answer.choice;
  return answer.other ?? '';
}

// ---------- the context ----------

// A node that the decision concerns, as the page shows it. A node that the graph no longer has is missing.
export interface ContextNode {
  id: string;
  missing: boolean;
  kind?: string;
  kindLabel?: string;
  title?: string;
  statement?: string;
  lifecycle?: string;
  status?: { label: string; tone: StatusTone; share?: string };
}

const indexes = new WeakMap<Model, Index>();
const indexOf = (model: Model): Index => indexes.get(model) ?? indexes.set(model, buildIndex(model)).get(model)!;

// The nodes that a decision concerns, from the model of its graph. The labels and the status come from the profile of that model,
// so a workspace of graphs with different profiles shows each node in the words of its own graph.
// Without a model, every node is missing.
export function contextOf(decision: Decision, model: Model | undefined): ContextNode[] {
  if (!model) return decision.concerns.map((id) => ({ id, missing: true }));
  const index = indexOf(model);
  const spec = model.profile.status;
  return decision.concerns.map((id) => {
    const n = index.byId.get(id);
    if (!n) return { id, missing: true };
    const out: ContextNode = { id, missing: false, kind: n.kind, kindLabel: model.profile.kinds.find((k) => k.id === n.kind)?.label ?? n.kind, title: n.title, statement: n.statement, lifecycle: n.lifecycle };
    const rolled = spec ? statusOf(index, id) : undefined;
    const value = spec?.values.find((v) => v.value === rolled?.value);
    if (rolled && value) {
      const good = spec!.values[0];
      out.status = { label: value.label, tone: value.tone, ...(rolled.total > 1 ? { share: `${rolled.counts[good.value] ?? 0}/${rolled.total} ${good.label.toLowerCase()}` } : {}) };
    }
    return out;
  });
}

// ---------- the answer ----------

// What a person has entered for 1 decision. A chosen option and another answer exclude each other.
export interface Draft {
  choice: string;
  other: string;
  reason: string;
}

export const EMPTY_DRAFT: Draft = { choice: '', other: '', reason: '' };

// Chooses an option. It clears the other answer.
export const chooseOption = (draft: Draft, choice: string): Draft => ({ ...draft, choice, other: '' });

// Writes the other answer. A text clears the chosen option.
export const writeOther = (draft: Draft, other: string): Draft => ({ ...draft, other, choice: other.trim() ? '' : draft.choice });

// The reason why the draft is not a valid answer, or null. The Answer button stays off while it returns a reason.
export function answerProblem(draft: Draft, decision: Decision): string | null {
  if (draft.other.trim()) return draft.reason.trim() ? null : 'An answer in other words needs a reason.';
  if (!draft.choice) return 'Pick an option or write another answer.';
  return decision.options.some((o) => o.id === draft.choice) ? null : 'The option is not one of the options of the decision.';
}

// The body of the request that records the answer.
export function answerBody(graph: string, decision: Decision, draft: Draft): DecisionAnswerBody {
  const reason = draft.reason.trim();
  return draft.other.trim() ? { graph, id: decision.id, other: draft.other.trim(), reason } : { graph, id: decision.id, choice: draft.choice, ...(reason ? { reason } : {}) };
}

// The payload with 1 decision replaced by the decision that the server returned.
export function withDecision(payload: DecisionsPayload, graph: string, decision: Decision): DecisionsPayload {
  return { ...payload, graphs: payload.graphs.map((g) => (g.id === graph && g.decisions ? { ...g, decisions: g.decisions.map((d) => (d.id === decision.id ? decision : d)) } : g)) };
}
