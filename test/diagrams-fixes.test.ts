// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the keys of the findings of a bad step, of the spec options diagram and node next to field filters of the same names,
// and of the report of a bad step by the tool validate and by the deliverables report. The fixtures are in fixtures/diagrams.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildIndex, buildModel, deliverableReport, fillSpecs, gateFindings, indexGraphs, validateNode, type Graph, type ProfileInput } from '@semspec/core';
import { formatDeliverables } from '../packages/cli/src/deliverables';
import { validateProfile } from '../packages/cli/src/validate';

const root = new URL('../', import.meta.url).pathname;
const read = (name: string, file: string) => JSON.parse(readFileSync(`${root}fixtures/diagrams/${name}/${file}.json`, 'utf8'));

function load(name: 'orders' | 'reviews', edit?: (profile: any, graph: any) => void) {
  const profile = read(name, 'profile');
  const graph = read(name, 'graph');
  edit?.(profile, graph);
  return { profile: profile as ProfileInput, graph: graph as Graph };
}
const graphsOf = (profile: ProfileInput, graph: Graph) => indexGraphs([{ id: 'g', label: 'G', model: buildModel(graph, profile) }]);

describe('req-event-model: check', () => {
  it('gives 2 event models of the same owner node 2 different keys for the same step problem', () => {
    const { profile, graph } = load('orders', (p) => {
      p.diagrams.push({ ...p.diagrams[1], id: 'second', label: 'Second' });
    });
    const found = gateFindings(graphsOf(profile, graph));
    // The 2 diagrams give the same message for the missing node of step 2.
    const missing = found.filter((f) => f.message.includes('"act-missing"'));
    expect(missing).toHaveLength(2);
    expect(missing[0].message).toBe(missing[1].message);
    const details = found.map((f) => JSON.stringify(f.detail));
    expect(found.every((f) => f.detail.some((p) => p !== ''))).toBe(true);
    expect(new Set(details).size).toBe(found.length);
  });

  it('builds the detail of a bad step from the diagram, the step, the kind of problem and the node that the step names', () => {
    const { profile, graph } = load('orders');
    const found = gateFindings(graphsOf(profile, graph));
    expect(found.map((f) => f.detail)).toEqual([['checkout-events', '2', 'missing-node', 'act-missing'], ['checkout-events', '3', 'no-lane', 'sig-pay-ok'], ['checkout-events', '4', 'no-node', '']]);
  });

  it('reports a bad step of a proposed flow node as an error when gates.fail lists bad-step and as a warning if not', () => {
    const flow = { key: 'flow-new', type: 'flow', label: 'New flow', steps: [{ ref: 'scr-cart' }, { ref: 'act-nowhere' }, { ref: 'sig-pay-ok' }] };
    const listed = load('orders');
    const answer = validateNode(listed.graph, buildModel(listed.graph, listed.profile).profile, flow);
    expect(answer.errors).toEqual([
      'Step 2 of "flow-new" names the node "act-nowhere", which is not in the graph.',
      'Step 3 of "flow-new" names the node "sig-pay-ok" of the kind "signal", which has no lane in the diagram "checkout-events".',
    ]);
    expect(answer.valid).toBe(false);
    const unlisted = load('orders', (p) => (p.gates = { fail: ['unplaced'] }));
    const soft = validateNode(unlisted.graph, buildModel(unlisted.graph, unlisted.profile).profile, flow);
    expect(soft.errors).toEqual([]);
    expect(soft.valid).toBe(true);
    expect(soft.warnings).toEqual(answer.errors);
    // A flow node with only good steps adds nothing, and the bad steps that the graph already has are not reported again.
    const good = validateNode(listed.graph, buildModel(listed.graph, listed.profile).profile, { key: 'flow-ok', type: 'flow', label: 'Good', steps: [{ ref: 'scr-cart' }, { ref: 'act-place' }] });
    expect(good).toEqual({ valid: true, errors: [], warnings: [] });
  });

  it('lists the bad steps in the deliverables report and in its lines, with no gate', () => {
    const { profile, graph } = load('orders', (p) => delete p.gates);
    const graphs = graphsOf(profile, graph);
    const report = deliverableReport(graphs);
    expect(report.steps?.map((s) => [s.graph, s.node, s.diagram, s.step, s.problem, s.target])).toEqual([
      ['g', 'flow-broken', 'checkout-events', 2, 'missing-node', 'act-missing'],
      ['g', 'flow-broken', 'checkout-events', 3, 'no-lane', 'sig-pay-ok'],
      ['g', 'flow-broken', 'checkout-events', 4, 'no-node', ''],
    ]);
    // The scope and the kinds limit the report.
    expect(deliverableReport(graphs, { scope: 'flow-checkout' }).steps).toBeUndefined();
    expect(deliverableReport(graphs, { kinds: ['phase'] }).steps).toBeUndefined();
    expect(deliverableReport(graphs, { scope: 'flow-broken' }).steps).toHaveLength(3);
    const text = formatDeliverables(report, false);
    expect(text).toContain('flow-broken: Step 2 of "flow-broken" names the node "act-missing", which is not in the graph.');
    expect(text).toContain('3 step(s) of event models that cannot be drawn.');
    const reviews = load('reviews');
    expect(deliverableReport(graphsOf(reviews.profile, reviews.graph)).steps).toBeUndefined();
  });
});

