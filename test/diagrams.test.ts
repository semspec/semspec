// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the Mermaid diagrams of the graph: the text of a state diagram and of an event model, the escaping, the profile check,
// the check of the steps, and the drawing of each text with pele. The fixtures are in fixtures/diagrams. They use 2 profiles with different names.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { eventmodeling, register, render, state, parse } from './helpers/pele';
import { buildIndex, buildModel, diagramFence, diagramFindings, diagramText, gateFindings, indexGraphs, mermaidText, nodeDiagrams, profileDiagramProblems, type DiagramSpec, type Graph, type Index, type Profile, type ProfileInput } from '@semspec/core';
import { run } from '../packages/cli/src/index';
import { validateProfile } from '../packages/cli/src/validate';

register(state, eventmodeling);

const root = new URL('../', import.meta.url).pathname;
const read = (name: string, file: string) => JSON.parse(readFileSync(`${root}fixtures/diagrams/${name}/${file}.json`, 'utf8'));

// The index of a fixture. `edit` changes the profile and the graph before the build.
function load(name: 'orders' | 'reviews', edit?: (profile: any, graph: any) => void): Index {
  const profile = read(name, 'profile');
  const graph = read(name, 'graph');
  edit?.(profile, graph);
  return buildIndex(buildModel(graph as Graph, profile as ProfileInput));
}

const spec = (index: Index, id: string): DiagramSpec => index.profile.diagrams!.find((d) => d.id === id)!;
const textOf = (index: Index, diagram: string, owner: string) => diagramText(index, spec(index, diagram), owner)!;

// The 2 cases of each diagram type: the fixture, the diagram and the owner node.
const STATE_CASES = [
  { fixture: 'orders', diagram: 'order-states', owner: 'proc-order' },
  { fixture: 'reviews', diagram: 'review-states', owner: 'wf-review' },
] as const;
const EVENT_CASES = [
  { fixture: 'orders', diagram: 'checkout-events', owner: 'flow-checkout' },
  { fixture: 'reviews', diagram: 'review-story', owner: 'sc-submit' },
] as const;

// A line of a fence must not close the fence of Markdown.
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const noFence = (text: string) => text.split('\n').every((l) => !FENCE.test(l));

// The names of the tags of an SVG text, and the tags that a diagram of pele can hold.
const tags = (svg: string) => new Set([...svg.matchAll(/<([a-zA-Z][\w:-]*)/g)].map((m) => m[1]));
const DRAWN = new Set(['svg', 'g', 'rect', 'path', 'text', 'tspan', 'circle']);
// A tag of the SVG that holds an attribute which starts an action, such as onerror. The text between the tags is escaped, so it holds no tag.
const withAction = (svg: string) => [...svg.matchAll(/<[^>]*>/g)].map((m) => m[0]).filter((t) => /\son[a-z]+\s*=/i.test(t) || /javascript:/i.test(t));

describe('req-mermaid-views: declare', () => {
  it('reads the diagrams of 2 profiles with different names for the kinds, the fields and the edges', () => {
    const orders = load('orders').profile.diagrams!;
    const reviews = load('reviews').profile.diagrams!;
    expect(orders.map((d) => [d.id, d.type, d.owner])).toEqual([['order-states', 'state', 'process'], ['checkout-events', 'eventmodeling', 'flow']]);
    expect(reviews.map((d) => [d.id, d.type, d.owner])).toEqual([['review-states', 'state', 'workflow'], ['review-story', 'eventmodeling', 'scenario']]);
    expect(orders[0].label).toBe('Order states');
    expect(validateProfile(read('orders', 'profile'))).toEqual([]);
    expect(validateProfile(read('reviews', 'profile'))).toEqual([]);
  });

  it('writes the diagrams of a node for its kind only', () => {
    const index = load('orders');
    expect(nodeDiagrams(index, 'proc-order').map((d) => d.id)).toEqual(['order-states']);
    expect(nodeDiagrams(index, 'flow-checkout').map((d) => d.id)).toEqual(['checkout-events']);
    expect(nodeDiagrams(index, 'ph-new')).toEqual([]);
    expect(nodeDiagrams(index, 'nothing')).toEqual([]);
    expect(diagramText(index, spec(index, 'order-states'), 'flow-checkout')).toBeUndefined();
  });
});

