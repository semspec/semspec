// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the MCP tools decide and decisions through callTool, with an in-memory store, and 1 end-to-end test
// with the files of the cli store. Each tool test runs on 2 profiles. No test reads the clock.
import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { buildModel, type Graph, type Profile } from '@semspec/core';
import { TOOLS, callTool, type Loaded } from '@semspec/mcp';
import { checkInputs } from '../packages/cli/src/check';
import { answerDecision, decisionStore } from '../packages/cli/src/decisions';
import { loadInputs } from '../packages/cli/src/inputs';
import { mcpLoader } from '../packages/cli/src/mcp';
import { T1, T2, T3, VARIANTS, memoryStore, request, writeVariant, type Variant } from './helpers/decisions';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const graphOf = (v: Variant, id: string, profile: Profile = v.profile) => ({ id, label: v.label, graph: v.graph, profile, model: buildModel(v.graph as Graph, profile) });
const loaderOf = (...graphs: ReturnType<typeof graphOf>[]) => (): Loaded => ({ title: 'Invented', warnings: [], graphs });

describe.each(VARIANTS.map((v) => [v.label, v] as const))('the decision tools with the %s profile', (_label, v) => {
  const loader = loaderOf(graphOf(v, 'graph'));
  const decide = (store: ReturnType<typeof memoryStore>, over: Record<string, unknown> = {}) => callTool(loader, 'decide', request(over), store) as Record<string, any>;
  const read = (store: ReturnType<typeof memoryStore>, args: Record<string, unknown> = {}) => callTool(loader, 'decisions', args, store) as Record<string, any>;

  it('records an open decision and answers with the id, the status, the route and joined', () => {
    const store = memoryStore();
    const out = decide(store, { concerns: ['top1'], blocking: true, meanwhile: 'Write the tests first.' });
    expect(out).toMatchObject({ graph: 'graph', status: 'open', route: { to: 'person' }, joined: false });
    expect(out.id).toMatch(/^[a-z0-9-]+$/);
    expect(out.answer).toBeUndefined();
    expect(store.log.get('graph')!.map((e) => e.type)).toEqual(['asked', 'routed']);
    expect(store.log.get('graph')![0]).toMatchObject({ agent: 'agent-1', concerns: ['top1'], time: T1 });
    expect(store.nodes.size).toBe(0);
  });

  it('keeps the blocking flag and the text for meanwhile of an open decision', () => {
    const store = memoryStore();
    const id = decide(store, { concerns: ['top1'], blocking: true, meanwhile: 'Write the tests first.' }).id;
    expect(read(store, { id })).toMatchObject({ id, status: 'open', blocking: true, meanwhile: 'Write the tests first.', askedBy: ['agent-1'], concerns: ['top1'] });
    const other = decide(store, { concerns: ['top2'], blocking: false }).id;
    expect(read(store, { id: other })).toMatchObject({ blocking: false });
    expect(read(store, { id: other }).meanwhile).toBeUndefined();
  });

  it('answers at once and writes the node when a rule routes the decision to the agent', () => {
    const store = memoryStore();
    const out = decide(store, { kind: v.kinds.style, agent: 'agent-9' });
    expect(out).toMatchObject({ status: 'answered', route: { to: 'agent', rule: 1 }, joined: false, answer: { by: { type: 'agent', name: 'agent-9' }, choice: 'short', reason: 'Short labels fit the narrow table.' } });
    expect(store.log.get('graph')!.map((e) => e.type)).toEqual(['asked', 'routed', 'answered']);
    const node = store.nodes.get(`graph/${out.id}`)!;
    expect(node.data).toMatchObject({ [v.names.id]: out.id, [v.names.kind]: v.names.decisionKind, [v.names.takenBy]: 'agent', [v.names.by]: 'agent-9', [v.names.links]: ['low1'] });
  });

  it('joins an open decision and records no second one', () => {
    const store = memoryStore();
    const first = decide(store, { concerns: ['top1'] });
    const second = decide(store, { agent: 'agent-2', concerns: ['top1'], question: 'WHICH way do we write the labels? ' });
    expect(second).toMatchObject({ id: first.id, status: 'open', joined: true });
    expect(store.log.get('graph')!.map((e) => e.type)).toEqual(['asked', 'routed', 'joined']);
    expect(read(store, { id: first.id }).askedBy).toEqual(['agent-1', 'agent-2']);
    expect(read(store).total).toBe(1);
    // The same agent asks again: it joins and adds no event.
    expect(decide(store, { agent: 'agent-2', concerns: ['top1'] })).toMatchObject({ id: first.id, joined: true });
    expect(store.log.get('graph')).toHaveLength(3);
  });

  it('returns an answered decision and records nothing', () => {
    const store = memoryStore();
    const first = decide(store, { kind: v.kinds.style });
    const size = store.log.get('graph')!.length;
    const again = decide(store, { kind: v.kinds.style, agent: 'agent-2' });
    expect(again).toMatchObject({ id: first.id, status: 'answered', joined: false, answer: { choice: 'short' } });
    expect(store.log.get('graph')).toHaveLength(size);
  });

  it('refuses a request that is not valid and records nothing', () => {
    const store = memoryStore();
    expect(() => decide(store, { question: '' })).toThrow(/"question" must be a text that is not empty/);
    expect(() => decide(store, { question: '  ' })).toThrow(/question must not be empty/);
    expect(() => decide(store, { options: [{ id: 'a', label: 'A' }], recommended: { option: 'a', reason: 'x' } })).toThrow(/2 or more options/);
    expect(() => decide(store, { concerns: ['nowhere'] })).toThrow(/"nowhere" is not in the graph/);
    expect(() => decide(store, { recommended: { option: 'short' } })).toThrow(/"recommended" must be an object/);
    expect(() => decide(store, { blocking: undefined })).toThrow(/"blocking" is required/);
    expect(() => decide(store, { options: 'short' })).toThrow(/"options" must be a list/);
    expect(() => decide(store, { options: [{ id: 'a' }, { id: 'b' }] })).toThrow(/needs an "id" and a "label"/);
    expect(() => decide(store, { agent: undefined })).toThrow(/"agent" is required/);
    expect(store.log.size).toBe(0);
  });

  it('refuses a decision node that is not valid and records nothing', () => {
    const store = memoryStore();
    const id = decide(memoryStore(), { kind: v.kinds.style }).id as string;
    // A node of another kind already has the id of the decision.
    const taken = { ...v.graph, [v.names.nodes]: [...v.nodes, { ...v.nodes[2], [v.names.id]: id }] } as Graph;
    const clash = loaderOf({ ...graphOf(v, 'graph'), graph: taken });
    expect(() => callTool(clash, 'decide', request({ kind: v.kinds.style }), store)).toThrow(/another kind/);
    expect(store.log.size).toBe(0);
    // A time that gives a date that is not valid is refused. The time comes from the store.
    expect(() => callTool(loader, 'decide', request({ kind: v.kinds.style }), { ...memoryStore(), now: () => '2026-13-45T00:00:00.000Z' })).toThrow(/not valid/);
  });

  it('returns 1 decision by its id with the options, the route, the answer and the history', () => {
    const store = memoryStore();
    const id = decide(store, { kind: v.kinds.style }).id;
    store.append({ id: 'graph' }, [{ type: 'answered', id, time: T3, by: { type: 'person', name: 'Eve' }, choice: 'long', reason: 'Clear words.' }]);
    const found = read(store, { id });
    expect(found).toMatchObject({
      graph: 'graph',
      id,
      status: 'answered',
      question: 'Which way do we write the labels?',
      kind: v.kinds.style,
      route: { to: 'agent', rule: 1 },
      answer: { by: { type: 'person', name: 'Eve' }, choice: 'long', reason: 'Clear words.', time: T3 },
      history: [{ by: { type: 'agent', name: 'agent-1' }, choice: 'short' }],
      recommended: { option: 'short' },
    });
    expect(found.options.map((o: { id: string }) => o.id)).toEqual(['short', 'long']);
    expect(() => read(store, { id: 'dec-nothing' })).toThrow(/Unknown decision "dec-nothing"/);
  });

  it('lists the decisions of an agent with the filters status and agent, newest first, and cuts the list at the limit', () => {
    const store = memoryStore();
    const a = decide(store, { kind: v.kinds.style, question: 'First question?' }).id;
    const b = decide(store, { concerns: ['top1'], question: 'Second question?', agent: 'agent-2' }).id;
    const c = decide(store, { kind: v.kinds.style, question: 'Third question?', agent: 'agent-2' }).id;
    const all = read(store);
    expect(all.total).toBe(3);
    expect(all.decisions.map((d: { id: string }) => d.id)).toEqual([c, b, a]);
    expect(all.decisions[0]).toMatchObject({ graph: 'graph', status: 'answered', answer: { by: { type: 'agent', name: 'agent-2' } } });
    expect(all.decisions[0].options).toBeUndefined();
    expect(read(store, { status: 'answered' }).decisions.map((d: { id: string }) => d.id)).toEqual([c, a]);
    expect(read(store, { status: 'open' }).decisions.map((d: { id: string }) => d.id)).toEqual([b]);
    expect(read(store, { agent: 'agent-2', status: 'answered' }).decisions.map((d: { id: string }) => d.id)).toEqual([c]);
    expect(read(store, { agent: 'nobody' })).toEqual({ total: 0, decisions: [] });
    const cut = read(store, { limit: 2 });
    expect(cut.decisions).toHaveLength(2);
    expect(cut.truncated).toEqual({ decisions: 1 });
    expect(() => read(store, { status: 'late' })).toThrow(/"status" must be one of: open, answered/);
    expect(() => read(store, { limit: 0 })).toThrow(/"limit"/);
  });

  it('answers with an error that says how to enable the tools when the profile has no key decisions', () => {
    const { decisions, ...rest } = v.profile;
    expect(decisions).toBeTruthy();
    const off = loaderOf(graphOf(v, 'graph', rest as Profile));
    const store = memoryStore();
    expect(() => callTool(off, 'decide', request(), store)).toThrow(/has no key "decisions".*Add the key "decisions" to the profile/);
    expect(() => callTool(off, 'decisions', {}, store)).toThrow(/No graph has the key "decisions"/);
    expect(() => callTool(off, 'decisions', { graph: 'graph' }, store)).toThrow(/has no key "decisions"/);
    expect(store.log.size).toBe(0);
  });

  it('answers with an error when the server has no store', () => {
    expect(() => callTool(loader, 'decide', request())).toThrow(/no decision store/);
    expect(() => callTool(loader, 'decisions', {})).toThrow(/no decision store/);
  });
});

