// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Decisions on the go. An agent asks for a decision and goes on with other work. The project routes the
// decision to the agent or to a person. Each answer becomes a decision node of the graph.
// The state of the decisions of 1 graph is a list of events in the order of the log. `foldDecisions` turns the events into decisions.
// This module does no I/O. It reads no clock, no file and no random number. The caller passes the time.
// The profile key `decisions` names the node kind, the node fields, the link field and the routing rules. See `DecisionsSpec`.
import { QueryError, validateNode } from './agent.js';
import { textHash } from './embed.js';
import { getPath, kindOf } from './profile.js';
import { provenanceFields } from './provenance.js';
import { conceptOf } from './vocabulary.js';
import type { DecisionFieldNames, DecisionRule, DecisionsSpec, Graph, Index, Profile } from './types.js';

export type DecisionStatus = 'open' | 'answered';
export const DECISION_STATUSES: DecisionStatus[] = ['open', 'answered'];

export interface DecisionOption {
  id: string;
  label: string;
  description?: string;
}

// Where a decision goes. `rule` is the position of the rule that matched, counted from 1. A decision that no rule matched has no rule.
export interface DecisionRoute {
  to: 'agent' | 'person' | 'role';
  // The name of the person or of the role. A decision that no rule matched goes to "a person" and has no name.
  name?: string;
  rule?: number;
}

export interface DecisionActor {
  type: 'agent' | 'person';
  name: string;
}

export interface DecisionAskedEvent {
  type: 'asked';
  id: string;
  time: string;
  agent: string;
  question: string;
  options: DecisionOption[];
  recommended: { option: string; reason: string };
  concerns: string[];
  kind?: string;
  blocking: boolean;
  meanwhile?: string;
}

export interface DecisionJoinedEvent {
  type: 'joined';
  id: string;
  time: string;
  agent: string;
}

export interface DecisionRoutedEvent {
  type: 'routed';
  id: string;
  time: string;
  route: DecisionRoute;
}

export interface DecisionAnsweredEvent {
  type: 'answered';
  id: string;
  time: string;
  by: DecisionActor;
  // The id of the chosen option, or the answer as text in `other`. An answer has 1 of them.
  choice?: string;
  other?: string;
  reason: string;
}

export type DecisionEvent = DecisionAskedEvent | DecisionJoinedEvent | DecisionRoutedEvent | DecisionAnsweredEvent;

export interface DecisionAnswer {
  by: DecisionActor;
  choice?: string;
  other?: string;
  reason: string;
  time: string;
}

export interface Decision {
  id: string;
  status: DecisionStatus;
  question: string;
  options: DecisionOption[];
  recommended: { option: string; reason: string };
  concerns: string[];
  kind?: string;
  blocking: boolean;
  meanwhile?: string;
  askedAt: string;
  // The agents that asked, in the order of their requests.
  askedBy: string[];
  route?: DecisionRoute;
  answer?: DecisionAnswer;
  // The answers that the current answer replaced, the oldest first.
  history: DecisionAnswer[];
}

export const DEFAULT_DECISION_FIELDS: Required<DecisionFieldNames> = {
  options: 'options',
  choice: 'choice',
  reason: 'reason',
  takenBy: 'takenBy',
  by: 'by',
  at: 'at',
  askedBy: 'askedBy',
  decisionKind: 'decisionKind',
};

export const decisionFieldNames = (spec: DecisionsSpec): Required<DecisionFieldNames> => ({ ...DEFAULT_DECISION_FIELDS, ...spec.fields });

const EVENT_TYPES = ['asked', 'joined', 'routed', 'answered'];

const filled = (v: unknown): v is string => typeof v === 'string' && v !== '';
const optionalText = (v: unknown): boolean => v === undefined || typeof v === 'string';

// The problem of the nested options of an `asked` event, or undefined.
function optionsProblem(options: unknown[]): string | undefined {
  for (const [i, o] of options.entries()) {
    if (!isObject(o)) return `has an option ${i + 1} that is not an object`;
    if (!filled(o.id) || !filled(o.label)) return `has an option ${i + 1} with no text in "id" or "label"`;
    if (!optionalText(o.description)) return `has an option ${i + 1} whose "description" is not a text`;
  }
  return undefined;
}

