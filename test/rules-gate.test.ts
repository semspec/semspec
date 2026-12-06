// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the profile key rules with the invented fixtures of fixtures/rules: the profile check, the check command,
// the MCP tool validate and the deliverables report. The fixtures have 2 profiles with different names.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildModel, deliverableReport, indexGraphs, validateGraph, type Graph, type Profile } from '@semspec/core';
import { callTool } from '@semspec/mcp';
import { run } from '../packages/cli/src/index';
import { formatDeliverables } from '../packages/cli/src/deliverables';
import { mcpLoader } from '../packages/cli/src/mcp';
import { validateProfile } from '../packages/cli/src/validate';

const root = new URL('../', import.meta.url).pathname;
const fixture = (...p: string[]) => join(root, 'fixtures', 'rules', ...p);
const read = (...p: string[]) => JSON.parse(readFileSync(fixture(...p), 'utf8'));
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const orders = () => read('orders', 'profile.json') as Record<string, any>;
const review = () => read('review', 'profile.json') as Record<string, any>;
const ordersGraph = () => read('orders', 'graph.json') as Graph;
const reviewGraph = () => read('review', 'graph.json') as Graph;

// The rule of the fixture with the id, as a copy.
const ruleOf = (profile: Record<string, any>, id: string) => structuredClone(profile.rules.find((r: { id: string }) => r.id === id)) as Record<string, any>;
const withRules = (profile: Record<string, any>, rules: Record<string, any>[]) => ({ ...profile, rules });
const problems = (profile: unknown) => validateProfile(profile).join('\n');