describe('req-mermaid-views: generated', () => {
  it('writes the Mermaid text from the graph, so a change of the graph changes the text', () => {
    const before = textOf(load('orders'), 'order-states', 'proc-order').mermaid;
    const after = textOf(
      load('orders', (_p, g) => {
        g.items.find((n: any) => n.key === 'ph-boxed').label = 'Closed';
        g.items.push({ key: 'ph-lost', type: 'phase', label: 'Lost', process: ['proc-order'], final: true });
      }),
      'order-states',
      'proc-order',
    ).mermaid;
    expect(before).toContain('state "Boxed"');
    expect(after).toContain('state "Closed"');
    expect(after).not.toContain('state "Boxed"');
    expect(after).toContain('state "Lost" as n_ph_lost');
    expect(after).toContain('n_ph_lost --> [*]');
  });

  it('writes the same text on each call', () => {
    for (const c of [...STATE_CASES, ...EVENT_CASES]) {
      const index = load(c.fixture);
      expect(textOf(index, c.diagram, c.owner)).toEqual(textOf(load(c.fixture), c.diagram, c.owner));
    }
  });
});

describe('req-mermaid-views: profile-check', () => {
  const problems = (edit: (p: any) => void, fixture: 'orders' | 'reviews' = 'orders') => {
    const profile = read(fixture, 'profile');
    edit(profile);
    return validateProfile(profile).join('\n');
  };

  it('refuses an unknown diagram type', () => {
    expect(problems((p) => (p.diagrams[0].type = 'sequence'))).toContain('/diagrams/0/type');
    const typed = { ...load('orders').profile, diagrams: [{ ...spec(load('orders'), 'order-states'), type: 'sequence' }] } as unknown as Profile;
    expect(profileDiagramProblems(typed).join('\n')).toContain('unknown type "sequence"');
  });

  it('refuses a map that names a kind that the profile does not have', () => {
    expect(problems((p) => (p.diagrams[0].state.kind = 'nothing'))).toContain('unknown state kind "nothing"');
    expect(problems((p) => (p.diagrams[0].owner = 'nothing'))).toContain('unknown owner kind "nothing"');
    expect(problems((p) => (p.diagrams[1].eventmodeling.lanes.nothing = 'ui'))).toContain('lane of the unknown kind "nothing"');
  });

  it('refuses a map that names an edge or an edge property that the profile does not have', () => {
    expect(problems((p) => (p.diagrams[0].state.edge = 'nothing'))).toContain('the edge "nothing", which has no entry in edges');
    expect(problems((p) => (p.diagrams[0].state.label = 'nothing'))).toContain('the label property "nothing", which the edge "moves-to" does not declare');
    expect(problems((p) => (p.diagrams[0].state.label = 'trigger'), 'reviews')).toBe('');
    expect(problems((p) => (p.diagrams[0].state.label = 'nothing'), 'reviews')).toContain('does not declare');
  });

  it('refuses a lane that the parser does not know, a missing map and a key of the wrong type', () => {
    expect(problems((p) => (p.diagrams[1].eventmodeling.lanes.screen = 'actor'))).toContain('/diagrams/1/eventmodeling/lanes/screen');
    expect(problems((p) => delete p.diagrams[0].state)).toContain('diagrams/0');
    expect(problems((p) => (p.diagrams[0].eventmodeling = p.diagrams[1].eventmodeling))).toContain('diagrams/0');
    expect(problems((p) => (p.diagrams[1].id = 'order-states'))).toContain('repeats the id "order-states"');
  });

  it('refuses a node key that differs from the target key of the link field of the steps', () => {
    expect(problems((p) => (p.diagrams[1].eventmodeling.node = 'id'), 'reviews')).toContain('holds the node id in the key "item"');
    expect(problems((p) => (p.diagrams[1].eventmodeling.node = 'ref'), 'reviews')).toContain('"item"');
  });
});

describe('req-state-diagram: map', () => {
  it('reads the kind of the states, the edge of the transitions, the label property and the marks from the profile', () => {
    const orders = textOf(load('orders'), 'order-states', 'proc-order');
    expect(Object.values(orders.boxes).sort()).toEqual(['ph-boxed', 'ph-cancelled', 'ph-new', 'ph-paid', 'ph-picking', 'ph-shipped']);
    const reviews = textOf(load('reviews'), 'review-states', 'wf-review');
    expect(Object.values(reviews.boxes).sort()).toEqual(['st-done', 'st-draft', 'st-review']);
    // The text of the other fixture shares no word of the kinds, the fields or the edges.
    for (const word of ['phase', 'moves-to', 'initial', 'within']) expect(reviews.mermaid).not.toContain(word);
    for (const word of ['stage', 'trigger', 'entry', 'next']) expect(orders.mermaid).not.toContain(word);
  });

  it('draws only the states below the owner', () => {
    const index = load('orders', (_p, g) => {
      g.items.push({ key: 'proc-other', type: 'process', label: 'Other' }, { key: 'ph-other', type: 'phase', label: 'Alien', process: ['proc-other'], initial: true, 'moves-to': [{ to: 'ph-new', on: 'x' }] });
    });
    const text = textOf(index, 'order-states', 'proc-order');
    expect(text.mermaid).not.toContain('Alien');
    expect(Object.values(text.boxes)).not.toContain('ph-other');
    expect(textOf(index, 'order-states', 'proc-other').mermaid).toContain('state "Alien"');
    // A transition from a state that is not below the owner is not drawn.
    expect(textOf(index, 'order-states', 'proc-other').mermaid).not.toContain('n_ph_new');
  });
});