// The problem of 1 value that should be an event of the log, or undefined. It checks the shape that `foldDecisions` and the dashboard read.
export function decisionEventProblem(value: unknown): string | undefined {
  if (!isObject(value)) return 'is not an object';
  const e = value;
  if (typeof e.type !== 'string' || !EVENT_TYPES.includes(e.type)) return `has the type ${JSON.stringify(e.type)}. The types are: ${EVENT_TYPES.join(', ')}`;
  for (const key of ['id', 'time']) if (!filled(e[key])) return `has no text in "${key}"`;
  if (Number.isNaN(Date.parse(e.time as string))) return `has a "time" that is not a date: ${JSON.stringify(e.time)}`;
  if (e.type === 'asked') {
    for (const key of ['agent', 'question']) if (!filled(e[key])) return `has no text in "${key}"`;
    if (!Array.isArray(e.options) || !Array.isArray(e.concerns)) return 'has no list in "options" or "concerns"';
    const bad = optionsProblem(e.options);
    if (bad) return bad;
    if (e.concerns.some((c) => !filled(c))) return 'has a node id in "concerns" that is not a text';
    const r = e.recommended;
    if (!isObject(r) || !filled(r.option) || typeof r.reason !== 'string') return 'has no "recommended" with an "option" and a "reason" as text';
    if (typeof e.blocking !== 'boolean') return 'has a "blocking" that is not true or false';
    if (!optionalText(e.kind) || !optionalText(e.meanwhile)) return 'has a "kind" or a "meanwhile" that is not a text';
  }
  if (e.type === 'joined' && !filled(e.agent)) return 'has no text in "agent"';
  if (e.type === 'routed') {
    const r = e.route;
    if (!isObject(r)) return 'has no "route"';
    if (r.to !== 'agent' && r.to !== 'person' && r.to !== 'role') return `has a route to ${JSON.stringify(r.to)}. A route goes to agent, person or role`;
    if (!optionalText(r.name)) return 'has a route whose "name" is not a text';
    if (r.rule !== undefined && (typeof r.rule !== 'number' || !Number.isInteger(r.rule) || r.rule < 1)) return 'has a route whose "rule" is not a whole number from 1';
  }
  if (e.type === 'answered') {
    const by = e.by;
    if (!isObject(by) || (by.type !== 'agent' && by.type !== 'person') || !filled(by.name)) return 'has no "by" with a "type" (agent or person) and a "name" as text';
    if (!optionalText(e.choice) || !optionalText(e.other)) return 'has a "choice" or an "other" that is not a text';
    if (typeof e.reason !== 'string') return 'has a "reason" that is not a text';
  }
  return undefined;
}

// A check of the log, line by line. Each call takes the next event and returns the problem of an answer whose choice is not an option
// of its decision, or undefined. The options of a decision are the options of its first request.
export function decisionChoiceChecker(): (e: DecisionEvent) => string | undefined {
  const options = new Map<string, string[]>();
  return (e) => {
    if (e.type === 'asked') {
      if (!options.has(e.id)) options.set(e.id, e.options.map((o) => o.id));
      return undefined;
    }
    if (e.type !== 'answered' || e.choice === undefined) return undefined;
    const known = options.get(e.id);
    if (known && !known.includes(e.choice)) return `answers the decision "${e.id}" with the choice "${e.choice}", which is not an option of it. The options are: ${known.join(', ')}`;
    return undefined;
  };
}

