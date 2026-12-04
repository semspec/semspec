// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the store of the decisions: the log, the node files, the paths that it refuses and the
// answer of a person. Each test runs on 2 profiles and writes only into a temporary folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { decisionNode, foldDecisions, planDecisionRequest, type DecisionEvent } from '@semspec/core';
import { answerDecision, appendDecisionEvents, decisionLogPath, decisionNodePath, decisionStore, readDecisionEvents, readDecisions, type DecisionTarget } from '../packages/cli/src/decisions';
import { loadInputs } from '../packages/cli/src/inputs';
import { T1, T2, T3, VARIANTS, request, writeVariant, type Variant } from './helpers/decisions';

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup(v: Variant) {
  const w = writeVariant(v);
  made.push(w.dir);
  const target: DecisionTarget = { graphPath: w.graphPath, profileDir: w.dir, profile: v.profile };
  return { ...w, target };
}

// Asks as the MCP tool does: it plans, then it appends the events and the node of a decision that the agent took.
function ask(v: Variant, t: DecisionTarget, over: Record<string, unknown>, time = T1) {
  const plan = planDecisionRequest(v.profile, v.profile.decisions!, v.index, readDecisionEvents(t), request(over) as never, time);
  const node = plan.created && plan.decision.status === 'answered' ? { id: plan.id, data: decisionNode(v.profile, v.profile.decisions!, plan.decision, v.index) } : undefined;
  appendDecisionEvents(t, plan.events, node);
  return plan;
}

