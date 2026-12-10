// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Unit tests of the decisions in the core: the events, the id, the validation of a request, the routing,
// the answer and the decision node. The tests do no file I/O and read no clock. Each test runs on 2 profiles.
import { describe, expect, it } from 'vitest';
import {
  QueryError,
  decisionAnswerEvent,
  decisionChoiceChecker,
  decisionEventProblem,
  decisionId,
  decisionNode,
  decisionNodeProblems,
  decisionRequestProblems,
  foldDecisions,
  isInsideRoot,
  planDecisionRequest,
  profileDecisionsProblems,
  routeDecision,
  validateGraph,
  type DecisionEvent,
  type DecisionsSpec,
  type Profile,
} from '@semspec/core';
import { T1, T2, T3, VARIANTS, request, type Variant } from './helpers/decisions';

const specOf = (v: Variant): DecisionsSpec => v.profile.decisions!;
const plan = (v: Variant, events: DecisionEvent[], over: Record<string, unknown> = {}, time = T1) => planDecisionRequest(v.profile, specOf(v), v.index, events, request(over) as never, time);
const withRoutes = (v: Variant, routing: DecisionsSpec['routing']): DecisionsSpec => ({ ...specOf(v), routing });
const route = (v: Variant, spec: DecisionsSpec, decision: { kind?: string; concerns: string[] }) => routeDecision(spec, v.index.byId, decision, v.profile.source);

