// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The sign-off state that the page shows: the badge, the filter value, the review queue, the counts of the bar
// and the reason why a node takes no decision. This module does no I/O and has no framework dependency.
import { conceptOf } from './vocabulary.js';
import { markerOf } from './provenance.js';
import { signoffReturnField } from './signoff.js';
import type { GraphDiff, Model, Profile, SignoffBadge, SignoffGraphPayload, SignoffPayload, SignoffPendingItem, SignoffState, VNode } from './types.js';

// The sign-off states of a node, in the order of the filter.
export const SIGNOFF_STATES: SignoffState[] = ['signed', 'outdated', 'none'];

// The words of a state. The page shows them in the filter and in the badge.
export const SIGNOFF_STATE_LABEL: Record<SignoffState, string> = { signed: 'Signed off', outdated: 'Out of date', none: 'No sign-off' };

// The state of a node, or undefined when its kind takes no sign-off or the profile has no key `signoff`.
// A node is signed when 1 entry is current. It is outdated when it has entries and none is current.
export function signoffStateOf(n: Pick<VNode, 'signoff'>): SignoffState | undefined {
  const s = n.signoff;
  if (!s) return undefined;
  if (s.signed) return 'signed';
  return s.entries.length ? 'outdated' : 'none';
}

// The day of a date or a time: the first 10 characters of an ISO text. Other text stays as it is.
export const signoffDay = (date: string): string => (/^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : date);

// The badge of a node: "Signed off by <person> on <day>", "Out of date" or "No sign-off".
// With several current entries, the badge names the last one in the file.
export function signoffBadge(n: Pick<VNode, 'signoff'>): SignoffBadge | undefined {
  const state = signoffStateOf(n);
  if (!state) return undefined;
  if (state !== 'signed') return { state, text: SIGNOFF_STATE_LABEL[state] };
  const current = n.signoff!.entries.filter((e) => e.state === 'current');
  const last = current[current.length - 1];
  const who = last.name || last.email;
  const day = signoffDay(last.date);
  return { state, text: `${SIGNOFF_STATE_LABEL.signed}${who ? ` by ${who}` : ''}${day ? ` on ${day}` : ''}` };
}

// The code of the marker that the review lists when the profile names none.
export const DEFAULT_REVIEW_MARKER = 'inferred';

// The marker codes that the review lists as needing a look: the list of the profile, or else the default code when the marker vocabulary has it.
// A profile with no provenance marker lists none.
export function reviewMarkers(p: Profile): string[] {
  const marker = p.provenance?.marker;
  if (!p.signoff || !marker) return [];
  if (p.signoff.reviewMarkers) return p.signoff.reviewMarkers;
  const scheme = p.vocabularies?.[marker.vocabulary];
  return scheme && Array.isArray(scheme.concepts) && conceptOf(scheme, DEFAULT_REVIEW_MARKER) ? [DEFAULT_REVIEW_MARKER] : [];
}

// The problems of the review markers of a profile. A profile with no key has none.
export function reviewMarkerProblems(p: Profile): string[] {
  const list = p.signoff?.reviewMarkers;
  if (!list) return [];
  const marker = p.provenance?.marker;
  if (!marker) return ['profile signoff reviewMarkers needs provenance.marker'];
  const scheme = p.vocabularies?.[marker.vocabulary];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const code of list) {
    if (seen.has(code)) out.push(`profile signoff reviewMarkers names the code "${code}" twice`);
    seen.add(code);
    if (scheme && Array.isArray(scheme.concepts) && !conceptOf(scheme, code)) out.push(`profile signoff reviewMarkers names the code "${code}", which is not a code of the vocabulary "${marker.vocabulary}"`);
  }
  return out;
}

// ---------- the review queue ----------

// The ids of the nodes of the sign-off kinds in each group of the review. A node can be in several groups.
export interface ReviewQueue {
  changed: string[];
  outdated: string[];
  inferred: string[];
}

export const EMPTY_QUEUE: ReviewQueue = { changed: [], outdated: [], inferred: [] };

// True when the node changed against the base. A new node counts. A changed node counts when 1 field other than the sign-off lists
// changed, or when the node has a condition change. A change of the entries alone is no change of the node.
export function nodeChangedForReview(p: Profile, diff: GraphDiff | undefined, id: string): boolean {
  if (!diff) return false;
  if (diff.nodes[id] === 'new') return true;
  if ((diff.conditions[id] ?? []).length) return true;
  if (diff.nodes[id] !== 'changed') return false;
  const own = new Set(p.signoff ? [p.signoff.field, signoffReturnField(p.signoff)] : []);
  const fields = diff.fields[id] ?? [];
  return fields.length === 0 || fields.some((f) => !own.has(f.field));
}

// The changed fields of a node without the sign-off lists, as the card shows them.
export function reviewFieldChanges(p: Profile, diff: GraphDiff | undefined, id: string) {
  const own = new Set(p.signoff ? [p.signoff.field, signoffReturnField(p.signoff)] : []);
  return (diff?.fields[id] ?? []).filter((f) => !own.has(f.field));
}