// Turns the events into decisions, in the order of the first request of each. An event for an unknown decision is skipped.
// A second `asked` event for the same id works like `joined`. A later answer replaces the answer before it, and the old one stays in `history`.
// An answer of an agent never replaces the answer of a person. An answer whose choice is not an option of the decision is skipped.
export function foldDecisions(events: DecisionEvent[]): Decision[] {
  const byId = new Map<string, Decision>();
  const join = (d: Decision, agent: string) => {
    if (!d.askedBy.includes(agent)) d.askedBy.push(agent);
  };
  for (const e of events) {
    const d = byId.get(e.id);
    if (e.type === 'asked') {
      if (d) join(d, e.agent);
      else {
        byId.set(e.id, {
          id: e.id,
          status: 'open',
          question: e.question,
          options: e.options,
          recommended: e.recommended,
          concerns: e.concerns,
          ...(e.kind === undefined ? {} : { kind: e.kind }),
          blocking: e.blocking,
          ...(e.meanwhile === undefined ? {} : { meanwhile: e.meanwhile }),
          askedAt: e.time,
          askedBy: [e.agent],
          history: [],
        });
      }
    } else if (!d) continue;
    else if (e.type === 'joined') join(d, e.agent);
    else if (e.type === 'routed') d.route = e.route;
    else {
      if (e.choice !== undefined && !d.options.some((o) => o.id === e.choice)) continue;
      if (d.answer?.by.type === 'person' && e.by.type === 'agent') continue;
      if (d.answer) d.history.push(d.answer);
      d.answer = { by: e.by, ...(e.choice === undefined ? {} : { choice: e.choice }), ...(e.other === undefined ? {} : { other: e.other }), reason: e.reason, time: e.time };
      d.status = 'answered';
    }
  }
  return [...byId.values()];
}

// ---------- the id ----------

const slug = (text: string, max: number): string =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');

// The question with no difference in case and no extra white space.
export const normaliseQuestion = (question: string): string => question.trim().replace(/\s+/g, ' ').toLowerCase();

// The ids of the nodes of a decision, with no duplicate, in sorted order.
export const sortedConcerns = (concerns: string[] | undefined): string[] => [...new Set(concerns ?? [])].sort();

// The prefix of the ids of the decision nodes: the prefix of the kind, or the id of the kind.
export const decisionPrefix = (profile: Profile, spec: DecisionsSpec): string => slug(kindOf(profile, spec.kind)?.prefix ?? spec.kind, 20) || 'decision';

// The id of a decision. It has no random part. 2 requests with the same question (no difference in case and white space)
// about the same set of nodes give the same id. The id is safe as a file name.
export function decisionId(prefix: string, question: string, concerns: string[] | undefined): string {
  const hash = textHash([normaliseQuestion(question), ...sortedConcerns(concerns)].join('\n')).slice(-8);
  const words = slug(question, 40);
  return [prefix, words, hash].filter(Boolean).join('-');
}

export const SAFE_DECISION_ID = /^[a-z0-9][a-z0-9-]*$/;

// ---------- the request ----------

export interface DecisionRequest {
  agent: string;
  question: string;
  options: DecisionOption[];
  recommended: { option: string; reason: string };
  concerns?: string[];
  kind?: string;
  blocking: boolean;
  meanwhile?: string;
}

// The problems of a request. `known` says whether a node id exists in the graph.
export function decisionRequestProblems(request: DecisionRequest, known: (id: string) => boolean): string[] {
  const out: string[] = [];
  const text = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  if (!text(request.agent)) out.push('The agent name must not be empty.');
  if (!text(request.question)) out.push('The question must not be empty.');
  const options = request.options ?? [];
  if (options.length < 2) out.push('A decision needs 2 or more options.');
  const ids = new Set<string>();
  for (const o of options) {
    if (!text(o?.id) || !text(o?.label)) out.push('Each option needs an id and a label that are not empty.');
    else if (ids.has(o.id)) out.push(`The option id "${o.id}" is used twice. Each option needs its own id.`);
    else ids.add(o.id);
  }
  if (!ids.has(request.recommended?.option)) out.push(`The recommended option "${String(request.recommended?.option)}" is not one of the options. The options are: ${[...ids].join(', ')}.`);
  if (!text(request.recommended?.reason)) out.push('The recommended option needs a reason.');
  for (const id of request.concerns ?? []) if (!known(id)) out.push(`The node "${id}" is not in the graph.`);
  if (typeof request.blocking !== 'boolean') out.push('The input "blocking" must be true or false.');
  else if (request.blocking && !text(request.meanwhile)) out.push('A decision that blocks the work needs a text that says what the agent does meanwhile.');
  return out;
}