describe('the decision tools in a workspace', () => {
  it('lists the decisions of all graphs that have the key, or of 1 graph, and takes the graph of decide', () => {
    const [shop, library] = VARIANTS;
    const { decisions, ...plain } = library.profile;
    expect(decisions).toBeTruthy();
    const loader = loaderOf(graphOf(shop, 'shop'), graphOf(library, 'lib'), graphOf(library, 'plain', plain as Profile));
    const store = memoryStore();
    const a = callTool(loader, 'decide', request({ kind: shop.kinds.style, graph: 'shop' }), store) as { id: string };
    const b = callTool(loader, 'decide', request({ graph: 'lib', concerns: ['top1'] }), store) as { id: string };
    const list = (args: Record<string, unknown> = {}) => callTool(loader, 'decisions', args, store) as { total: number; decisions: { graph: string; id: string }[] };
    expect(list().decisions.map((d) => `${d.graph}:${d.id}`)).toEqual([`lib:${b.id}`, `shop:${a.id}`]);
    expect(list({ graph: 'lib' }).decisions.map((d) => d.id)).toEqual([b.id]);
    expect(list({ graph: 'shop', status: 'open' }).total).toBe(0);
    expect(callTool(loader, 'decisions', { id: b.id }, store)).toMatchObject({ graph: 'lib', id: b.id });
    expect(() => callTool(loader, 'decisions', { graph: 'plain' }, store)).toThrow(/has no key "decisions"/);
    expect(() => callTool(loader, 'decide', request({ graph: 'plain' }), store)).toThrow(/has no key "decisions"/);
    expect(() => callTool(loader, 'decide', request({ graph: 'nowhere' }), store)).toThrow(/Unknown graph/);
  });

  it('asks for the graph when 2 graphs hold the id of the decision', () => {
    const [, library] = VARIANTS;
    const loader = loaderOf(graphOf(library, 'first'), graphOf(library, 'second'));
    const store = memoryStore();
    const a = callTool(loader, 'decide', request({ graph: 'first', concerns: ['top1'] }), store) as { id: string };
    const b = callTool(loader, 'decide', request({ graph: 'second', concerns: ['top1'] }), store) as { id: string };
    expect(b.id).toBe(a.id);
    const read = (args: Record<string, unknown>) => callTool(loader, 'decisions', args, store);
    expect(() => read({ id: a.id })).toThrow(/"first", "second".*"graph"/);
    expect(read({ id: a.id, graph: 'second' })).toMatchObject({ graph: 'second', id: a.id });
    expect(read({ id: a.id, graph: 'first' })).toMatchObject({ graph: 'first', id: a.id });
    expect(() => read({ id: 'dec-nothing' })).toThrow(/Unknown decision/);
  });

  it('sorts the decisions of all graphs by time, newest first, before it cuts the list at the limit', () => {
    const [shop, library] = VARIANTS;
    const loader = loaderOf(graphOf(shop, 'shop'), graphOf(library, 'lib'));
    const ask = (store: ReturnType<typeof memoryStore>, graph: string, question: string) => (callTool(loader, 'decide', request({ graph, question, concerns: ['top1'] }), store) as { id: string }).id;
    const list = (store: ReturnType<typeof memoryStore>, args: Record<string, unknown> = {}) => (callTool(loader, 'decisions', args, store) as { decisions: { id: string }[] }).decisions.map((d) => d.id);
    // The times: shop at T1 and T3, lib at T2.
    const store = memoryStore([T1, T3, T2]);
    const old = ask(store, 'shop', 'First?');
    const newest = ask(store, 'shop', 'Second?');
    const middle = ask(store, 'lib', 'Third?');
    expect(list(store)).toEqual([newest, middle, old]);
    expect(list(store, { limit: 2 })).toEqual([newest, middle]);
    // The same time: the order of the graphs, and the later request of a graph first.
    const tied = memoryStore([T1]);
    const a1 = ask(tied, 'shop', 'First?');
    const a2 = ask(tied, 'shop', 'Second?');
    const b1 = ask(tied, 'lib', 'Third?');
    expect(list(tied)).toEqual([a2, a1, b1]);
    expect(list(tied, { limit: 1 })).toEqual([a2]);
  });

  it('runs the read, the plan and the write of the tool decide inside the lock of the store', () => {
    const [shop] = VARIANTS;
    const loader = loaderOf(graphOf(shop, 'graph'));
    const store = memoryStore();
    const seen: string[] = [];
    const watched = {
      ...store,
      locked: store.locked.bind(store),
      read: (g: { id: string }) => (seen.push(`read:${store.locks.inside}`), store.read(g)),
      append: (g: { id: string }, events: never[], node?: never) => (seen.push(`append:${store.locks.inside}`), store.append(g, events, node)),
    };
    callTool(loader, 'decide', request({ kind: shop.kinds.style }), watched as never);
    expect(store.locks.calls).toBe(1);
    expect(seen).toEqual(['read:true', 'append:true']);
    // A refused request takes no lock that stays.
    expect(() => callTool(loader, 'decide', request({ question: '' }), watched as never)).toThrow();
    expect(store.locks.inside).toBe(false);
  });

  it('lists the 2 tools with an input schema', () => {
    for (const name of ['decide', 'decisions']) {
      const tool = TOOLS.find((t) => t.name === name)!;
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.description).not.toMatch(/\s—\s/);
    }
    expect((TOOLS.find((t) => t.name === 'decide')!.inputSchema.required as string[]).sort()).toEqual(['agent', 'blocking', 'options', 'question', 'recommended']);
  });
});