describe('req-state-diagram: marks', () => {
  it('writes the exact text of a state diagram with a start arrow, an end mark and a label on each transition', () => {
    expect(textOf(load('reviews'), 'review-states', 'wf-review').mermaid).toBe(
      [
        'stateDiagram-v2',
        '  state "Draft" as n_st_draft',
        '  state "In review" as n_st_review',
        '  state "Accepted" as n_st_done',
        '  [*] --> n_st_draft',
        '  n_st_draft --> n_st_review : Paper submitted',
        '  n_st_review --> n_st_draft : changes requested',
        '  n_st_review --> n_st_done : accepted',
        '  n_st_done --> [*]',
      ].join('\n'),
    );
  });

  it('marks the start state and the end state with the fields that the profile names, with each of the 2 values that mean yes', () => {
    const text = textOf(load('orders'), 'order-states', 'proc-order').mermaid;
    expect(text).toContain('[*] --> n_ph_new');
    expect(text).toContain('n_ph_shipped --> [*]');
    expect(text).toContain('n_ph_cancelled --> [*]');
    expect(text.match(/\[\*\] -->/g)).toHaveLength(2);
    const reviews = textOf(load('reviews'), 'review-states', 'wf-review').mermaid;
    expect(reviews).toContain('[*] --> n_st_draft');
    expect(reviews).toContain('n_st_done --> [*]');
    // A state with a value that does not mean yes has no mark.
    const off = textOf(load('reviews', (_p, g) => (g.nodes.find((n: any) => n.id === 'st-draft').entry = 'no')), 'review-states', 'wf-review').mermaid;
    expect(off).not.toContain('[*] -->');
  });

  it('leaves out a transition to a node that is not a state of the diagram', () => {
    const text = textOf(load('reviews', (_p, g) => g.nodes.find((n: any) => n.id === 'st-draft').next.push({ stage: 'mk-form', trigger: 'x' })), 'review-states', 'wf-review');
    expect(text.mermaid).not.toContain('x');
    expect(text.mermaid.match(/-->/g)).toHaveLength(5);
  });

  it('draws each text of a state diagram with pele with no error, with a box for each state', () => {
    for (const c of STATE_CASES) {
      const index = load(c.fixture);
      const text = textOf(index, c.diagram, c.owner);
      const r = render(text.mermaid);
      expect(r.type).toBe('state');
      const drawn = [...r.svg.matchAll(/<g class="pele-(?:node pele-state|cluster pele-state-composite)" data-id="([^"]+)"/g)].map((m) => m[1]).sort();
      expect(drawn).toEqual(Object.keys(text.boxes).sort());
    }
  });
});

describe('req-state-diagram: label-node', () => {
  it('writes the title of the node that a label names, and keeps the text of a label that names no node', () => {
    const orders = textOf(load('orders'), 'order-states', 'proc-order');
    expect(orders.mermaid).toContain('n_ph_new --> n_ph_paid : Payment confirmed');
    expect(orders.mermaid).toContain('n_ph_new --> n_ph_cancelled : customer cancels');
    expect(Object.values(orders.labels).sort()).toEqual(['sig-pay-ok', 'sig-shipped']);
    const reviews = textOf(load('reviews'), 'review-states', 'wf-review');
    expect(reviews.labels).toEqual({ edge1: 'ev-submitted' });
  });

  it('finds the label of the node in the SVG of pele by its data-id', () => {
    for (const c of STATE_CASES) {
      const text = textOf(load(c.fixture), c.diagram, c.owner);
      const svg = render(text.mermaid).svg;
      const index = load(c.fixture);
      for (const [edge, node] of Object.entries(text.labels)) {
        const label = svg.match(new RegExp(`<g class="pele-edge-label" data-id="${edge}">[\\s\\S]*?<text[^>]*>([^<]*)</text>`));
        expect(label?.[1], `${c.fixture} ${edge}`).toBe(index.byId.get(node)!.title);
      }
    }
  });

  it('numbers the labels in the order of the statements, with a nested block and a self loop', () => {
    const index = load('orders', (_p, g) => {
      g.items.find((n: any) => n.key === 'ph-boxed')['moves-to'] = [{ to: 'ph-boxed', on: 'sig-shipped' }];
    });
    const text = textOf(index, 'order-states', 'proc-order');
    const svg = render(text.mermaid).svg;
    expect(Object.keys(text.labels).length).toBe(3);
    for (const [edge, node] of Object.entries(text.labels)) {
      const label = svg.match(new RegExp(`<g class="pele-edge-label" data-id="${edge}">[\\s\\S]*?<text[^>]*>([^<]*)</text>`));
      expect(label?.[1]).toBe(index.byId.get(node)!.title);
    }
  });
});