// ---------- routing ----------

// True when `id` is `ancestor` or has `ancestor` above it in the hierarchy.
function isUnder(byId: Index['byId'], id: string, ancestor: string): boolean {
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const next = queue.pop()!;
    if (next === ancestor) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(byId.get(next)?.up ?? []));
  }
  return false;
}

const holds = (value: unknown, wanted: string): boolean => (Array.isArray(value) ? value.some((x) => String(x) === wanted) : value !== undefined && value !== null && String(value) === wanted);

// True when every part of the `match` of a rule holds. A rule with no part matches nothing.
// `source` names the id key and the kind key of the graph files. A `match.field` reads the fields of a node as its file holds them, so it can name these 2 keys too.
export function ruleMatches(rule: DecisionRule, byId: Index['byId'], decision: { kind?: string; concerns: string[] }, source: Pick<Profile['source'], 'id' | 'kind'>): boolean {
  const m = rule.match;
  const nodes = decision.concerns.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  let parts = 0;
  if (m.kind !== undefined) {
    parts++;
    if (decision.kind !== m.kind) return false;
  }
  if (m.field !== undefined) {
    parts++;
    if (!nodes.some((n) => holds(getPath({ ...n.d, [source.id]: n.id, [source.kind]: n.kind }, m.field!.name), m.field!.value))) return false;
  }
  if (m.node !== undefined) {
    parts++;
    if (!decision.concerns.some((id) => isUnder(byId, id, m.node!))) return false;
  }
  if (m.lifecycle !== undefined) {
    parts++;
    if (!nodes.length || !nodes.every((n) => n.lifecycle === m.lifecycle)) return false;
  }
  return parts > 0;
}

// The route of a decision. The first rule that matches wins. No match gives a person, so a new kind of decision is never taken in silence.
export function routeDecision(spec: DecisionsSpec, byId: Index['byId'], decision: { kind?: string; concerns: string[] }, source: Pick<Profile['source'], 'id' | 'kind'>): DecisionRoute {
  const rules = spec.routing ?? [];
  for (let i = 0; i < rules.length; i++) {
    if (!ruleMatches(rules[i], byId, decision, source)) continue;
    const to = rules[i].to;
    if (to === 'agent') return { to: 'agent', rule: i + 1 };
    if ('person' in to) return { to: 'person', name: to.person, rule: i + 1 };
    return { to: 'role', name: to.role, rule: i + 1 };
  }
  return { to: 'person' };
}

// ---------- the plan of a request ----------

export interface DecisionPlan {
  id: string;
  // The events to append to the log. The list is empty when the request changes nothing.
  events: DecisionEvent[];
  // The decision after the events.
  decision: Decision;
  // True when the request joined a decision that was open.
  joined: boolean;
  // True when the request made a new decision.
  created: boolean;
}

// Plans the events of a request. `events` is the log so far. The function appends nothing.
// A request for an open decision joins it. A request for an answered decision returns it and records nothing.
// A decision that a rule routes to the agent is answered at once with the recommended option.
export function planDecisionRequest(profile: Profile, spec: DecisionsSpec, index: Pick<Index, 'byId'>, events: DecisionEvent[], request: DecisionRequest, time: string): DecisionPlan {
  const problems = decisionRequestProblems(request, (id) => index.byId.has(id));
  if (problems.length) throw new QueryError(`The request is not valid. ${problems.join(' ')}`);
  const concerns = sortedConcerns(request.concerns);
  const id = decisionId(decisionPrefix(profile, spec), request.question, concerns);
  const existing = foldDecisions(events).find((d) => d.id === id);
  if (existing?.status === 'answered') return { id, events: [], decision: existing, joined: false, created: false };
  if (existing) {
    const added: DecisionEvent[] = existing.askedBy.includes(request.agent) ? [] : [{ type: 'joined', id, time, agent: request.agent }];
    return { id, events: added, decision: foldDecisions([...events, ...added]).find((d) => d.id === id)!, joined: true, created: false };
  }
  const asked: DecisionEvent = {
    type: 'asked',
    id,
    time,
    agent: request.agent,
    question: request.question.trim(),
    options: request.options.map((o) => ({ id: o.id, label: o.label, ...(o.description ? { description: o.description } : {}) })),
    recommended: { option: request.recommended.option, reason: request.recommended.reason },
    concerns,
    ...(request.kind ? { kind: request.kind } : {}),
    blocking: request.blocking,
    ...(request.meanwhile ? { meanwhile: request.meanwhile } : {}),
  };
  const route = routeDecision(spec, index.byId, { kind: request.kind, concerns }, profile.source);
  const added: DecisionEvent[] = [asked, { type: 'routed', id, time, route }];
  if (route.to === 'agent') added.push({ type: 'answered', id, time, by: { type: 'agent', name: request.agent }, choice: request.recommended.option, reason: request.recommended.reason });
  return { id, events: added, decision: foldDecisions([...events, ...added]).find((d) => d.id === id)!, joined: false, created: true };
}