describe.each(VARIANTS.map((v) => [v.label, v] as const))('the decision store with the %s profile', (_label, v) => {
  it('appends the events to a JSON Lines log, 1 line for each event, and reads them in order', () => {
    const { target } = setup(v);
    expect(readDecisionEvents(target)).toEqual([]);
    const first = ask(v, target, { concerns: ['top1'] });
    ask(v, target, { agent: 'agent-2' }, T2);
    const lines = readFileSync(decisionLogPath(target), 'utf8').split('\n');
    expect(lines.pop()).toBe('');
    expect(lines.map((l) => JSON.parse(l).type)).toEqual(['asked', 'routed', 'asked', 'routed']);
    const events = readDecisionEvents(target);
    expect(events.slice(0, 2)).toEqual(first.events);
    expect(readDecisions(target).map((d) => d.status)).toEqual(['open', 'open']);
    // A log that lacks the last newline gets 1 before the next line.
    writeFileSync(decisionLogPath(target), lines.join('\n'));
    appendDecisionEvents(target, [{ type: 'joined', id: first.id, time: T3, agent: 'agent-3' }]);
    expect(readDecisionEvents(target)).toHaveLength(5);
  });

  it('names the line of a log that is not valid', () => {
    const { target } = setup(v);
    ask(v, target, {});
    writeFileSync(decisionLogPath(target), `${readFileSync(decisionLogPath(target), 'utf8')}{broken\n`);
    expect(() => readDecisionEvents(target)).toThrow(/Line 3 of the decision log .* is not valid JSON/);
    writeFileSync(decisionLogPath(target), '{"type":"moved","id":"a","time":"x"}\n');
    expect(() => readDecisionEvents(target)).toThrow(/Line 1 .* has the type "moved"/);
  });

  it('writes the node file of a decision that the agent took into the folder of the graph', () => {
    const { target, graphPath } = setup(v);
    const p = ask(v, target, { kind: v.kinds.style, concerns: ['low1'] });
    const file = decisionNodePath(target, p.id);
    expect(file).toBe(join(graphPath, v.names.folder, `${p.id}.yaml`));
    const node = parse(readFileSync(file, 'utf8'));
    expect(node).toMatchObject({ [v.names.id]: p.id, [v.names.kind]: v.names.decisionKind, [v.names.takenBy]: 'agent', [v.names.links]: ['low1'] });
    expect(readdirSync(join(graphPath, v.names.folder))).toEqual([`${p.id}.yaml`]);
  });

  it('refuses a path outside its root and an id that is not safe as a file name', () => {
    const { target, dir } = setup(v);
    const spec = v.profile.decisions!;
    const escape = (change: Record<string, unknown>) => ({ ...target, profile: { ...v.profile, decisions: { ...spec, ...change } } }) as DecisionTarget;
    expect(() => decisionLogPath(escape({ log: '../outside.jsonl' }))).toThrow(/outside its folder/);
    expect(() => decisionLogPath(escape({ log: '/tmp/outside.jsonl' }))).toThrow(/outside its folder/);
    expect(() => decisionNodePath(escape({ folder: '../outside' }), 'dec-a')).toThrow(/outside its folder/);
    expect(() => decisionNodePath(target, '../evil')).toThrow(/not safe as a file name/);
    expect(() => decisionNodePath(target, 'a/b')).toThrow(/not safe/);
    expect(() => decisionNodePath(target, '')).toThrow(/not safe/);
    expect(() => appendDecisionEvents(target, [{ type: 'joined', id: '../evil', time: T1, agent: 'a' }])).toThrow(/not safe/);
    // A link that leaves the folder is refused too.
    const outside = join(tmpdir(), `semspec-outside-${process.pid}-${v.label}`);
    mkdirSync(outside, { recursive: true });
    made.push(outside);
    symlinkSync(outside, join(dir, 'meta'));
    expect(() => decisionLogPath(escape({ log: 'meta/rulings.jsonl' }))).toThrow(/through a link/);
    expect(existsSync(join(outside, 'rulings.jsonl'))).toBe(false);
  });

  it('refuses a graph that is 1 file and writes nothing', () => {
    const { dir, target } = setup(v);
    const file = join(dir, 'graph.yaml');
    writeFileSync(file, 'nodes: []\n');
    const single: DecisionTarget = { ...target, graphPath: file };
    expect(() => appendDecisionEvents(single, [{ type: 'joined', id: 'dec-a', time: T1, agent: 'a' }], { id: 'dec-a', data: { id: 'dec-a' } })).toThrow(/is a file, not a folder/);
    expect(existsSync(decisionLogPath(single))).toBe(false);
  });

  it('keeps the decisions that the agent took in the log and in the graph, and a person replaces the answer', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { kind: v.kinds.style, concerns: ['low1'] });
    // The decision of the agent is in the log, and the graph loads it as a node.
    expect(readDecisions(target)[0]).toMatchObject({ id: p.id, status: 'answered', answer: { by: { type: 'agent', name: 'agent-1' }, choice: 'short' } });
    const before = loadInputs(graphPath, profilePath);
    const stored = (before.graph[v.names.nodes] as Record<string, unknown>[]).find((n) => n[v.names.id] === p.id)!;
    expect(stored).toMatchObject({ [v.names.kind]: v.names.decisionKind, [v.names.takenBy]: 'agent', [v.names.choice]: 'short' });
    // A person replaces the answer.
    const done = answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', choice: 'long', reason: 'Clear words.', time: T2 });
    expect(done.decision).toMatchObject({ status: 'answered', answer: { by: { type: 'person', name: 'Eve' }, choice: 'long', time: T2 } });
    expect(done.decision.history).toMatchObject([{ by: { type: 'agent' }, choice: 'short' }]);
    expect(done.nodeFile).toBe(decisionNodePath(target, p.id));
    const after = loadInputs(graphPath, profilePath);
    const nodes = (after.graph[v.names.nodes] as Record<string, unknown>[]).filter((n) => n[v.names.id] === p.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ [v.names.takenBy]: 'person', [v.names.by]: 'Eve', [v.names.choice]: 'long', [v.names.reason]: 'Clear words.', [v.names.at]: T2, [v.names.marker]: v.markers.person });
    // The log keeps both answers.
    expect(readDecisionEvents(target).filter((e) => e.type === 'answered').map((e) => (e as Extract<DecisionEvent, { type: 'answered' }>).by.type)).toEqual(['agent', 'person']);
    // A person can also answer with another text, and a later answer replaces it.
    const other = answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', other: 'Use icons.', time: T3 });
    expect(other.decision.history).toHaveLength(2);
    expect(parse(readFileSync(other.nodeFile, 'utf8'))[v.names.choice]).toBe('Use icons.');
  });

  it('answers an open decision of a person and writes the node file', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { concerns: ['top1'] });
    expect(readdirSync(graphPath).sort()).not.toContain(v.names.folder.split('/')[0]);
    const done = answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', choice: 'short', time: T2 });
    expect(done.decision.status).toBe('answered');
    expect(done.decision.history).toEqual([]);
    expect(existsSync(done.nodeFile)).toBe(true);
    expect(foldDecisions(readDecisionEvents(target))[0].answer?.by).toEqual({ type: 'person', name: 'Eve' });
  });

  it('writes nothing when the answer of a person is not valid', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { concerns: ['top1'] });
    const log = readFileSync(decisionLogPath(target), 'utf8');
    expect(() => answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', choice: 'huge', time: T2 })).toThrow(/not an option/);
    expect(() => answerDecision({ graphPath, profilePath, id: 'dec-nothing', person: 'Eve', choice: 'short', time: T2 })).toThrow(/Unknown decision/);
    expect(() => answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', time: T2 })).toThrow(/1 of/);
    expect(readFileSync(decisionLogPath(target), 'utf8')).toBe(log);
    expect(existsSync(join(graphPath, v.names.folder))).toBe(false);
  });

  it('serves the tools through a store with a clock that the caller sets', () => {
    const { target, graphPath } = setup(v);
    const store = decisionStore(() => T2);
    expect(store.now()).toBe(T2);
    const g = { id: 'graph', location: { graphPath, profileDir: target.profileDir }, profile: v.profile } as never;
    expect(store.read(g)).toEqual([]);
    const events: DecisionEvent[] = [{ type: 'joined', id: 'dec-a', time: T1, agent: 'a' }];
    store.append(g, events);
    expect(store.read(g)).toEqual(events);
    expect(() => store.read({ id: 'graph', profile: v.profile } as never)).toThrow(/no known place/);
  });
});