describe('req-state-diagram: nested', () => {
  it('draws a state with a parent state inside the parent state, and the other states at the top', () => {
    const text = textOf(load('orders'), 'order-states', 'proc-order').mermaid;
    const lines = text.split('\n');
    const open = lines.indexOf('  state n_ph_paid {');
    const close = lines.indexOf('  }');
    expect(open).toBeGreaterThan(0);
    expect(lines.slice(open + 1, close)).toEqual([
      '    state "Picking" as n_ph_picking',
      '    state "Boxed" as n_ph_boxed',
      '    [*] --> n_ph_picking',
      '    n_ph_picking --> n_ph_picking : item missing',
      '    n_ph_picking --> n_ph_boxed : box closed',
    ]);
    // A transition between states of 2 different parents sits at the top.
    expect(lines.slice(close + 1)).toContain('  n_ph_paid --> n_ph_shipped : Parcel handed over');
    const r = render(text);
    expect(r.svg).toContain('pele-state-composite" data-id="n_ph_paid"');
  });

  it('draws a flat diagram when the profile names no parent field', () => {
    const text = textOf(load('orders', (p) => delete p.diagrams[0].state.parent), 'order-states', 'proc-order').mermaid;
    expect(text).not.toContain('{');
    expect(text).toContain('state "Picking" as n_ph_picking');
    expect(textOf(load('reviews'), 'review-states', 'wf-review').mermaid).not.toContain('{');
  });

  it('draws a state at the top when its parent is no state of the diagram, is itself or closes a cycle', () => {
    const index = load('orders', (_p, g) => {
      const by = (k: string) => g.items.find((n: any) => n.key === k);
      by('ph-boxed').within = 'ph-boxed';
      by('ph-new').within = 'sig-pay-ok';
      by('ph-paid').within = 'ph-picking';
    });
    const text = textOf(index, 'order-states', 'proc-order');
    expect(text.mermaid).toContain('state "New" as n_ph_new');
    expect(text.mermaid).toContain('state "Boxed" as n_ph_boxed');
    expect(() => render(text.mermaid)).not.toThrow();
    // Nested states: Picking inside Paid inside nothing, or Paid inside Picking inside Paid. The cycle breaks at 1 state.
    expect(Object.keys(text.boxes)).toHaveLength(6);
  });
});

describe('req-event-model: map', () => {
  it('reads the steps, the key of the node, the key of the data and the lanes from the profile', () => {
    const orders = textOf(load('orders'), 'checkout-events', 'flow-checkout').mermaid;
    const reviews = textOf(load('reviews'), 'review-story', 'sc-submit').mermaid;
    for (const word of ['screen', 'ref', 'example', 'steps']) expect(reviews).not.toContain(word);
    for (const word of ['mockup', 'item', 'payload', 'timeline']) expect(orders).not.toContain(word);
    expect(orders.startsWith('eventmodeling\n')).toBe(true);
  });

  it('uses the lane that the profile gives, so another map gives other lanes', () => {
    const swapped = textOf(load('orders', (p) => Object.assign(p.diagrams[1].eventmodeling.lanes, { screen: 'processor', robot: 'ui' })), 'checkout-events', 'flow-checkout').mermaid;
    expect(swapped).toContain('tf 01 processor Cart_screen');
    expect(swapped).toContain('tf 05 ui Confirmation_mail');
  });
});