// ---------- the answer of a person or an agent ----------

export interface DecisionAnswerInput {
  by: DecisionActor;
  choice?: string;
  other?: string;
  reason?: string;
}

// Makes the `answered` event for an open or answered decision. It throws a QueryError when the answer is not valid.
// A person can replace the answer of an agent or of a person. An agent cannot replace the answer of a person.
export function decisionAnswerEvent(decisions: Decision[], id: string, input: DecisionAnswerInput, time: string): DecisionAnsweredEvent {
  const d = decisions.find((x) => x.id === id);
  if (!d) throw new QueryError(`Unknown decision "${id}".${decisions.length ? ` The decisions are: ${decisions.map((x) => x.id).join(', ')}.` : ' The log has no decision.'}`);
  if (typeof input.by?.name !== 'string' || !input.by.name.trim()) throw new QueryError('The answer needs the name of who takes the decision.');
  const hasChoice = input.choice !== undefined && input.choice !== '';
  const hasOther = input.other !== undefined && input.other.trim() !== '';
  if (hasChoice === hasOther) throw new QueryError('Give 1 of "choice" (the id of an option) and "other" (an answer as text).');
  if (hasChoice && !d.options.some((o) => o.id === input.choice)) throw new QueryError(`The choice "${input.choice}" is not an option of the decision "${id}". The options are: ${d.options.map((o) => o.id).join(', ')}.`);
  if (d.answer?.by.type === 'person' && input.by.type === 'agent') throw new QueryError(`The decision "${id}" has the answer of a person. An agent cannot replace it.`);
  return {
    type: 'answered',
    id,
    time,
    by: { type: input.by.type, name: input.by.name.trim() },
    ...(hasChoice ? { choice: input.choice } : { other: input.other!.trim() }),
    reason: (input.reason ?? '').trim(),
  };
}

// ---------- the node ----------

// The decision node of an answered decision, as a plain object in the kind and the fields that the profile names.
// `known` finds the kind of a concerned node. It is needed only when the provenance source of the profile has a kind.
export function decisionNode(profile: Profile, spec: DecisionsSpec, decision: Decision, known?: Pick<Index, 'byId'>): Record<string, unknown> {
  const answer = decision.answer;
  if (!answer) throw new QueryError(`The decision "${decision.id}" has no answer, so it has no node.`);
  const f = decisionFieldNames(spec);
  const choice = decision.options.find((o) => o.id === answer.choice);
  const chosen = answer.other ?? choice?.label ?? '';
  const node: Record<string, unknown> = { [profile.source.id]: decision.id, [profile.source.kind]: spec.kind };
  const title = profile.fields.title[0];
  const statement = profile.fields.statement[0];
  if (title !== undefined) node[title] = decision.question;
  if (statement !== undefined) node[statement] = [`Chosen: ${chosen.replace(/\.+$/, '')}.`, answer.reason].filter(Boolean).join(' ');
  node[f.options] = decision.options;
  node[f.choice] = answer.other ?? answer.choice;
  if (answer.reason) node[f.reason] = answer.reason;
  node[f.takenBy] = answer.by.type;
  node[f.by] = answer.by.name;
  node[f.at] = answer.time;
  node[f.askedBy] = decision.askedBy;
  if (decision.kind) node[f.decisionKind] = decision.kind;
  node[spec.links] = decision.concerns;
  const p = profile.provenance;
  if (p) {
    const marker = spec.marker?.[answer.by.type];
    if (p.marker && marker !== undefined) node[p.marker.field] = marker;
    if (p.source) {
      if (p.source.kind === undefined) node[p.source.field] = `${spec.log}#${decision.id}`;
      else {
        const source = decision.concerns.find((id) => known?.byId.get(id)?.kind === p.source!.kind);
        if (source !== undefined) node[p.source.field] = source;
      }
    }
    if (p.retrieved !== undefined) node[p.retrieved] = answer.time.slice(0, 10);
    if (p.agent !== undefined) node[p.agent] = answer.by.name;
    if (p.note !== undefined && answer.reason) node[p.note] = answer.reason;
  }
  return node;
}

