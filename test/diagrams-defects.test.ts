// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the defects that a review found in the Mermaid diagrams: the lookup of declared link fields, the parent of a state, the ids of
// the marks of a composite state, the entities in example data, the limit of the tool get and the check of a preset with shape=diagram.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { eventmodeling, register, render, state } from './helpers/pele';
import { buildIndex, buildModel, diagramFindings, diagramText, indexGraphs, nodeDetail, type DiagramSpec, type Graph, type Index, type ProfileInput } from '@semspec/core';
import { validateProfile } from '../packages/cli/src/validate';

register(state, eventmodeling);

const root = new URL('../', import.meta.url).pathname;
const read = (name: string, file: string) => JSON.parse(readFileSync(`${root}fixtures/diagrams/${name}/${file}.json`, 'utf8'));

function parts(name: 'orders' | 'reviews', edit?: (profile: any, graph: any) => void): { profile: ProfileInput; graph: Graph } {
  const profile = read(name, 'profile');
  const graph = read(name, 'graph');
  edit?.(profile, graph);
  return { profile, graph };
}
const indexOf = (p: { profile: ProfileInput; graph: Graph }): Index => buildIndex(buildModel(p.graph, p.profile));
const load = (name: 'orders' | 'reviews', edit?: (profile: any, graph: any) => void): Index => indexOf(parts(name, edit));
const spec = (index: Index, id: string): DiagramSpec => index.profile.diagrams!.find((d) => d.id === id)!;
const textOf = (index: Index, diagram: string, owner: string) => diagramText(index, spec(index, diagram), owner)!;
const byKey = (graph: any, key: string) => graph.items.find((n: any) => n.key === key);

describe('req-event-model: steps-field', () => {
  it('reads the steps from a link field with a dot in its name, as the model does, and reports its bad step', () => {
    const plain = load('orders');
    const dotted = load('orders', (p, g) => {
      p.links.push('story.steps');
      p.edges['story.steps'] = { labels: ['Step', 'Step of'], target: 'ref' };
      p.diagrams[1].eventmodeling.steps = 'story.steps';
      for (const n of g.items) {
        if (n.steps) {
          n['story.steps'] = n.steps;
          delete n.steps;
        }
      }
    });
    // The model reads the field by its exact name, so the diagram has the same steps as the diagram of the plain field.
    expect(textOf(dotted, 'checkout-events', 'flow-checkout').mermaid).toBe(textOf(plain, 'checkout-events', 'flow-checkout').mermaid);
    expect(textOf(dotted, 'checkout-events', 'flow-checkout').boxes).toEqual(textOf(plain, 'checkout-events', 'flow-checkout').boxes);
    expect(diagramFindings(dotted)).toEqual(diagramFindings(plain));
    expect(diagramFindings(dotted).map((f) => f.problem)).toEqual(['missing-node', 'no-lane', 'no-node']);
  });
});

describe('req-state-diagram: nested-link', () => {
  it('reads the parent state from a link field and a refs field with their target keys, and from a plain field', () => {
    const plain = textOf(load('orders'), 'order-states', 'proc-order').mermaid;
    expect(plain).toContain('state n_ph_paid {');
    const asObjects = (g: any) => {
      for (const key of ['ph-picking', 'ph-boxed']) byKey(g, key).within = [{ ref: 'ph-paid' }];
    };
    const link = load('orders', (p, g) => {
      p.links.push('within');
      p.edges.within = { labels: ['Inside', 'Contains'], target: 'ref' };
      asObjects(g);
    });
    expect(textOf(link, 'order-states', 'proc-order').mermaid).toBe(plain);
    const refs = load('orders', (p, g) => {
      p.refs = { field: 'within', target: 'ref', note: 'note' };
      p.edges.within = { labels: ['Inside', 'Contains'] };
      asObjects(g);
    });
    expect(textOf(refs, 'order-states', 'proc-order').mermaid).toBe(plain);
    // An object with no target key of the profile names no parent.
    const wrongKey = load('orders', (p, g) => {
      p.links.push('within');
      p.edges.within = { labels: ['Inside', 'Contains'], target: 'ref' };
      for (const key of ['ph-picking', 'ph-boxed']) byKey(g, key).within = [{ id: 'ph-paid' }];
    });
    expect(textOf(wrongKey, 'order-states', 'proc-order').mermaid).not.toContain('state n_ph_paid {');
  });
});