describe('req-mermaid-views: spec', () => {
  // A profile with field filters that are named diagram and node, a preset with such a filter, and nodes that hold values for them.
  function filtered() {
    return load('orders', (p, g) => {
      p.fieldFilters = [{ field: 'diagram', label: 'Diagram' }, { field: 'node', label: 'Node' }];
      p.spec = { presets: { byNode: { shape: 'list', kinds: 'phase', node: 'x' }, byDiagram: { shape: 'list', kinds: 'phase', diagram: 'a' } } };
      const by = (k: string) => g.items.find((n: any) => n.key === k);
      by('ph-new').diagram = 'a';
      by('ph-paid').diagram = 'b';
      by('ph-new').node = 'x';
      by('ph-shipped').node = 'y';
    });
  }
  const fill = (options: string) => {
    const { profile, graph } = filtered();
    const text = `# Doc\n\n<!-- semspec:section ${options} -->\n<!-- semspec:end -->\n`;
    const r = fillSpecs(graphsOf(profile, graph), [{ path: '/work/doc.md', text }]);
    return { errors: r.findings.filter((f) => f.code === 'error').map((f) => f.message), text: r.files[0].text };
  };

  it('uses diagram and node as field filters in a normal section and in a preset, and as diagram options only with shape=diagram', () => {
    expect(validateProfile(filtered().profile)).toEqual([]);
    const byDiagram = fill('shape=list kinds=phase diagram=a');
    expect(byDiagram.errors).toEqual([]);
    expect(byDiagram.text).toContain('New');
    expect(byDiagram.text).not.toContain('Paid');
    const byNode = fill('shape=list kinds=phase node=x');
    expect(byNode.errors).toEqual([]);
    expect(byNode.text).toContain('New');
    expect(byNode.text).not.toContain('Shipped');
    // The preset names the same filters, and the marker uses the preset.
    const viaNode = fill('use=byNode');
    expect(viaNode.errors).toEqual([]);
    expect(viaNode.text).toBe(byNode.text.replace('shape=list kinds=phase node=x', 'use=byNode'));
    const viaDiagram = fill('use=byDiagram');
    expect(viaDiagram.errors).toEqual([]);
    expect(viaDiagram.text).toBe(byDiagram.text.replace('shape=list kinds=phase diagram=a', 'use=byDiagram'));
    // The same names with shape=diagram are the diagram options.
    const diagram = fill('shape=diagram diagram=order-states node=proc-order');
    expect(diagram.errors).toEqual([]);
    expect(diagram.text).toContain('```mermaid\nstateDiagram-v2\n');
  });

  it('refuses a preset with shape=diagram and a diagram section with a filter', () => {
    const { profile, graph } = load('orders', (p) => (p.spec = { presets: { d: { shape: 'diagram' } } }));
    const text = '<!-- semspec:section use=d -->\n<!-- semspec:end -->\n';
    const r = fillSpecs(graphsOf(profile, graph), [{ path: '/work/doc.md', text }]);
    expect(r.findings.map((f) => f.message)).toContain('The shape diagram needs the option shape=diagram in the marker, with the options diagram and node. A preset cannot give it.');
    expect(fill('shape=diagram diagram=order-states node=proc-order kinds=phase').errors[0]).toContain('The option "kinds" has no effect in a section with shape=diagram.');
  });
});