// The problems of a new or replaced decision node against the graph. The check does not count the old node with the same id.
// A node of another kind with the same id is a problem. `today` is the date of the check, YYYY-MM-DD.
export function decisionNodeProblems(graph: Graph, profile: Profile, spec: DecisionsSpec, node: Record<string, unknown>, today?: string): string[] {
  const list = Array.isArray(graph[profile.source.nodes]) ? (graph[profile.source.nodes] as Record<string, unknown>[]) : [];
  const id = node[profile.source.id];
  const clash = list.find((n) => n[profile.source.id] === id && (n[profile.source.kind] ?? profile.source.defaultKind) !== spec.kind);
  if (clash) return [`The graph has a node "${String(id)}" of another kind. A decision node cannot take its id.`];
  const rest: Graph = { ...graph, [profile.source.nodes]: list.filter((n) => n[profile.source.id] !== id) };
  return validateNode(rest, profile, node, [], today).errors;
}

// The problem of the content of a node file that exists, or undefined when the store may replace it.
// The file must hold 1 node with the id of the decision and the decision kind of the profile.
export function decisionNodeFileProblem(content: unknown, profile: Profile, spec: DecisionsSpec, id: string): string | undefined {
  const nodes = Array.isArray(content) ? content : [content];
  if (nodes.length !== 1 || !isObject(nodes[0])) return `holds ${Array.isArray(content) ? `${content.length} entries` : 'no node'}. It must hold 1 node, the decision node "${id}"`;
  const node = nodes[0];
  if (node[profile.source.id] !== id) return `holds the node "${String(node[profile.source.id])}". It must hold the decision node "${id}"`;
  const kind = node[profile.source.kind] ?? profile.source.defaultKind;
  if (kind !== spec.kind) return `holds a node of the kind "${String(kind)}". It must hold a node of the decision kind "${spec.kind}"`;
  return undefined;
}

// True when a node holds the current answer of the decision: the same choice, the same person and the same time.
export function decisionNodeIsCurrent(content: unknown, spec: DecisionsSpec, decision: Decision): boolean {
  const answer = decision.answer;
  const node = Array.isArray(content) ? content[0] : content;
  if (!answer || !isObject(node)) return false;
  const f = decisionFieldNames(spec);
  return node[f.at] === answer.time && node[f.by] === answer.by.name && node[f.choice] === (answer.other ?? answer.choice);
}

// ---------- the profile ----------