describe.each(VARIANTS.map((v) => [v.label, v] as const))('decisions in the core with the %s profile', (_label, v) => {
  it('records an open decision with the question, the options, the recommendation, the nodes and the agent', () => {
    const p = plan(v, [], { concerns: ['low2', 'low1'], kind: undefined });
    expect(p.created).toBe(true);
    const asked = p.events[0];
    expect(asked).toMatchObject({ type: 'asked', agent: 'agent-1', question: 'Which way do we write the labels?', concerns: ['low1', 'low2'], time: T1 });
    expect(asked).toMatchObject({ options: [{ id: 'short' }, { id: 'long', description: 'Full words' }], recommended: { option: 'short', reason: 'Short labels fit the narrow table.' } });
    expect(p.decision).toMatchObject({ status: 'open', askedBy: ['agent-1'], concerns: ['low1', 'low2'] });
    expect(p.decision.route).toEqual({ to: 'person', rule: 2, name: v.people.person });
  });

  it('states whether the decision blocks the work and what the agent does meanwhile', () => {
    const blocking = plan(v, [], { blocking: true, meanwhile: 'Write the tests first.' });
    expect(blocking.decision).toMatchObject({ blocking: true, meanwhile: 'Write the tests first.' });
    expect(plan(v, [], { blocking: false }).decision).toMatchObject({ blocking: false });
    expect(plan(v, [], { blocking: false }).decision.meanwhile).toBeUndefined();
    expect(() => plan(v, [], { blocking: true })).toThrow(/meanwhile/);
    expect(() => plan(v, [], { blocking: undefined })).toThrow(/blocking/);
  });

  it('refuses a request that is not valid with a clear message', () => {
    const known = (id: string) => v.index.byId.has(id);
    const bad = (over: Record<string, unknown>) => decisionRequestProblems(request(over) as never, known).join(' ');
    expect(bad({ question: '  ' })).toMatch(/question must not be empty/);
    expect(bad({ agent: '' })).toMatch(/agent name must not be empty/);
    expect(bad({ options: [{ id: 'a', label: 'A' }] })).toMatch(/2 or more options/);
    expect(bad({ options: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }], recommended: { option: 'a', reason: 'x' } })).toMatch(/"a" is used twice/);
    expect(bad({ recommended: { option: 'other', reason: 'x' } })).toMatch(/"other" is not one of the options/);
    expect(bad({ recommended: { option: 'short', reason: '' } })).toMatch(/needs a reason/);
    expect(bad({ concerns: ['low1', 'nowhere'] })).toMatch(/"nowhere" is not in the graph/);
    expect(() => plan(v, [], { concerns: ['nowhere'] })).toThrow(QueryError);
    expect(() => plan(v, [], { concerns: ['nowhere'] })).toThrow(/The request is not valid/);
    expect(bad({})).toBe('');
  });

  it('gives the same id for the same question about the same nodes with another case and other spaces', () => {
    const a = decisionId('dec', 'Which way do we write the labels?', ['low2', 'low1']);
    expect(decisionId('dec', '  which WAY do we   write the labels?', ['low1', 'low2', 'low1'])).toBe(a);
    expect(decisionId('dec', 'Which way do we write the labels?', ['low1'])).not.toBe(a);
    expect(decisionId('dec', 'Which way do we name the labels?', ['low1', 'low2'])).not.toBe(a);
    expect(a).toMatch(/^dec-which-way-do-we-write-the-labels-[0-9a-f]{8}$/);
    expect(decisionId('dec', '???', [])).toMatch(/^dec-[0-9a-f]{8}$/);
    const p = plan(v, []);
    expect(p.id).toMatch(new RegExp(`^${v.names.prefix}-which-way-`));
    expect(p.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  });

  it('joins an open decision for the same question about the same nodes and creates no second one', () => {
    const first = plan(v, []);
    const second = plan(v, first.events, { agent: 'agent-2', question: 'WHICH way do we write the labels?  ' }, T2);
    expect(second).toMatchObject({ id: first.id, joined: true, created: false });
    expect(second.events).toEqual([{ type: 'joined', id: first.id, time: T2, agent: 'agent-2' }]);
    const all = foldDecisions([...first.events, ...second.events]);
    expect(all).toHaveLength(1);
    expect(all[0].askedBy).toEqual(['agent-1', 'agent-2']);
    // The same agent again adds no event.
    expect(plan(v, [...first.events, ...second.events], { agent: 'agent-2' }, T3).events).toEqual([]);
  });

  it('returns an answered decision and records nothing', () => {
    const first = plan(v, [], { kind: v.kinds.style });
    expect(first.decision.status).toBe('answered');
    const again = plan(v, first.events, { agent: 'agent-2', kind: v.kinds.style }, T2);
    expect(again).toMatchObject({ id: first.id, events: [], joined: false, created: false });
    expect(again.decision.status).toBe('answered');
  });

  it('matches a rule by the kind of the decision', () => {
    const spec = withRoutes(v, [{ match: { kind: v.kinds.style }, to: { person: 'Ann' } }]);
    expect(route(v, spec, { kind: v.kinds.style, concerns: [] })).toEqual({ to: 'person', name: 'Ann', rule: 1 });
    expect(route(v, spec, { kind: v.kinds.wording, concerns: [] })).toEqual({ to: 'person' });
    expect(route(v, spec, { concerns: [] })).toEqual({ to: 'person' });
  });

  it('matches a rule by a field of a concerned node, as text or in a list', () => {
    const area = v.names.areaField;
    const spec = withRoutes(v, [{ match: { field: { name: area, value: 'billing' } }, to: 'agent' }, { match: { field: { name: area, value: 'ui' } }, to: { role: 'ux' } }]);
    expect(route(v, spec, { concerns: ['low1'] })).toEqual({ to: 'agent', rule: 1 });
    expect(route(v, spec, { concerns: ['low2', 'top1'] })).toEqual({ to: 'role', name: 'ux', rule: 2 });
    expect(route(v, spec, { concerns: ['top1'] })).toEqual({ to: 'person' });
    expect(route(v, spec, { concerns: ['nowhere'] })).toEqual({ to: 'person' });
  });

  it('matches a rule by a node or a node below it in the hierarchy', () => {
    const spec = withRoutes(v, [{ match: { node: 'top1' }, to: 'agent' }]);
    expect(route(v, spec, { concerns: ['top1'] })).toEqual({ to: 'agent', rule: 1 });
    expect(route(v, spec, { concerns: ['low1'] })).toEqual({ to: 'agent', rule: 1 });
    expect(route(v, spec, { concerns: ['low2', 'low1'] })).toEqual({ to: 'agent', rule: 1 });
    expect(route(v, spec, { concerns: ['low2'] })).toEqual({ to: 'person' });
    expect(route(v, spec, { concerns: [] })).toEqual({ to: 'person' });
  });

  it('matches a rule by the lifecycle state of every concerned node', () => {
    const spec = withRoutes(v, [{ match: { lifecycle: 'draft' }, to: 'agent' }]);
    expect(route(v, spec, { concerns: ['low2', 'low3'] })).toEqual({ to: 'agent', rule: 1 });
    expect(route(v, spec, { concerns: ['low2', 'low1'] })).toEqual({ to: 'person' });
    expect(route(v, spec, { concerns: [] })).toEqual({ to: 'person' });
  });

  it('needs every part of 1 match and takes the first rule that matches', () => {
    const spec = withRoutes(v, [
      { match: { kind: v.kinds.wording, lifecycle: 'draft' }, to: { person: 'Ann' } },
      { match: { kind: v.kinds.wording }, to: 'agent' },
      { match: { kind: v.kinds.wording }, to: { role: 'late' } },
    ]);
    expect(route(v, spec, { kind: v.kinds.wording, concerns: ['low2'] })).toEqual({ to: 'person', name: 'Ann', rule: 1 });
    expect(route(v, spec, { kind: v.kinds.wording, concerns: ['low1'] })).toEqual({ to: 'agent', rule: 2 });
    expect(route(v, spec, { kind: v.kinds.style, concerns: ['low2'] })).toEqual({ to: 'person' });
  });

  it('routes a decision that no rule matches to a person', () => {
    const p = plan(v, [], { concerns: ['top1'] });
    expect(p.decision.route).toEqual({ to: 'person' });
    expect(p.decision.status).toBe('open');
    expect(p.events.map((e) => e.type)).toEqual(['asked', 'routed']);
    expect(route(v, withRoutes(v, undefined), { concerns: ['low1'] })).toEqual({ to: 'person' });
    expect(route(v, withRoutes(v, []), { kind: v.kinds.style, concerns: [] })).toEqual({ to: 'person' });
  });

  it('answers a decision that a rule routes to the agent at once with the recommended option and its reason', () => {
    const p = plan(v, [], { kind: v.kinds.style, agent: 'agent-7' });
    expect(p.events.map((e) => e.type)).toEqual(['asked', 'routed', 'answered']);
    expect(p.events[2]).toEqual({ type: 'answered', id: p.id, time: T1, by: { type: 'agent', name: 'agent-7' }, choice: 'short', reason: 'Short labels fit the narrow table.' });
    expect(p.decision).toMatchObject({ status: 'answered', route: { to: 'agent', rule: 1 }, answer: { by: { type: 'agent', name: 'agent-7' }, choice: 'short' } });
  });

  it('replaces the answer of the agent by the answer of a person and keeps the old one in the history', () => {
    const p = plan(v, [], { kind: v.kinds.style });
    const answer = decisionAnswerEvent(foldDecisions(p.events), p.id, { by: { type: 'person', name: ' Eve ' }, choice: 'long', reason: 'Clear words.' }, T2);
    expect(answer).toEqual({ type: 'answered', id: p.id, time: T2, by: { type: 'person', name: 'Eve' }, choice: 'long', reason: 'Clear words.' });
    const [d] = foldDecisions([...p.events, answer]);
    expect(d.answer).toMatchObject({ by: { type: 'person', name: 'Eve' }, choice: 'long', time: T2 });
    expect(d.history).toHaveLength(1);
    expect(d.history[0]).toMatchObject({ by: { type: 'agent' }, choice: 'short' });
    // An answer of an agent never replaces the answer of a person.
    const late: DecisionEvent = { type: 'answered', id: p.id, time: T3, by: { type: 'agent', name: 'agent-1' }, choice: 'short', reason: 'x' };
    expect(foldDecisions([...p.events, answer, late])[0].answer?.by.type).toBe('person');
    expect(() => decisionAnswerEvent(foldDecisions([...p.events, answer]), p.id, { by: { type: 'agent', name: 'agent-1' }, choice: 'short' }, T3)).toThrow(/cannot replace/);
  });

  it('checks the answer of a person: the decision, the name and 1 of the choice and the other text', () => {
    const p = plan(v, [], { concerns: ['top1'] });
    const decisions = foldDecisions(p.events);
    const person = { type: 'person' as const, name: 'Eve' };
    expect(() => decisionAnswerEvent(decisions, 'dec-missing', { by: person, choice: 'short' }, T2)).toThrow(/Unknown decision/);
    expect(() => decisionAnswerEvent(decisions, p.id, { by: { type: 'person', name: ' ' }, choice: 'short' }, T2)).toThrow(/name/);
    expect(() => decisionAnswerEvent(decisions, p.id, { by: person }, T2)).toThrow(/1 of/);
    expect(() => decisionAnswerEvent(decisions, p.id, { by: person, choice: 'short', other: 'text' }, T2)).toThrow(/1 of/);
    expect(() => decisionAnswerEvent(decisions, p.id, { by: person, choice: 'huge' }, T2)).toThrow(/not an option/);
    expect(decisionAnswerEvent(decisions, p.id, { by: person, other: ' Use icons. ' }, T2)).toMatchObject({ other: 'Use icons.', reason: '' });
  });

  it('builds the decision node in the kind and the fields that the profile names, with the provenance of the answer', () => {
    const n = v.names;
    const p = plan(v, [], { kind: v.kinds.style, concerns: ['low2', 'low1'] });
    const node = decisionNode(v.profile, specOf(v), p.decision);
    expect(node).toEqual({
      [n.id]: p.id,
      [n.kind]: n.decisionKind,
      [n.title]: 'Which way do we write the labels?',
      [n.statement]: 'Chosen: Short labels. Short labels fit the narrow table.',
      [n.options]: [{ id: 'short', label: 'Short labels' }, { id: 'long', label: 'Long labels', description: 'Full words' }],
      [n.choice]: 'short',
      [n.reason]: 'Short labels fit the narrow table.',
      [n.takenBy]: 'agent',
      [n.by]: 'agent-1',
      [n.at]: T1,
      [n.askedBy]: ['agent-1'],
      [n.topic]: v.kinds.style,
      [n.links]: ['low1', 'low2'],
      [n.marker]: v.markers.agent,
      [n.source]: `${n.log}#${p.id}`,
      [n.retrieved]: '2026-03-02',
      [n.agent]: 'agent-1',
      [n.note]: 'Short labels fit the narrow table.',
    });
    // A person with another text.
    const person = foldDecisions([...p.events, decisionAnswerEvent(foldDecisions(p.events), p.id, { by: { type: 'person', name: 'Eve' }, other: 'Use icons.' }, T2)])[0];
    expect(decisionNode(v.profile, specOf(v), person)).toMatchObject({ [n.choice]: 'Use icons.', [n.takenBy]: 'person', [n.by]: 'Eve', [n.marker]: v.markers.person, [n.retrieved]: '2026-03-02', [n.statement]: 'Chosen: Use icons.' });
    expect(() => decisionNode(v.profile, specOf(v), plan(v, [], { concerns: ['top1'] }).decision)).toThrow(/no answer/);
  });

  it('links the decision node to the nodes it concerns and passes the check of the graph', () => {
    const p = plan(v, [], { kind: v.kinds.style, concerns: ['low1', 'top2'] });
    const node = decisionNode(v.profile, specOf(v), p.decision);
    expect(node[v.names.links]).toEqual(['low1', 'top2']);
    expect(decisionNodeProblems(v.graph, v.profile, specOf(v), node, '2026-03-02')).toEqual([]);
    const grown = { [v.names.nodes]: [...v.nodes, node] };
    expect(validateGraph(grown, v.profile, undefined, '2026-03-02').errors).toEqual([]);
    // The same node replaces the old one, and a node of another kind with the same id is a problem.
    expect(decisionNodeProblems(grown, v.profile, specOf(v), node, '2026-03-02')).toEqual([]);
    expect(decisionNodeProblems(v.graph, v.profile, specOf(v), { ...node, [v.names.id]: 'low1' }, '2026-03-02').join(' ')).toMatch(/another kind/);
    // A date after the date of the check is a problem.
    expect(decisionNodeProblems(v.graph, v.profile, specOf(v), node, '2026-02-01').join(' ')).toMatch(/after today/);
  });

  it('checks the key decisions of the profile', () => {
    const base = specOf(v);
    const check = (spec: unknown, edit: (p: Record<string, any>) => void = () => undefined) => {
      const p = structuredClone(v.profile) as Record<string, any>;
      p.decisions = spec;
      edit(p);
      return profileDecisionsProblems(p as unknown as Profile).join(' | ');
    };
    expect(check(base)).toBe('');
    expect(check({ ...base, kind: 'nothing' })).toMatch(/unknown kind "nothing"/);
    expect(check({ ...base, kind: v.names.nodes === 'nodes' ? 'epic' : 'theme' }, (p) => (p.kinds[0].role = 'part'))).toMatch(/role "part"/);
    expect(check({ ...base, links: 'nothing' })).toMatch(/links names the field "nothing"/);
    expect(check({ ...base, log: '../log.jsonl' })).toMatch(/log "..\/log.jsonl" must be a path inside/);
    expect(check({ ...base, log: '/etc/log.jsonl' })).toMatch(/log "\/etc\/log.jsonl"/);
    expect(check({ ...base, folder: 'a/../../b' })).toMatch(/folder "a\/..\/..\/b"/);
    expect(check({ ...base, fields: { choice: 'reason' } })).toMatch(/uses the field "reason" for/);
    expect(check({ ...base, fields: { choice: v.names.id } })).toMatch(/the id key/);
    expect(check({ ...base, routing: [{ match: {}, to: 'agent' }] })).toMatch(/rule 1 has no match part/);
    expect(check({ ...base, routing: [{ to: 'agent' }] })).toMatch(/rule 1 has no match part/);
    expect(check({ ...base, routing: [{ match: { kind: 'a' }, to: 'someone' }] })).toMatch(/rule 1 has a wrong "to"/);
    expect(check({ ...base, routing: [{ match: { kind: 'a' }, to: { person: '' } }] })).toMatch(/wrong "to"/);
    expect(check({ ...base, routing: [{ match: { kind: 'a' }, to: { person: 'x', role: 'y' } }] })).toMatch(/wrong "to"/);
    expect(check({ ...base, routing: [{ match: { field: { name: 'x' } }, to: 'agent' }] })).toMatch(/match field/);
    expect(check({ ...base, marker: { agent: 'unknown-code' } })).toMatch(/not a code of the vocabulary/);
    expect(check({ ...base, marker: { agent: v.markers.agent } }, (p) => delete p.provenance)).toMatch(/needs a provenance marker/);
    expect(check(undefined)).toBe('');
  });

  it('keeps a path inside its root when it is not empty, not absolute and has no parent part', () => {
    expect(['log.jsonl', 'a/b.jsonl', './a', 'a/./b'].map(isInsideRoot)).toEqual([true, true, true, true]);
    expect(['', ' ', '/a', '\\a', 'C:\\a', '../a', 'a/../b', 'a\\..\\b', undefined].map(isInsideRoot)).toEqual([false, false, false, false, false, false, false, false, false]);
  });

  it('reads an event of the log only when it has the parts that the fold needs', () => {
    expect(decisionEventProblem(7)).toMatch(/not an object/);
    expect(decisionEventProblem({ type: 'moved', id: 'a', time: T1 })).toMatch(/types are/);
    expect(decisionEventProblem({ type: 'joined', id: 'a', time: T1 })).toMatch(/agent/);
    expect(decisionEventProblem({ type: 'answered', id: 'a' })).toMatch(/"time"/);
    expect(decisionEventProblem({ type: 'routed', id: 'a', time: T1, route: { to: 'person' } })).toBeUndefined();
    expect(decisionEventProblem(plan(v, []).events[0])).toBeUndefined();
    // The fold skips an event for a decision that was never asked.
    expect(foldDecisions([{ type: 'joined', id: 'ghost', time: T1, agent: 'a' }])).toEqual([]);
  });
  it('reads an event of the log only when its nested parts have the right type', () => {
    const asked = plan(v, []).events[0] as unknown as Record<string, unknown>;
    const withPart = (over: Record<string, unknown>) => decisionEventProblem({ ...asked, ...over });
    expect(withPart({})).toBeUndefined();
    expect(withPart({ options: [null, { id: 'a', label: 'A' }] })).toMatch(/option 1/);
    expect(withPart({ options: [{ id: 'a' }, { id: 'b', label: 'B' }] })).toMatch(/option 1.*"id" or "label"/);
    expect(withPart({ options: [{ id: 'a', label: 'A', description: 4 }, { id: 'b', label: 'B' }] })).toMatch(/description/);
    expect(withPart({ concerns: ['low1', 7] })).toMatch(/concerns/);
    expect(withPart({ recommended: { option: 'a' } })).toMatch(/recommended/);
    expect(withPart({ recommended: { option: 4, reason: 'x' } })).toMatch(/recommended/);
    expect(withPart({ blocking: 'yes' })).toMatch(/blocking/);
    expect(withPart({ time: 'not a date' })).toMatch(/not a date/);
    expect(withPart({ kind: 4 })).toMatch(/kind/);
    const routed = { type: 'routed', id: 'a', time: T1 };
    expect(decisionEventProblem({ ...routed, route: { to: 'nobody' } })).toMatch(/route/);
    expect(decisionEventProblem({ ...routed, route: { to: 'role', name: 4 } })).toMatch(/name/);
    expect(decisionEventProblem({ ...routed, route: { to: 'role', name: 'x', rule: 0 } })).toMatch(/rule/);
    expect(decisionEventProblem({ ...routed, route: { to: 'role', name: 'x', rule: 2 } })).toBeUndefined();
    const answered = { type: 'answered', id: 'a', time: T1, choice: 'a', reason: '' };
    expect(decisionEventProblem({ ...answered, by: { type: 'robot', name: 'x' } })).toMatch(/"by"/);
    expect(decisionEventProblem({ ...answered, by: { type: 'agent', name: '' } })).toMatch(/"by"/);
    expect(decisionEventProblem({ ...answered, by: { type: 'agent', name: 'x' }, reason: 4 })).toMatch(/reason/);
    expect(decisionEventProblem({ ...answered, by: { type: 'person', name: 'x' } })).toBeUndefined();
  });

  it('skips an answer whose choice is not an option of the decision', () => {
    const p = plan(v, []);
    const bad: DecisionEvent = { type: 'answered', id: p.id, time: T2, by: { type: 'person', name: 'Eve' }, choice: 'huge', reason: '' };
    const good: DecisionEvent = { type: 'answered', id: p.id, time: T3, by: { type: 'person', name: 'Eve' }, choice: 'long', reason: '' };
    expect(foldDecisions([...p.events, bad])[0]).toMatchObject({ status: 'open' });
    expect(foldDecisions([...p.events, bad, good])[0]).toMatchObject({ status: 'answered', answer: { choice: 'long' }, history: [] });
    const check = decisionChoiceChecker();
    expect([...p.events, bad, good].map(check)).toEqual([undefined, undefined, expect.stringMatching(/"huge".*not an option/), undefined]);
  });

  it('matches a rule on the id key and on the kind key of the graph files', () => {
    const names = v.names;
    const on = (name: string, value: string) => withRoutes(v, [{ match: { field: { name, value } }, to: { person: 'Zed' } }]);
    expect(route(v, on(names.id, 'low1'), { concerns: ['low1'] })).toEqual({ to: 'person', name: 'Zed', rule: 1 });
    expect(route(v, on(names.id, 'low1'), { concerns: ['low2'] })).toEqual({ to: 'person' });
    const lowKind = String(v.nodes.find((n) => n[names.id] === 'low1')![names.kind]);
    expect(route(v, on(names.kind, lowKind), { concerns: ['top1', 'low1'] })).toEqual({ to: 'person', name: 'Zed', rule: 1 });
    expect(route(v, on(names.kind, lowKind), { concerns: ['top1'] })).toEqual({ to: 'person' });
    // A decision of the graph that has the rule is routed by the plan too.
    const spec = on(names.id, 'low2');
    expect(planDecisionRequest(v.profile, spec, v.index, [], request({ concerns: ['low2'] }) as never, T1).decision.route).toEqual({ to: 'person', name: 'Zed', rule: 1 });
  });
});