describe.each(VARIANTS.map((v) => [v.label, v] as const))('decisions from the question to the graph with the %s profile', (_label, v) => {
  it('lets an agent ask, a rule route, a person answer, and the graph show both decision nodes', () => {
    const { dir, graphPath, profilePath } = writeVariant(v);
    made.push(dir);
    const flags = { graph: graphPath, profile: profilePath };
    const store = decisionStore(() => T1);
    const tool = (name: string, args: Record<string, unknown>) => callTool(mcpLoader(flags), name, args, store) as Record<string, any>;
    const check = () => checkInputs({ graph: graphPath, profile: profilePath, exclude: [], json: false, strict: false });
    expect(check()).toEqual([]);

    // The agent asks 2 decisions. The first goes to the agent and the second to a person.
    const own = tool('decide', request({ kind: v.kinds.style, concerns: ['low1'] }));
    const person = tool('decide', request({ question: 'Which colour do the badges have?', concerns: ['low1', 'low3'], blocking: true, meanwhile: 'Build the table.' }));
    expect(own).toMatchObject({ status: 'answered', route: { to: 'agent' } });
    expect(person).toMatchObject({ status: 'open', route: { to: 'person', name: v.people.person, rule: 2 } });
    expect(tool('decisions', { status: 'open' }).decisions.map((d: { id: string }) => d.id)).toEqual([person.id]);

    // A person answers through the function of the store. The clock of the store is not used.
    answerDecision({ graphPath, profilePath, id: person.id, person: 'Eve', choice: 'long', reason: 'The badges need words.', time: T2 });

    // The agent reads both answers through the tool.
    const list = tool('decisions', { agent: 'agent-1', status: 'answered' });
    expect(list.total).toBe(2);
    expect(list.decisions.map((d: any) => [d.id, d.answer.by.type, d.answer.choice])).toEqual([
      [person.id, 'person', 'long'],
      [own.id, 'agent', 'short'],
    ]);
    expect(tool('decisions', { id: person.id }).answer).toMatchObject({ by: { name: 'Eve' }, reason: 'The badges need words.' });

    // After a reload of the inputs, the graph has both nodes with their links.
    const { graph } = loadInputs(graphPath, profilePath);
    const nodes = graph[v.names.nodes] as Record<string, unknown>[];
    const node = (id: string) => nodes.find((n) => n[v.names.id] === id)!;
    expect(node(own.id)).toMatchObject({ [v.names.kind]: v.names.decisionKind, [v.names.links]: ['low1'], [v.names.takenBy]: 'agent' });
    expect(node(person.id)).toMatchObject({ [v.names.kind]: v.names.decisionKind, [v.names.links]: ['low1', 'low3'], [v.names.takenBy]: 'person', [v.names.by]: 'Eve', [v.names.choice]: 'long' });

    // The slice of a concerned node names the decision.
    const slice = tool('slice', { id: 'low1', format: 'json' });
    expect(slice.linked.map((l: { id: string }) => l.id).sort()).toEqual([own.id, person.id].sort());
    expect((tool('slice', { id: 'low3', format: 'json' }).linked as { id: string }[]).map((l) => l.id)).toEqual([person.id]);
    expect(tool('get', { id: person.id }).kind).toBe(v.names.decisionKind);

    // The check passes with the gates of the profile, among them no-source.
    expect(check()).toEqual([]);

    // The check does catch a decision node with no source.
    const file = join(graphPath, v.names.folder, `${own.id}.yaml`);
    const data = parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    delete data[v.names.source];
    writeFileSync(file, stringify(data));
    expect(check().map((f) => f.gate)).toEqual(['no-source']);
  });
});