describe('req-event-model: timeline', () => {
  it('writes 1 timeframe for each step in the order of the list, in the lane of its kind', () => {
    expect(textOf(load('orders'), 'checkout-events', 'flow-checkout').mermaid.split('\n').filter((l) => l.startsWith('tf '))).toEqual([
      'tf 01 ui Cart_screen',
      'tf 02 command Place_order [[d_02]]',
      'tf 03 event Order_placed [[f_fact_placed]]',
      'tf 04 readmodel Open_orders',
      'tf 05 processor Confirmation_mail',
    ]);
    expect(textOf(load('reviews'), 'review-story', 'sc-submit').mermaid.split('\n').filter((l) => l.startsWith('tf ')).map((l) => l.split(' ')[2])).toEqual(['ui', 'command', 'event', 'readmodel', 'processor']);
  });

  it('follows a change of the order of the steps', () => {
    const text = textOf(load('reviews', (_p, g) => g.nodes.find((n: any) => n.id === 'sc-submit').timeline.reverse()), 'review-story', 'sc-submit');
    expect(text.mermaid.split('\n').filter((l) => l.startsWith('tf ')).map((l) => l.split(' ')[3])).toEqual(['Notify_the_editor', 'Review_queue', 'Paper_submitted', 'Submit_paper', 'Submission_form']);
    expect(text.boxes).toEqual({ '01': 'jb-notify', '02': 'rp-queue', '03': 'ev-submitted', '04': 'rq-submit', '05': 'mk-form' });
  });

  it('draws each text of an event model with pele with no error, with a box for each step in the lane of its type', () => {
    const classes = ['pele-em-ui', 'pele-em-command', 'pele-em-event', 'pele-em-readmodel', 'pele-em-processor'];
    for (const c of EVENT_CASES) {
      const text = textOf(load(c.fixture), c.diagram, c.owner);
      const r = render(text.mermaid);
      expect(r.type).toBe('eventmodeling');
      const boxes = [...r.svg.matchAll(/<g class="pele-node (pele-em-\w+)" data-id="(\d+)"/g)];
      expect(boxes.map((m) => m[2])).toEqual(Object.keys(text.boxes));
      expect(boxes.map((m) => m[1])).toEqual(classes);
    }
  });

  it('gives each node 1 name, also for ids that the syntax does not allow, that are keywords or that map to the same name', () => {
    const ids = ['end', 'data', 'a-b', 'a_b', 'a.b', '9lives', 'ui', 'json', 'a b'];
    const index = load('reviews', (_p, g) => {
      const scenario = g.nodes.find((n: any) => n.id === 'sc-submit');
      scenario.timeline = [...ids, 'a-b'].map((id) => ({ item: id }));
      for (const id of ids) g.nodes.push({ id, kind: 'job', name: id });
    });
    const text = textOf(index, 'review-story', 'sc-submit');
    const names = text.mermaid.split('\n').filter((l) => l.startsWith('tf ')).map((l) => l.split(' ')[3]);
    expect(names).toEqual(['end_', 'data_', 'a_b', 'a_b_2', 'a_b_3', '_9lives', 'ui_', 'json_', 'a_b_4', 'a_b']);
    expect(() => render(text.mermaid)).not.toThrow();
    expect(Object.values(text.boxes)).toHaveLength(10);
  });

  it('draws the first 999 steps and reports the others', () => {
    const index = load('reviews', (_p, g) => (g.nodes.find((n: any) => n.id === 'sc-submit').timeline = Array.from({ length: 1001 }, () => ({ item: 'jb-notify' }))));
    const text = textOf(index, 'review-story', 'sc-submit');
    expect(text.mermaid.split('\n').filter((l) => l.startsWith('tf '))).toHaveLength(999);
    expect(text.problems).toHaveLength(1);
    expect(text.problems[0]).toContain('first 999 steps');
    expect(() => render(text.mermaid)).not.toThrow();
  });
});

describe('req-event-model: box-titles', () => {
  it('names each box from the title of its node and gives the map from each name to the title', () => {
    const orders = textOf(load('orders'), 'checkout-events', 'flow-checkout');
    expect(orders.titles).toEqual({ Cart_screen: 'Cart screen', Place_order: 'Place order', Order_placed: 'Order placed', Open_orders: 'Open orders', Confirmation_mail: 'Confirmation mail' });
    const reviews = textOf(load('reviews'), 'review-story', 'sc-submit');
    expect(reviews.titles).toEqual({ Submission_form: 'Submission form', Submit_paper: 'Submit paper', Paper_submitted: 'Paper submitted', Review_queue: 'Review queue', Notify_the_editor: 'Notify the editor' });
    // The box keeps its link to the node: the key of the box is the number of the frame.
    expect(reviews.boxes['01']).toBe('mk-form');
    expect(textOf(load('orders'), 'order-states', 'proc-order').titles).toEqual({});
    // The names hold no space, no quote and no other character that the syntax does not read, so pele draws them.
    const svg = render(orders.mermaid).svg;
    for (const name of Object.keys(orders.titles)) expect(svg).toContain(`>${name}</tspan>`);
    const odd = textOf(load('orders', (_p, g) => (g.items.find((n: any) => n.key === 'act-place').label = '  "Place" <b>an</b>\n order & more (Ünï)  ')), 'checkout-events', 'flow-checkout');
    expect(odd.titles.Place_b_an_b_order_more_n).toBe('"Place" <b>an</b> order & more (Ünï)');
    expect(() => render(odd.mermaid)).not.toThrow();
  });

  it('falls back to the id of the node for an empty title and keeps each name unique', () => {
    const index = load('reviews', (_p, g) => {
      g.nodes.find((n: any) => n.id === 'sc-submit').timeline = [{ item: 'jb-a' }, { item: 'jb-b' }, { item: 'jb-c' }, { item: 'jb-d' }, { item: 'jb-e' }, { item: 'jb-a' }];
      g.nodes.push({ id: 'jb-a', kind: 'job', name: 'Same title' }, { id: 'jb-b', kind: 'job', name: 'Same: title' }, { id: 'jb-c', kind: 'job', name: 'Events' }, { id: 'jb-d', kind: 'job', name: '!!!' }, { id: 'jb-e', kind: 'job', name: 'Ünï' });
    });
    const text = textOf(index, 'review-story', 'sc-submit');
    const names = text.mermaid.split('\n').filter((l) => l.startsWith('tf ')).map((l) => l.split(' ')[3]);
    expect(names).toEqual(['Same_title', 'Same_title_2', 'Events_', 'jb_d', 'n', 'Same_title']);
    expect(text.titles).toEqual({ Same_title: 'Same title', Same_title_2: 'Same: title', Events_: 'Events', jb_d: '!!!', n: 'Ünï' });
    expect(() => render(text.mermaid)).not.toThrow();
  });
});