describe('the profile check of the rules', () => {
  it('accepts a rule of each type in the 2 fixture profiles', () => {
    expect(validateProfile(orders())).toEqual([]);
    expect(validateProfile(review())).toEqual([]);
    expect(new Set([...orders().rules, ...review().rules].map((r: { type: string }) => r.type)).size).toBe(7);
  });

  it('accepts a rule with an id, a type, a selector, the parameters of its type and a message', () => {
    const rule = ruleOf(orders(), 'one-first');
    expect(Object.keys(rule).sort()).toEqual(['exactly', 'id', 'message', 'select', 'type', 'where']);
    expect(validateProfile(withRules(orders(), [rule]))).toEqual([]);
    expect(problems(withRules(orders(), [{ ...rule, message: '' }]))).toContain('rules/0/message');
    expect(problems(withRules(orders(), [{ type: 'count', select: { kind: 'step', owner: 'process' }, exactly: 1 }]))).toContain("must have required property 'id'");
  });

  it('refuses a rule with an unknown rule type', () => {
    const text = problems(withRules(orders(), [{ id: 'x', type: 'balance', select: { kind: 'step' } }]));
    expect(text).toContain('profile/rules/0/type must be equal to one of the allowed values');
  });

  it('refuses a selector with an unknown kind, an unknown owner kind or an unknown part', () => {
    const rule = ruleOf(orders(), 'one-first');
    expect(problems(withRules(orders(), [{ ...rule, select: { kind: 'nothing', owner: 'process' } }]))).toContain('rule 1 "one-first" select kind names the unknown kind "nothing"');
    expect(problems(withRules(orders(), [{ ...rule, select: { kind: 'step', owner: 'nothing' } }]))).toContain('select owner names the unknown kind "nothing"');
    expect(problems(withRules(orders(), [{ ...rule, select: { kind: 'step', owner: 'process', colour: 'red' } }]))).toContain('must NOT have additional properties');
    expect(problems(withRules(orders(), [{ ...rule, select: { owner: 'process' } }]))).toContain("must have required property 'kind'");
    expect(problems(withRules(orders(), [{ ...rule, select: { kind: 'step', field: { name: 'first' } } }]))).toContain("must have required property 'value'");
  });

  it('refuses a parameter that names an unknown kind, edge or property', () => {
    const reach = ruleOf(orders(), 'reach');
    expect(problems(withRules(orders(), [{ ...reach, edges: ['next', 'later'] }]))).toContain('edges names the edge "later", which has no entry in edges');
    expect(problems(withRules(orders(), [{ ...ruleOf(orders(), 'no-leave'), edges: ['later'] }]))).toContain('"later"');
    const same = ruleOf(orders(), 'same-process');
    expect(problems(withRules(orders(), [{ ...same, edge: 'later' }]))).toContain('edge names the edge "later"');
    expect(problems(withRules(orders(), [{ ...same, property: 'colour' }]))).toContain('names the property "colour", which the edge "next" does not declare');
    expect(problems(withRules(orders(), [{ ...ruleOf(orders(), 'same-body'), edge: 'later' }]))).toContain('edge names the edge "later"');
    const typed = ruleOf(orders(), 'body-shape');
    expect(problems(withRules(orders(), [{ ...typed, targetKind: 'nothing' }]))).toContain('targetKind names the unknown kind "nothing"');
    expect(problems(withRules(orders(), [{ ...ruleOf(orders(), 'next-trigger'), edge: 'later' }]))).toContain('edge names the edge "later"');
  });

  it('refuses parameters that do not fit the rule type', () => {
    const reach = ruleOf(orders(), 'reach');
    expect(problems(withRules(orders(), [{ ...reach, max: 2 }]))).toContain('must NOT have unevaluated properties');
    expect(problems(withRules(orders(), [{ id: 'x', type: 'reachable', select: reach.select, edges: ['next'] }]))).toContain("must have required property 'start'");
    expect(problems(withRules(orders(), [{ ...ruleOf(orders(), 'shape-set'), fields: [] }]))).toContain('rules/0/fields');
    expect(problems(withRules(orders(), [{ id: 'x', type: 'count', select: { kind: 'step', owner: 'process' } }]))).toContain('must match a schema in anyOf');
    const count = ruleOf(orders(), 'one-first');
    expect(problems(withRules(orders(), [{ ...count, min: 1 }]))).toContain('has exactly with min or max');
    expect(problems(withRules(orders(), [{ ...count, exactly: undefined, min: 3, max: 2 }]))).toContain('min 3, which is more than max 2');
  });

  it('refuses a rule type that needs an owner when the selector has none', () => {
    for (const id of ['one-first', 'reach', 'same-process']) {
      const rule = ruleOf(orders(), id);
      expect(problems(withRules(orders(), [{ ...rule, select: { kind: rule.select.kind } }]))).toContain('needs select.owner');
    }
    expect(validateProfile(withRules(orders(), [{ ...ruleOf(orders(), 'no-leave'), select: { kind: 'step' } }]))).toEqual([]);
  });

  it('refuses a target-kind rule that names a field and an edge, or neither', () => {
    const typed = ruleOf(orders(), 'body-shape');
    expect(problems(withRules(orders(), [{ ...typed, edge: 'next', property: 'trigger' }]))).toContain('must match exactly one schema in oneOf');
    expect(problems(withRules(orders(), [{ id: 'x', type: 'target-kind', select: { kind: 'trigger' }, targetKind: 'shape' }]))).toContain('must match exactly one schema in oneOf');
    expect(problems(withRules(orders(), [{ id: 'x', type: 'target-kind', select: { kind: 'step' }, targetKind: 'trigger', edge: 'next' }]))).toContain('must match exactly one schema in oneOf');
  });

  it('refuses an id that 2 rules use, an id that is a built-in gate kind and an id that is not safe as a name', () => {
    const rule = ruleOf(orders(), 'reach');
    expect(problems(withRules(orders(), [rule, rule]))).toContain('uses an id that another rule uses');
    expect(problems(withRules(orders(), [{ ...rule, id: 'unplaced' }]))).toContain('uses the id of the built-in gate kind "unplaced"');
    expect(problems(withRules(orders(), [{ ...rule, id: 'a b' }]))).toContain('rules/0/id must match pattern');
    expect(problems(withRules(orders(), [{ ...rule, id: '' }]))).toContain('rules/0/id');
  });

  it('accepts a rule id in gates.fail and refuses a name that is neither a gate kind nor a rule id', () => {
    expect(validateProfile({ ...orders(), gates: { fail: ['no-leave', 'unplaced', 'reach'] } })).toEqual([]);
    expect(problems({ ...orders(), gates: { fail: ['no-such-rule'] } })).toContain('gates.fail names the unknown gate kind "no-such-rule"');
    expect(problems({ ...orders(), gates: { fail: ['bad name'] } })).toContain('gates/fail/0');
    expect(problems({ ...review(), gates: { fail: ['no-leave'] } })).toContain('unknown gate kind "no-leave"');
  });
});