// True when a path stays inside its root: it is not empty, not absolute and has no `..` part.
export function isInsideRoot(path: unknown): boolean {
  if (typeof path !== 'string' || !path.trim() || path.includes('\0')) return false;
  if (/^([\\/]|[A-Za-z]:)/.test(path)) return false;
  return !path.split(/[\\/]/).includes('..');
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// The problems of the `decisions` key of a profile. A profile with no key has none.
export function profileDecisionsProblems(p: Profile): string[] {
  const d = p.decisions;
  if (!d) return [];
  const out: string[] = [];
  const kind = kindOf(p, d.kind);
  if (!kind) out.push(`profile decisions kind names the unknown kind "${d.kind}"`);
  else if (kind.role === 'part' || kind.role === 'check') out.push(`profile decisions kind names the kind "${d.kind}", which has the role "${kind.role}". A decision node needs a kind with the role "linked" or "hierarchy".`);
  if (!p.links?.includes(d.links)) out.push(`profile decisions links names the field "${d.links}", which is not one of the links of the profile. The links are: ${(p.links ?? []).join(', ') || 'none'}.`);
  if (!isInsideRoot(d.log)) out.push(`profile decisions log "${String(d.log)}" must be a path inside the folder of the profile. It must not be empty, not absolute and must have no ".." part.`);
  if (!isInsideRoot(d.folder)) out.push(`profile decisions folder "${String(d.folder)}" must be a path inside the graph folder. It must not be empty, not absolute and must have no ".." part.`);
  const names = decisionFieldNames(d);
  const taken = new Map<string, string>();
  const claim = (name: string | undefined, what: string) => {
    if (name === undefined) return;
    const other = taken.get(name);
    if (other) out.push(`profile decisions uses the field "${name}" for ${other} and for ${what}. Use a different field for each.`);
    else taken.set(name, what);
  };
  claim(p.source.id, 'the id key');
  claim(p.source.kind, 'the kind key');
  claim(p.fields.title[0], 'the title');
  claim(p.fields.statement[0], 'the statement');
  claim(d.links, 'the links');
  provenanceFields(p.provenance).forEach((f) => claim(f, 'a provenance part'));
  (Object.keys(DEFAULT_DECISION_FIELDS) as (keyof DecisionFieldNames)[]).forEach((key) => claim(names[key], `the answer part "${key}"`));
  d.routing?.forEach((rule, i) => {
    const where = `profile decisions routing rule ${i + 1}`;
    const m = (rule as Partial<DecisionRule>).match;
    if (!isObject(m) || !['kind', 'field', 'node', 'lifecycle'].some((k) => (m as Record<string, unknown>)[k] !== undefined)) out.push(`${where} has no match part. A match needs at least 1 of kind, field, node and lifecycle.`);
    else {
      for (const k of ['kind', 'node', 'lifecycle'] as const) if (m[k] !== undefined && (typeof m[k] !== 'string' || !m[k])) out.push(`${where} has an empty or wrong match ${k}. It must be a text.`);
      const f = m.field;
      if (f !== undefined && (!isObject(f) || typeof f.name !== 'string' || !f.name || typeof f.value !== 'string')) out.push(`${where} has a match field that needs a "name" and a "value" as text.`);
    }
    const to: unknown = (rule as Partial<DecisionRule>).to;
    const named = isObject(to) && Object.keys(to).length === 1 && ['person', 'role'].some((k) => typeof to[k] === 'string' && (to[k] as string).trim() !== '');
    if (to !== 'agent' && !named) out.push(`${where} has a wrong "to". Use "agent", { person: <name> } or { role: <name> }.`);
  });
  if (d.marker) {
    const marker = p.provenance?.marker;
    if (!marker) out.push('profile decisions marker needs a provenance marker in the profile');
    else {
      const scheme = p.vocabularies?.[marker.vocabulary];
      for (const [who, code] of Object.entries(d.marker)) {
        if (code !== undefined && scheme && Array.isArray(scheme.concepts) && !conceptOf(scheme, code)) out.push(`profile decisions marker ${who} names the code "${code}", which is not a code of the vocabulary "${marker.vocabulary}"`);
      }
    }
  }
  return out;
}

// ---------- the answer of the server ----------

// The decisions of 1 graph, as the dashboard of `serve` reads them. A graph with an unreadable log has `error` and no `decisions`.
export interface DecisionsGraphPayload {
  id: string;
  label: string;
  decisions?: Decision[];
  error?: string;
}

// The answer of `GET /api/decisions`. `person` is the name that the server records for an answer of a person.
export interface DecisionsPayload {
  person: string;
  graphs: DecisionsGraphPayload[];
}

// The body of `POST /api/decisions/answer`.
export interface DecisionAnswerBody {
  graph: string;
  id: string;
  choice?: string;
  other?: string;
  reason?: string;
}

// The answer of `POST /api/decisions/answer`.
export interface DecisionAnswerResult {
  graph: string;
  decision: Decision;
}