// The review queue of a model. Only nodes of a kind that takes a sign-off are in it, and a removed node takes no decision.
// `diff` is the diff of the base, and without it the changed group is empty.
export function reviewQueue(model: Model, diff?: GraphDiff): ReviewQueue {
  const p = model.profile;
  const markers = new Set(reviewMarkers(p));
  const queue: ReviewQueue = { changed: [], outdated: [], inferred: [] };
  for (const n of model.nodes) {
    if (!n.signoff || n.removed) continue;
    if (nodeChangedForReview(p, diff, n.id)) queue.changed.push(n.id);
    if (signoffStateOf(n) === 'outdated') queue.outdated.push(n.id);
    if (markers.size && markers.has(markerOf(p.provenance, n.d))) queue.inferred.push(n.id);
  }
  return queue;
}

// The number of nodes in each group of the queue.
export const queueCounts = (q: ReviewQueue): Record<keyof ReviewQueue, number> => ({ changed: q.changed.length, outdated: q.outdated.length, inferred: q.inferred.length });

// ---------- the decisions and the bar ----------

// The graph part of the payload of serve, by graph id.
export const graphPayload = (payload: SignoffPayload | null | undefined, graph: string): SignoffGraphPayload | undefined => payload?.graphs.find((g) => g.id === graph);

// The pending sign-off or return of a node, or undefined. A pending state change is not a decision of this kind.
export const pendingOf = (payload: SignoffPayload | null | undefined, graph: string, node: string): SignoffPendingItem | undefined =>
  graphPayload(payload, graph)?.pending.find((d) => d.node === node && d.action !== 'state');

// The pending state change of a node, or undefined.
export const pendingStateOf = (payload: SignoffPayload | null | undefined, graph: string, node: string): SignoffPendingItem | undefined =>
  graphPayload(payload, graph)?.pending.find((d) => d.node === node && d.action === 'state');

// A pending decision with the id of its graph.
export interface BarDecision {
  graph: string;
  item: SignoffPendingItem;
}

// What the bar counts: the pending sign-offs, the pending returns, the pending state changes, and the other changed nodes.
// The other changed nodes have a node file with changes that git does not hold in HEAD. They are not part of the commit.
// A node with a pending decision is not an other changed node.
export interface BarLists {
  signoffs: BarDecision[];
  returns: BarDecision[];
  states: BarDecision[];
  others: { graph: string; node: string }[];
}

export function barLists(payload: SignoffPayload | null | undefined): BarLists {
  const out: BarLists = { signoffs: [], returns: [], states: [], others: [] };
  for (const g of payload?.graphs ?? []) {
    const decided = new Set(g.pending.map((d) => d.node));
    for (const item of g.pending) (item.action === 'signoff' ? out.signoffs : item.action === 'state' ? out.states : out.returns).push({ graph: g.id, item });
    for (const node of g.changed) if (!decided.has(node)) out.others.push({ graph: g.id, node });
  }
  return out;
}

// The number of pending decisions.
export const pendingCount = (payload: SignoffPayload | null | undefined): number => (payload?.graphs ?? []).reduce((n, g) => n + g.pending.length, 0);

// True when the server gives sign-off data for the graph, so the page can show decisions.
export const hasSignoffGraph = (payload: SignoffPayload | null | undefined, graph: string): boolean => graphPayload(payload, graph) !== undefined;

// The start of the message that serve gives when a node changed after the page showed it.
export const SIGNOFF_STALE_TEXT = 'The node changed after the page showed it.';

// The git identity for a graph: the identity of the graph when it has its own, else the identity of the whole answer.
export function graphPerson(payload: SignoffPayload | null | undefined, graph: string): { person?: { name: string; email: string }; personError?: string } {
  const g = graphPayload(payload, graph);
  if (g && (g.person || g.personError)) return { person: g.person, personError: g.personError };
  return { person: payload?.person, personError: payload?.personError };
}

// Why a node takes no decision now, or undefined when it takes one. The reasons are in this order:
// no git identity, a graph with an error, a node file with changes that git does not hold in HEAD.
// `file` names the file of the node, when the page knows it.
// `kind` 'state' looks at the pending state change of the node, and by default the pending sign-off or return.
export function decisionBlock(payload: SignoffPayload | null | undefined, graph: string, node: string, file?: string, kind?: 'state'): string | undefined {
  if (!payload) return 'The server gave no sign-off data.';
  const g = graphPayload(payload, graph);
  if (!g) return 'The server gives no sign-off for this graph.';
  const who = graphPerson(payload, graph);
  if (!who.person) return who.personError ?? 'Git has no identity for this repository. Run "git config user.name <your name>" and "git config user.email <your email>".';
  if (g.error) return g.error;
  const pending = g.pending.find((d) => d.node === node && (d.action === 'state') === (kind === 'state'));
  if (pending && !pending.clean && pending.problem) return pending.problem;
  if (g.changed.includes(node)) return `The file${file ? ` "${file}"` : ''} of this node has changes that are not committed, so the node takes no decision. Commit or discard the changes first.`;
  return undefined;
}