describe('the field warning of the graph check', () => {
  it('warns when a rule names a field that no node of the selected kind holds', () => {
    const profile = orders();
    const model = (rules: Record<string, any>[]) => validateGraph(ordersGraph(), withRules(profile, rules) as Profile).warnings;
    expect(model(profile.rules)).toEqual([]);
    const count = ruleOf(profile, 'one-first');
    expect(model([{ ...count, where: { name: 'begin', value: true } }])).toEqual(['Rule "one-first" names the field "begin", which no node of the kind "step" holds.']);
    expect(model([{ ...ruleOf(profile, 'same-body'), field: 'content' }])).toEqual(['Rule "same-body" names the field "content", which no node of the kind "request" holds.']);
    expect(model([{ ...ruleOf(profile, 'shape-set'), fields: ['one', 'two'] }])).toEqual(['Rule "shape-set" names the fields "one", "two", which no node of the kind "shape" holds.']);
    expect(model([{ ...ruleOf(profile, 'shape-set'), fields: ['members', 'two'] }])).toEqual([]);
  });

  it('gives no warning for a kind that has no node', () => {
    const graph = { nodes: ordersGraph().nodes as Record<string, unknown>[] };
    const noShape = { nodes: graph.nodes.filter((n) => n.kind !== 'shape') };
    expect(validateGraph(noShape, orders() as Profile).warnings.filter((w) => w.includes('shape-set'))).toEqual([]);
  });
});

// Runs a command with the output kept. The command prints to the console.
async function command(args: string[]): Promise<{ code: number; out: string }> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const code = await run(args);
    return { code, out: log.mock.calls.map((c) => c.join(' ')).join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

// Writes the orders graph and a profile with `gates` in a new folder.
function project(fail?: string[]): { graph: string; profile: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'));
  made.push(dir);
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(ordersGraph()));
  writeFileSync(join(dir, 'profile.json'), JSON.stringify({ ...orders(), ...(fail ? { gates: { fail } } : {}) }));
  return { graph: join(dir, 'graph.json'), profile: join(dir, 'profile.json') };
}

interface Json {
  ok: boolean;
  errors: number;
  warnings: number;
  findings: { level: string; subject: string; message: string; gate?: string }[];
}
const checkJson = async (args: string[]) => {
  const r = await command(['check', ...args, '--json']);
  return { code: r.code, json: JSON.parse(r.out) as Json };
};