describe('req-state-diagram: mark-ids', () => {
  it('gives no state the identifier of the start mark or the end mark of its parent state', () => {
    const index = load('orders', (_p, g) => {
      g.items.push({ key: 'ph-paid-start', type: 'phase', label: 'Paid start', process: ['proc-order'], within: 'ph-paid', initial: true });
      g.items.push({ key: 'ph-paid-end', type: 'phase', label: 'Paid end', process: ['proc-order'], within: 'ph-paid', final: true });
    });
    const text = textOf(index, 'order-states', 'proc-order');
    const names = Object.keys(text.boxes);
    expect(names).toHaveLength(8);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => /_(start|end)$/.test(n))).toEqual([]);
    const svg = render(text.mermaid).svg;
    // Each state is 1 box in the drawing, and the start arrow of the child does not loop on a mark.
    for (const name of names) expect(svg).toContain(`data-id="${name}"`);
    expect(text.boxes[names.find((n) => n.startsWith('n_ph_paid_start'))!]).toBe('ph-paid-start');
  });
});

describe('req-event-model: data-entities', () => {
  it('shows a text of example data that looks like an entity as it is written', () => {
    const index = load('orders', (_p, g) => {
      byKey(g, 'flow-checkout').steps[1].example = { note: '#65;', other: 'x #x41; y', plain: 'a # b', total: 12.5 };
    });
    const text = textOf(index, 'checkout-events', 'flow-checkout');
    expect(text.mermaid).not.toMatch(/#65;|#x41;/);
    const svg = render(text.mermaid).svg;
    expect(svg).toContain('#65;');
    expect(svg).toContain('#x41;');
    expect(svg).toContain('a # b');
    expect(svg).not.toContain('&quot;A&quot;');
  });
});

describe('req-mermaid-views: tool-limit', () => {
  it('caps the diagrams and the problems of each diagram with the limit and names the omitted counts', () => {
    const p = parts('orders', (prof) => prof.diagrams.push({ ...prof.diagrams[1], id: 'second', label: 'Second' }));
    const graphs = indexGraphs([{ id: 'g', label: 'G', model: buildModel(p.graph, p.profile) }]);
    type Answer = { diagrams: { id: string; problems: string[] }[]; truncated?: Record<string, number> };
    const all = nodeDetail(graphs, 'g', 'flow-broken', 50) as Answer;
    expect(all.diagrams.map((d) => [d.id, d.problems.length])).toEqual([['checkout-events', 3], ['second', 3]]);
    expect(all.truncated).toBeUndefined();
    const one = nodeDetail(graphs, 'g', 'flow-broken', 1) as Answer;
    expect(one.diagrams.map((d) => [d.id, d.problems.length])).toEqual([['checkout-events', 1]]);
    expect(one.truncated).toMatchObject({ diagrams: 1, 'diagrams.checkout-events.problems': 2 });
    const two = nodeDetail(graphs, 'g', 'flow-broken', 2) as Answer;
    expect(two.diagrams.map((d) => [d.id, d.problems.length])).toEqual([['checkout-events', 2], ['second', 2]]);
    expect(two.truncated).toEqual({ 'diagrams.checkout-events.problems': 1, 'diagrams.second.problems': 1 });
  });
});

describe('req-mermaid-views: preset-diagram', () => {
  it('refuses a preset with shape=diagram in the profile check', () => {
    const { profile } = parts('orders', (p) => (p.spec = { presets: { d: { shape: 'diagram' } } }));
    const errors = validateProfile(profile);
    expect(errors.some((e) => e.includes('profile spec preset "d"') && e.includes('The option "shape" has the value "diagram"'))).toBe(true);
    const fine = parts('orders', (p) => (p.spec = { presets: { d: { shape: 'list' } } }));
    expect(validateProfile(fine.profile)).toEqual([]);
  });
});