describe('req-event-model: row-labels', () => {
  it('gives the row labels of the map with the text of the diagram', () => {
    expect(textOf(load('orders'), 'checkout-events', 'flow-checkout').rowLabels).toEqual({});
    const orders = textOf(load('orders', (p) => (p.diagrams[1].eventmodeling.rowLabels = { ui: 'Screens', event: ' Facts ' })), 'checkout-events', 'flow-checkout');
    expect(orders.rowLabels).toEqual({ ui: 'Screens', event: 'Facts' });
    const reviews = textOf(load('reviews', (p) => (p.diagrams[1].eventmodeling.rowLabels = { command: 'Requests' })), 'review-story', 'sc-submit');
    expect(reviews.rowLabels).toEqual({ command: 'Requests' });
    expect(reviews.mermaid).not.toContain('Requests');
    expect(textOf(load('orders'), 'order-states', 'proc-order').rowLabels).toEqual({});
  });

  it('refuses a row label for a row that does not exist and an empty row label', () => {
    const problems = (rows: unknown, fixture: 'orders' | 'reviews' = 'orders') => {
      const profile = read(fixture, 'profile');
      profile.diagrams[1].eventmodeling.rowLabels = rows;
      return validateProfile(profile).join('\n');
    };
    expect(problems({ ui: 'Screens', command: 'Actions', event: 'Facts' })).toBe('');
    expect(problems({ readmodel: 'Views' })).toContain('/diagrams/1/eventmodeling/rowLabels');
    expect(problems({ ui: '' })).toContain('/diagrams/1/eventmodeling/rowLabels/ui');
    expect(problems({ ui: '  ' }, 'reviews')).toContain('/diagrams/1/eventmodeling/rowLabels/ui');
    expect(problems('Screens')).toContain('rowLabels');
    const base = spec(load('orders'), 'checkout-events');
    const typed = { ...load('orders').profile, diagrams: [{ ...base, eventmodeling: { ...base.eventmodeling!, rowLabels: { readmodel: 'Views', ui: ' ' } } }] } as unknown as Profile;
    const found = profileDiagramProblems(typed).join('\n');
    expect(found).toContain('the unknown row "readmodel"');
    expect(found).toContain('the row "ui" an empty label');
  });
});

describe('req-event-model: data', () => {
  it('writes a data block from the example data of a step', () => {
    expect(textOf(load('orders'), 'checkout-events', 'flow-checkout').mermaid).toContain('data d_02 `json` {\n  "orderId": "o-1",\n  "total": 12.5\n}\n');
    expect(textOf(load('reviews'), 'review-story', 'sc-submit').mermaid).toContain('data d_02 `json` {\n  "title": "On moss",\n  "pages": 12\n}');
  });

  it('writes a data block with the name and the type of each field of a node with a list of fields', () => {
    expect(textOf(load('orders'), 'checkout-events', 'flow-checkout').mermaid).toContain('data f_fact_placed `json` {\n  "orderId": "text",\n  "total": "decimal"\n}');
    const reviews = textOf(load('reviews'), 'review-story', 'sc-submit').mermaid;
    expect(reviews).toContain('tf 02 command Submit_paper [[d_02]]');
    // The example data of the step wins over the field list of the node. Without it, the field list gives the block.
    const without = textOf(load('reviews', (_p, g) => delete g.nodes.find((n: any) => n.id === 'sc-submit').timeline[1].payload), 'review-story', 'sc-submit').mermaid;
    expect(without).toContain('tf 02 command Submit_paper [[f_rq_submit]]');
    expect(without).toContain('data f_rq_submit `json` {\n  "title": "string",\n  "pages": "integer"\n}');
  });

  it('writes 1 data block for a node that 2 steps name, and a block for each step with example data', () => {
    const text = textOf(
      load('orders', (_p, g) => {
        const steps = g.items.find((n: any) => n.key === 'flow-checkout').steps;
        steps.push({ ref: 'fact-placed' }, { ref: 'act-place', example: [1, 2] }, { ref: 'act-place', example: 'text' }, { ref: 'act-place', example: {} });
      }),
      'checkout-events',
      'flow-checkout',
    ).mermaid;
    expect(text.match(/^data f_fact_placed /gm)).toHaveLength(1);
    expect(text.match(/\[\[f_fact_placed\]\]/g)).toHaveLength(2);
    expect(text).toContain('data d_07 `json` {\n  [\n    1,\n    2\n  ]\n}');
    expect(text).toContain('data d_08 `json` {\n  "text"\n}');
    expect(text).toContain('tf 09 command Place_order\n');
  });

  it('draws the data blocks with pele', () => {
    for (const c of EVENT_CASES) {
      const svg = render(textOf(load(c.fixture), c.diagram, c.owner).mermaid).svg;
      expect(svg.match(/class="pele-em-data"/g)!.length).toBe(c.fixture === 'orders' ? 2 : 1);
    }
    expect(render(textOf(load('orders'), 'checkout-events', 'flow-checkout').mermaid).svg).toContain('&quot;orderId&quot;: &quot;o-1&quot;');
  });
});