describe('the check command with rules', () => {
  it('fails on the findings of a rule that gates.fail lists', async () => {
    const p = project(['no-leave']);
    const r = await checkJson(['--graph', p.graph, '--profile', p.profile]);
    expect(r.code).toBe(1);
    expect(r.json.errors).toBe(1);
    const error = r.json.findings.find((f) => f.level === 'error')!;
    expect(error).toMatchObject({ subject: 's-done', gate: 'no-leave' });
    expect(error.message).toBe('Rule "no-leave": The node "s-done" has the outgoing edge "next" to "s-ask". It needs no outgoing edge of the kinds "next". A last step has no next step.');
  });

  it('gives a warning for a rule that gates.fail does not list', async () => {
    const p = project(['no-leave']);
    const r = await checkJson(['--graph', p.graph, '--profile', p.profile]);
    const warnings = r.json.findings.filter((f) => f.level === 'warning');
    expect(warnings.map((f) => [f.subject, f.message.slice(0, f.message.indexOf(':', 7))])).toEqual([['s-lost', 'Rule "reach"'], ['sh-bad', 'Rule "shape-set"']]);
    expect(warnings.every((f) => f.gate === undefined)).toBe(true);
    const none = await checkJson(['--graph', p.graph, '--profile', project().profile]);
    expect(none.code).toBe(0);
    expect(none.json).toMatchObject({ ok: true, errors: 0, warnings: 3 });
  });

  it('fails on a warning of a rule with --strict', async () => {
    const p = project();
    expect((await checkJson(['--graph', p.graph, '--profile', p.profile, '--strict'])).code).toBe(1);
    expect((await command(['check', '--graph', p.graph, '--profile', p.profile])).code).toBe(0);
  });

  it('prints the finding of a rule as a line with the node id', async () => {
    const p = project(['reach']);
    const r = await command(['check', '--graph', p.graph, '--profile', p.profile]);
    expect(r.out).toContain('error s-lost: Rule "reach": The node "s-lost" is not reachable from a node with first true below the process "p-refund" along the edges "next". Link the step from an earlier step.');
    expect(r.out).toContain('check failed: 1 error, 2 warnings');
  });

  it('refuses a profile with a rule that breaks the profile check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rules-'));
    made.push(dir);
    writeFileSync(join(dir, 'graph.json'), JSON.stringify(ordersGraph()));
    writeFileSync(join(dir, 'profile.json'), JSON.stringify(withRules(orders(), [{ ...ruleOf(orders(), 'reach'), edges: ['later'] }])));
    const r = await checkJson(['--graph', join(dir, 'graph.json'), '--profile', join(dir, 'profile.json')]);
    expect(r.code).toBe(1);
    expect(r.json.findings[0].message).toContain('names the edge "later"');
  });

  it('reports no finding for the review fixture, which follows its rules', async () => {
    const r = await checkJson(['--graph', fixture('review', 'graph.json'), '--profile', fixture('review', 'profile.json')]);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ ok: true, errors: 0, warnings: 0 });
  });

  it('shows the findings of the review fixture when its graph breaks the rules', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rules-'));
    made.push(dir);
    const graph = reviewGraph() as { nodes: Record<string, any>[] };
    const nodes = graph.nodes.map((n) => {
      if (n.id === 'ph-final') return { ...n, moves: [{ id: 'ph-new', by: 'who-ann' }] };
      if (n.id === 'm-two') return { ...n, items: ['b'], labels: ['ph-draft'] };
      if (n.id === 'l-ref') return { ...n, text: 'both' };
      return n;
    });
    writeFileSync(join(dir, 'graph.json'), JSON.stringify({ nodes }));
    writeFileSync(join(dir, 'profile.json'), JSON.stringify({ ...review(), gates: { fail: ['no-exit', 'same-paper', 'same-items', 'text-or-ref', 'label-kind'] } }));
    const r = await checkJson(['--graph', join(dir, 'graph.json'), '--profile', join(dir, 'profile.json')]);
    expect(r.code).toBe(1);
    expect(r.json.findings.map((f) => f.gate).sort()).toEqual(['label-kind', 'no-exit', 'same-items', 'same-paper', 'text-or-ref']);
    expect(r.json.findings.find((f) => f.gate === 'same-paper')!.message).toContain('different owners of the kind "paper": "doc-a" and "doc-b"');
  });
});

