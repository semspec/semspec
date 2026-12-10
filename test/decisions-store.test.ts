// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the store of the decisions: the log, the node files, the paths that it refuses and the
// answer of a person. Each test runs on 2 profiles and writes only into a temporary folder.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { buildModel, decisionNode, foldDecisions, planDecisionRequest, type DecisionEvent } from '@semspec/core';
import { answerDecision, appendDecisionEvents, decisionLogPath, decisionNodePath, decisionStore, readDecisionEvents, readDecisions, withLockFile, type DecisionTarget } from '../packages/cli/src/decisions';
import { listDecisions } from '../packages/cli/src/decisions-api';
import { loadWorkspace } from '../packages/cli/src/workspace';
import { loadInputs } from '../packages/cli/src/inputs';
import { T1, T2, T3, VARIANTS, request, writeVariant, type Variant } from './helpers/decisions';

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

// The model of a graph on disk, for a store that needs the index.
const loadModel = (graphPath: string, profilePath: string) => {
  const { graph, profile } = loadInputs(graphPath, profilePath);
  return buildModel(graph, profile);
};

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
  // ---------- the lock ----------

  // A lock file that another process holds: its process is this one, which runs, and it is new.
  const holdLock = (target: DecisionTarget) => {
    const path = `${decisionLogPath(target)}.lock`;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ pid: process.pid, time: T1 }));
    return path;
  };
  const quick = { timeoutMs: 50, pollMs: 10 };

  it('waits for the lock of the log, fails with a clear message, and writes nothing while another process holds it', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { concerns: ['top1'] });
    const log = readFileSync(decisionLogPath(target), 'utf8');
    const lock = holdLock(target);
    const waiting: DecisionTarget = { ...target, lock: quick };
    expect(() => appendDecisionEvents(waiting, [{ type: 'joined', id: p.id, time: T2, agent: 'agent-2' }])).toThrow(/holds the lock .*lock.*did not finish/);
    expect(() => answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', choice: 'short', time: T2, lock: quick })).toThrow(/holds the lock/);
    const g = { id: 'graph', location: { graphPath, profileDir: target.profileDir }, graph: v.graph, model: { nodes: [], edges: [] }, profile: v.profile } as never;
    expect(() => decisionStore(() => T2, quick).locked(g, () => 1)).toThrow(/holds the lock/);
    expect(readFileSync(decisionLogPath(target), 'utf8')).toBe(log);
    expect(existsSync(decisionNodePath(target, p.id))).toBe(false);
    // The lock of another process stays. When it is gone, the write works and leaves no lock.
    expect(existsSync(lock)).toBe(true);
    rmSync(lock);
    answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', choice: 'short', time: T2, lock: quick });
    expect(existsSync(lock)).toBe(false);
    expect(readdirSync(dirname(lock)).filter((f) => f.endsWith('.lock'))).toEqual([]);
  });

  it('takes over a lock whose file is old or whose process no longer runs, and removes the lock at the end', () => {
    const { target } = setup(v);
    const run = (options: Record<string, unknown>) => {
      const lock = holdLock(target);
      const seen: boolean[] = [];
      withLockFile(lock, () => seen.push(existsSync(lock)), { ...quick, ...options });
      expect(seen).toEqual([true]);
      expect(existsSync(lock)).toBe(false);
    };
    // The file is older than the time limit.
    run({ now: () => Date.now() + 60_000 });
    // The process of the file does not run.
    run({ alive: () => false });
    // A lock of a process that runs and is new is not stale.
    const lock = holdLock(target);
    expect(() => withLockFile(lock, () => 1, { ...quick, alive: () => true })).toThrow(/holds the lock/);
    // The old file time counts too.
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(lock, old, old);
    expect(withLockFile(lock, () => 'done', quick)).toBe('done');
    // The lock goes away when the work fails, and a nested call does not wait for its own lock.
    const nested = `${lock}.nested`;
    expect(() => withLockFile(nested, () => withLockFile(nested, () => { throw new Error('boom'); }, quick), quick)).toThrow('boom');
    expect(existsSync(nested)).toBe(false);
  });

  it('refuses an answer whose choice is not an option, and reports such a line of the log', () => {
    const { target } = setup(v);
    const p = ask(v, target, { concerns: ['top1'] });
    const log = readFileSync(decisionLogPath(target), 'utf8');
    const answer = (choice: string): DecisionEvent => ({ type: 'answered', id: p.id, time: T2, by: { type: 'person', name: 'Eve' }, choice, reason: '' });
    expect(() => appendDecisionEvents(target, [answer('huge')])).toThrow(/"huge".*not an option/);
    expect(readFileSync(decisionLogPath(target), 'utf8')).toBe(log);
    // A line that a writer without the check made is reported with its number.
    writeFileSync(decisionLogPath(target), `${log}${JSON.stringify(answer('huge'))}\n`);
    expect(() => readDecisionEvents(target)).toThrow(/Line 3 of the decision log .*"huge".*not an option/);
  });

  // ---------- the node file ----------

  it('does not replace a file that is not the decision node, and writes nothing', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { concerns: ['top1'] });
    const file = decisionNodePath(target, p.id);
    mkdirSync(dirname(file), { recursive: true });
    const log = readFileSync(decisionLogPath(target), 'utf8');
    // A graph that stays valid with the foreign file: the answer reaches the check of the file.
    const low = v.nodes.find((n) => n[v.names.id] === 'low1')!;
    const node = (id: string, over: Record<string, unknown> = {}) => ({ ...low, [v.names.id]: id, ...over });
    const valid = [
      stringify(node('extra-node')),
      stringify([node('extra-1'), node('extra-2')]),
      stringify(node('extra-decision', { [v.names.kind]: v.names.decisionKind })),
    ];
    for (const text of valid) {
      writeFileSync(file, text);
      expect(() => answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', choice: 'short', time: T2 })).toThrow(/does not replace it/);
      expect(readFileSync(file, 'utf8')).toBe(text);
      expect(readFileSync(decisionLogPath(target), 'utf8')).toBe(log);
      expect(readdirSync(dirname(file)).sort()).toEqual([`${p.id}.yaml`]);
    }
    // The store checks the file itself, whatever the graph holds.
    const data = { [v.names.id]: p.id, [v.names.kind]: v.names.decisionKind };
    const events: DecisionEvent[] = [{ type: 'joined', id: p.id, time: T2, agent: 'agent-2' }];
    for (const text of [stringify(node(p.id)), 'a: [unclosed', '', stringify([data, data])]) {
      writeFileSync(file, text);
      expect(() => appendDecisionEvents(target, events, { id: p.id, data })).toThrow(/does not replace it/);
      expect(readFileSync(file, 'utf8')).toBe(text);
      expect(readFileSync(decisionLogPath(target), 'utf8')).toBe(log);
    }
    // A file that holds the decision node of this id is replaced.
    writeFileSync(file, stringify(data));
    appendDecisionEvents(target, events, { id: p.id, data: { ...data, extra: 1 } });
    expect(parse(readFileSync(file, 'utf8'))).toMatchObject({ extra: 1 });
  });

  it('keeps the old node and leaves no temporary file when the append to the log fails', () => {
    // A superuser can write to a read-only file, so the failure cannot happen.
    if (process.getuid?.() === 0) return;
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { kind: v.kinds.style, concerns: ['low1'] });
    const file = decisionNodePath(target, p.id);
    const before = readFileSync(file, 'utf8');
    const log = readFileSync(decisionLogPath(target), 'utf8');
    chmodSync(decisionLogPath(target), 0o444);
    try {
      expect(() => answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', choice: 'long', time: T2 })).toThrow();
    } finally {
      chmodSync(decisionLogPath(target), 0o644);
    }
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(readFileSync(decisionLogPath(target), 'utf8')).toBe(log);
    expect(readdirSync(dirname(file))).toEqual([`${p.id}.yaml`]);
  });

  it('writes the node again from the log when the node file is missing or holds an older answer', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { kind: v.kinds.style, concerns: ['low1'] });
    const file = decisionNodePath(target, p.id);
    const agentNode = readFileSync(file, 'utf8');
    const g = { id: 'graph', location: { graphPath, profileDir: target.profileDir }, graph: loadInputs(graphPath, profilePath).graph, profile: v.profile, model: loadModel(graphPath, profilePath) } as never;
    const store = decisionStore(() => T3, quick);
    // A stop after the append of the log and before the rename of the node: the node is missing.
    rmSync(file);
    expect(store.locked(g, () => existsSync(file))).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(agentNode);
    // The log holds an answer of a person and the node file holds the older answer of the agent.
    appendFileSync(decisionLogPath(target), `${JSON.stringify({ type: 'answered', id: p.id, time: T2, by: { type: 'person', name: 'Eve' }, choice: 'long', reason: 'Clear.' })}\n`);
    expect(parse(readFileSync(file, 'utf8'))[v.names.takenBy]).toBe('agent');
    store.locked(g, () => undefined);
    expect(parse(readFileSync(file, 'utf8'))).toMatchObject({ [v.names.takenBy]: 'person', [v.names.by]: 'Eve', [v.names.choice]: 'long', [v.names.at]: T2 });
    expect(readdirSync(dirname(file))).toEqual([`${p.id}.yaml`]);
    // The next write of a person repairs a missing node first and then goes on.
    rmSync(file);
    answerDecision({ graphPath, profilePath, id: p.id, person: 'Eve', other: 'Use icons.', time: T3 });
    expect(parse(readFileSync(file, 'utf8'))[v.names.choice]).toBe('Use icons.');
  });

  it('writes the node again from the log when serve reads the decisions', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { kind: v.kinds.style, concerns: ['low1'] });
    const file = decisionNodePath(target, p.id);
    const agentNode = readFileSync(file, 'utf8');
    rmSync(file);
    const ref = { id: 'graph', label: 'Graph', graphPath, profilePath, exclude: [] };
    const listed = listDecisions([ref], 'Dana');
    expect(listed.graphs[0].decisions?.map((d) => d.id)).toEqual([p.id]);
    expect(readFileSync(file, 'utf8')).toBe(agentNode);
    // The lock of another process does not block the read. The read tries again later.
    rmSync(file);
    const lock = holdLock(target);
    expect(listDecisions([ref], 'Dana').graphs[0].decisions).toHaveLength(1);
    expect(existsSync(file)).toBe(false);
    rmSync(lock);
    listDecisions([ref], 'Dana');
    expect(readFileSync(file, 'utf8')).toBe(agentNode);
  });

  it('keeps the error of a log line with a bad nested part to its own graph', () => {
    const bad = setup(v);
    const good = setup(v);
    ask(v, good.target, { concerns: ['top1'] });
    const line = { type: 'asked', id: 'dec-bad', time: T1, agent: 'a', question: 'Q?', options: [null, null], recommended: { option: 'x', reason: 'y' }, concerns: [], blocking: false };
    mkdirSync(dirname(decisionLogPath(bad.target)), { recursive: true });
    writeFileSync(decisionLogPath(bad.target), `${JSON.stringify(line)}\n`);
    const listed = listDecisions([{ id: 'bad', label: 'Bad', graphPath: bad.graphPath, profilePath: bad.profilePath, exclude: [] }, { id: 'good', label: 'Good', graphPath: good.graphPath, profilePath: good.profilePath, exclude: [] }], 'Dana');
    expect(listed.graphs[0].error).toMatch(/Line 1 of the decision log .*option 1/);
    expect(listed.graphs[0].decisions).toBeUndefined();
    expect(listed.graphs[1].decisions).toHaveLength(1);
  });

  // ---------- the exclude patterns ----------

  it('refuses to write a node file that an exclude pattern of the graph matches, and names the pattern', () => {
    const { target, graphPath, profilePath } = setup(v);
    const p = ask(v, target, { concerns: ['top1'] });
    const log = readFileSync(decisionLogPath(target), 'utf8');
    const first = v.names.folder.split('/')[0];
    for (const pattern of [first, `${v.names.folder}/*.yaml`, `${p.id}.yaml`]) {
      expect(() => answerDecision({ graphPath, profilePath, exclude: [pattern], id: p.id, person: 'Eve', choice: 'short', time: T2 })).toThrow(new RegExp(`exclude pattern "${pattern.replace(/[*.]/g, '\\$&')}"`));
      expect(() => appendDecisionEvents({ ...target, exclude: [pattern] }, [], { id: p.id, data: { [v.names.id]: p.id } })).toThrow(/exclude pattern/);
      expect(readFileSync(decisionLogPath(target), 'utf8')).toBe(log);
      expect(existsSync(join(graphPath, v.names.folder))).toBe(false);
    }
    // A pattern that leaves the folder alone does not refuse.
    answerDecision({ graphPath, profilePath, exclude: ['elsewhere'], id: p.id, person: 'Eve', choice: 'short', time: T2 });
    expect(existsSync(decisionNodePath(target, p.id))).toBe(true);
  });

  it('names the exclude pattern that matches the decision folder when the workspace loads', () => {
    const { dir } = setup(v);
    const file = join(dir, 'workspace.yaml');
    const first = v.names.folder.split('/')[0];
    writeFileSync(file, stringify({ title: 'Invented', graphs: [{ id: 'g', label: 'G', graph: 'graph', profile: 'profile.yaml', exclude: [first] }] }));
    expect(() => loadWorkspace(file)).toThrow(new RegExp(`Graph "g".*exclude pattern "${first}"`));
    writeFileSync(file, stringify({ title: 'Invented', graphs: [{ id: 'g', label: 'G', graph: 'graph', profile: 'profile.yaml', exclude: ['elsewhere'] }] }));
    expect(loadWorkspace(file).data.graphs).toHaveLength(1);
  });
});