describe('req-event-model: check', () => {
  it('reports a step that names a node that does not exist and a step whose node has a kind with no lane', () => {
    const index = load('orders');
    expect(diagramFindings(index)).toEqual([
      { node: 'flow-broken', diagram: 'checkout-events', step: 2, problem: 'missing-node', target: 'act-missing', message: 'Step 2 of "flow-broken" names the node "act-missing", which is not in the graph.' },
      { node: 'flow-broken', diagram: 'checkout-events', step: 3, problem: 'no-lane', target: 'sig-pay-ok', message: 'Step 3 of "flow-broken" names the node "sig-pay-ok" of the kind "signal", which has no lane in the diagram "checkout-events".' },
      { node: 'flow-broken', diagram: 'checkout-events', step: 4, problem: 'no-node', target: '', message: 'Step 4 of "flow-broken" names no node in the key "ref".' },
    ]);
    expect(diagramFindings(load('reviews'))).toEqual([]);
  });

  it('gives the findings a gate kind that the profile can list in gates.fail', () => {
    const graphs = (index: Index) => indexGraphs([{ id: 'g', label: 'G', model: index.model }]);
    expect(gateFindings(graphs(load('orders'))).map((f) => [f.gate, f.node])).toEqual([['bad-step', 'flow-broken'], ['bad-step', 'flow-broken'], ['bad-step', 'flow-broken']]);
    expect(gateFindings(graphs(load('orders', (p) => (p.gates = { fail: ['unplaced'] }))))).toEqual([]);
    expect(validateProfile({ ...read('orders', 'profile'), gates: { fail: ['bad-step'] } })).toEqual([]);
  });

  it('fails the check command for a bad step when the profile lists the gate', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const code = await run(['check', '--graph', `${root}fixtures/diagrams/orders/graph.json`, '--profile', `${root}fixtures/diagrams/orders/profile.json`]);
      expect(code).toBe(1);
      expect(log.mock.calls.map((c) => c.join(' ')).join('\n')).toContain('act-missing');
    } finally {
      log.mockRestore();
    }
  });
});