describe('the MCP tool validate with rules', () => {
  const NEW_FIRST = 'id: s-extra\nkind: step\ninProcess: [p-buy]\nfirst: true\n';
  const validate = (fail: string[] | undefined, node: string) => {
    const p = project(fail);
    return callTool(mcpLoader({ graph: p.graph, profile: p.profile }), 'validate', { node }) as { valid: boolean; errors: string[]; warnings: string[] };
  };

  it('shows the finding that the new node adds as a warning for a rule that gates.fail does not list', () => {
    const r = validate(undefined, NEW_FIRST);
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(['Rule "one-first": The process "p-buy" has 2 node(s) of the kind "step" with first true below it. It needs exactly 1. Mark exactly 1 step of a process as first.']);
  });

  it('shows the finding as an error for a rule that gates.fail lists', () => {
    const r = validate(['one-first'], NEW_FIRST);
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('Rule "one-first"');
    expect(r.warnings).toEqual([]);
  });

  it('shows no finding that the graph has already, and none for a node that follows the rules', () => {
    const r = validate(['no-leave'], 'id: s-fine\nkind: step\ninProcess: [p-buy]\n');
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.startsWith('Rule'))).toEqual(['Rule "reach": The node "s-fine" is not reachable from a node with first true below the process "p-buy" along the edges "next". Link the step from an earlier step.']);
  });

  it('shows the finding of another rule type, here an edge property and an entry of a field', () => {
    const edge = validate(undefined, 'id: s-edge\nkind: step\ninProcess: [p-buy]\nnext: [{ id: s-ship, trigger: s-ship }]\n');
    expect(edge.warnings.filter((w) => w.includes('"next-trigger"'))).toEqual(['Rule "next-trigger": The property "trigger" of the edge "next" from "s-edge" to "s-ship" names the node "s-ship" of the kind "step". It needs the kind "trigger".']);
    const entry = validate(undefined, 'id: t-new\nkind: trigger\ninProcess: [p-buy]\nbody: [{ name: a, shape: nowhere }]\n');
    expect(entry.warnings.filter((w) => w.includes('"body-shape"'))).toEqual(['Rule "body-shape": The field "body" of the node "t-new" names "nowhere", which is not a node.']);
  });

  it('gives the same answer for the review fixture with other names', () => {
    const loader = mcpLoader({ graph: fixture('review', 'graph.json'), profile: fixture('review', 'profile.json') });
    const r = callTool(loader, 'validate', { node: 'id: ph-extra\nkind: phase\nofPaper: [doc-b]\nentry: "yes"\n' }) as { valid: boolean; warnings: string[] };
    expect(r.valid).toBe(true);
    expect(r.warnings).toEqual(['Rule "one-entry": The paper "doc-b" has 2 node(s) of the kind "phase" with entry yes below it. It needs exactly 1.']);
  });
});

describe('the deliverables report with rules', () => {
  const graphs = (profile: Record<string, any>, graph: Graph, id = 'g') => indexGraphs([{ id, label: id, model: buildModel(graph, profile as Profile) }]);

  it('lists the findings of the rules next to the missing deliverables', () => {
    const report = deliverableReport(graphs(orders(), ordersGraph()));
    expect(report.findings).toEqual([]);
    expect(report.rules!.map((f) => [f.graph, f.rule, f.node])).toEqual([['g', 'reach', 's-lost'], ['g', 'no-leave', 's-done'], ['g', 'shape-set', 'sh-bad']]);
    expect(report.rules![1]).toMatchObject({ edge: { kind: 'next', source: 's-done', target: 's-ask' } });
  });

  it('limits the findings to the scope and the kinds of the report', () => {
    const all = graphs(orders(), ordersGraph());
    expect(deliverableReport(all, { kinds: ['shape'] }).rules!.map((f) => f.node)).toEqual(['sh-bad']);
    expect(deliverableReport(all, { scope: 'p-buy' }).rules).toBeUndefined();
    expect(deliverableReport(all, { scope: 'p-refund' }).rules!.map((f) => f.node)).toEqual(['s-lost', 's-done']);
  });

  it('has no key rules when the profile has no finding', () => {
    expect(deliverableReport(graphs(review(), reviewGraph()))).toEqual({ nodes: 0, findings: [] });
  });

  it('prints the findings of the rules as lines of text', () => {
    const text = formatDeliverables(deliverableReport(graphs(orders(), ordersGraph())), false);
    expect(text.split('\n')).toEqual([
      'No missing deliverable in 0 node(s).',
      expect.stringContaining('s-lost: Rule "reach"'),
      expect.stringContaining('s-done: Rule "no-leave"'),
      expect.stringContaining('sh-bad: Rule "shape-set"'),
      '3 finding(s) of rules.',
    ]);
  });

  it('prints the findings with the semspec deliverables command', async () => {
    const r = await command(['deliverables', '--graph', fixture('orders', 'graph.json'), '--profile', fixture('orders', 'profile.json')]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('3 finding(s) of rules.');
    const json = await command(['deliverables', '--graph', fixture('orders', 'graph.json'), '--profile', fixture('orders', 'profile.json'), '--json', '--kind', 'step']);
    expect((JSON.parse(json.out) as { rules: { rule: string }[] }).rules.map((f) => f.rule)).toEqual(['reach', 'no-leave']);
  });
});