describe('req-mermaid-views: safe', () => {
  const HOSTILE = [
    '<script>alert(1)</script>',
    'a"b',
    'x --> y',
    '[*]',
    'end',
    '}',
    '{',
    '%% comment',
    'a;b: c',
    '```',
    '~~~',
    '<img src=x onerror=alert(1)>',
    '**bold** _it_ [link](http://x.y)',
    'line 1\nline 2\r\nline 3',
    'fa:fa-car',
    '$$x$$',
    '#35;',
    'astral \u{1F600} and \u2028 separator',
    '',
  ];

  it('writes the text of a title with only letters, digits, spaces, a few marks and entity codes', () => {
    for (const h of HOSTILE) expect(mermaidText(h)).toMatch(/^(?:[\p{L}\p{N} .,'!?]|#\d+;)*$/u);
    expect(mermaidText('a"b')).toBe('a#34;b');
    expect(mermaidText('  a \n b  ')).toBe('a b');
    expect(mermaidText('\u{1F600}')).toBe('#128512;');
  });

  it('writes a state diagram with only known statements for hostile titles, labels and ids', () => {
    const allowed = [/^stateDiagram-v2$/, /^ *state "[^"\n]*" as n_\w+$/, /^ *state n_\w+ \{$/, /^ *\}$/, /^ *\[\*\] --> n_\w+$/, /^ *n_\w+ --> (n_\w+|\[\*\])( : [^\n]*)?$/];
    for (const h of HOSTILE) {
      const index = load('orders', (_p, g) => {
        const by = (k: string) => g.items.find((n: any) => n.key === k);
        by('ph-new').label = h;
        by('ph-paid').label = `${h} paid`;
        by('ph-new')['moves-to'] = [{ to: 'ph-paid', on: h }, { to: 'ph-cancelled', on: `${h}\n[*] --> n_x` }];
        g.items.push({ key: `${h}-id`, type: 'phase', label: h, process: ['proc-order'], 'moves-to': [{ to: 'ph-new', on: h }] });
        g.items.push({ key: h || 'e', type: 'signal', label: h });
        by('ph-picking')['moves-to'] = [{ to: 'ph-boxed', on: h || 'e' }];
      });
      const text = textOf(index, 'order-states', 'proc-order');
      for (const line of text.mermaid.split('\n')) expect(allowed.some((a) => a.test(line)), `${JSON.stringify(h)}: ${line}`).toBe(true);
      expect(noFence(text.mermaid)).toBe(true);
      expect(noFence(diagramFence(text))).toBe(false);
      expect(diagramFence(text).split('\n').filter((l) => FENCE.test(l))).toEqual(['```mermaid', '```']);
      // pele draws the text, and the SVG holds no tag that a benign diagram lacks and no attribute that starts an action.
      const svg = render(text.mermaid).svg;
      for (const tag of tags(svg)) expect(DRAWN.has(tag), `${JSON.stringify(h)}: <${tag}>`).toBe(true);
      expect(withAction(svg)).toEqual([]);
      expect(Object.values(text.boxes)).toHaveLength(7);
    }
  });

  it('writes an event model with only known statements for hostile ids and data', () => {
    for (const h of HOSTILE) {
      const index = load('reviews', (_p, g) => {
        const scenario = g.nodes.find((n: any) => n.id === 'sc-submit');
        const id = h === '' ? 'e' : h;
        g.nodes.push({ id, kind: 'request', name: h, inputs: [{ label: `}\n${h}\n}`, kind: `${h}\n}\n\`\`\`` }, { label: h, kind: '}' }] });
        scenario.timeline = [{ item: id, payload: { [h]: h, '}': ['```', '}\n```\n%%', '<script>'], nested: { '}': '```' } } }, { item: id }, { item: 'ev-submitted', payload: h }];
      });
      const text = textOf(index, 'review-story', 'sc-submit');
      const lines = text.mermaid.split('\n');
      // A line is a frame, a start of a data block, a content line of a block (2 spaces), or the end of a block (1 brace in column 0).
      for (const line of lines) expect(/^(eventmodeling|tf \d\d \w+ \w+( \[\[\w+\]\])?|data \w+ `json` \{|  .*|\})$/.test(line), `${JSON.stringify(h)}: ${JSON.stringify(line)}`).toBe(true);
      expect(noFence(text.mermaid)).toBe(true);
      expect(text.mermaid.replace(/`json`/g, '')).not.toMatch(/[`%<>&]/);
      const opens = lines.filter((l) => l.startsWith('data ')).length;
      expect(lines.filter((l) => l === '}')).toHaveLength(opens);
      const svg = render(text.mermaid).svg;
      for (const tag of tags(svg)) expect(DRAWN.has(tag), `${JSON.stringify(h)}: <${tag}>`).toBe(true);
      expect(withAction(svg)).toEqual([]);
      expect(text.problems).toEqual([]);
    }
  });

  it('keeps a backtick, a percent sign and an angle bracket of data out of the text as raw characters', () => {
    const index = load('orders', (_p, g) => (g.items.find((n: any) => n.key === 'flow-checkout').steps[1].example = { a: '`x` %% <b> & \u2028' }));
    const text = textOf(index, 'checkout-events', 'flow-checkout').mermaid;
    expect(text).toContain('"a": "\\u0060x\\u0060 \\u0025\\u0025 \\u003cb\\u003e \\u0026 \\u2028"');
    expect(text.replace(/`json`/g, '')).not.toMatch(/[`%<>&\u2028]/);
  });

  it('draws the text with an id that holds a quote or a line break', () => {
    const index = load('orders', (_p, g) => {
      g.items.push({ key: 'ph-"q"\n', type: 'phase', label: 'Quote', process: ['proc-order'] });
    });
    const text = textOf(index, 'order-states', 'proc-order');
    expect(text.mermaid).toContain('state "Quote" as n_ph__q__');
    expect(() => render(text.mermaid)).not.toThrow();
    expect(parse(text.mermaid)).toBeTruthy();
  });
});
