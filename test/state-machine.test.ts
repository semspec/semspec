// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the state machine that an owner node holds in its own list fields: the inline map, the 2 notations, the label,
// the profile check and the check of the machine. The fixtures are fixtures/diagrams/parcels and fixtures/diagrams/documents. They use different names for every key.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { flowchart, register, render, state } from './helpers/pele';
import { GATE_KINDS, buildIndex, buildModel, deliverableReport, diagramText, gateFindings, indexGraphs, machineFindings, validateNode, type Graph, type Index, type ProfileInput } from '@semspec/core';
import { run } from '../packages/cli/src/index';
import { formatDeliverables } from '../packages/cli/src/deliverables';
import { validateProfile } from '../packages/cli/src/validate';

register(state, flowchart);

const root = new URL('../', import.meta.url).pathname;
const read = (name: string, file: string) => JSON.parse(readFileSync(`${root}fixtures/diagrams/${name}/${file}.json`, 'utf8'));
const folders: string[] = [];
afterAll(() => folders.forEach((d) => rmSync(d, { recursive: true, force: true })));

type Fixture = 'parcels' | 'documents';
function load(name: Fixture, edit?: (profile: any, graph: any) => void) {
  const profile = read(name, 'profile');
  const graph = read(name, 'graph');
  edit?.(profile, graph);
  return { profile: profile as ProfileInput, graph: graph as Graph, index: buildIndex(buildModel(graph as Graph, profile as ProfileInput)) };
}
// The index of the parcels fixture with the first diagram only, so each finding comes once.
const single = (edit: (profile: any, graph: any) => void) => load('parcels', (p, g) => {
  p.diagrams.pop();
  edit(p, g);
});
const textOf = (index: Index, diagram: string, owner: string) => diagramText(index, index.profile.diagrams!.find((d) => d.id === diagram)!, owner)!;
const mermaidOf = (name: Fixture, diagram: string, owner: string, edit?: (profile: any, graph: any) => void) => textOf(load(name, edit).index, diagram, owner).mermaid;
// The text must draw with pele and give no error.
const drawn = (mermaid: string) => render(mermaid, { idPrefix: 'x', links: false, images: false }).svg;

const parcel = (g: any) => g.items.find((n: any) => n.key === 'shp-parcel');
const paper = (g: any) => g.nodes.find((n: any) => n.id === 'pap-main');

const PARCEL_FLOW = `flowchart TB
  start((" ")):::start
  subgraph pickup["Pickup leg"]
    Packed(Packed)
    Loaded(Loaded)
  end
  subgraph drop["Delivery leg"]
    Delivered(Delivered):::closing
  end
  Lost(Lost):::closing
  start -->|"Parcel<br/>Registered"| Packed
  Packed -->|"Parcel<br/>Loaded"| Loaded
  Loaded -->|"Parcel<br/>Delivered<br/>[signed]"| Delivered
  Loaded -->|"Mislaid"| Lost
  Loaded -->|"returned"| Packed
  classDef start fill:#000,stroke:#000,color:#000
  classDef closing stroke-width:3px`;

const PARCEL_STATE = `stateDiagram-v2
  state "Pickup leg" as pickup
  state pickup {
    state "Packed" as Packed
    state "Loaded" as Loaded
  }
  state "Delivery leg" as drop
  state drop {
    state "Delivered" as Delivered
  }
  state "Lost" as Lost
  [*] --> Packed : Parcel<br/>Registered
  Packed --> Loaded : Parcel<br/>Loaded
  Loaded --> Delivered : Parcel<br/>Delivered<br/>[signed]
  Loaded --> Lost : Mislaid
  Loaded --> Packed : returned
  Delivered --> [*]
  Lost --> [*]`;

const PAPER_FLOW = `flowchart TB
  start((" ")):::start
  subgraph Writing["Writing phase"]
    Draft(Draft)
  end
  subgraph Review["Review phase"]
    n_In_review(In review)
    Accepted(Accepted):::terminal
  end
  Withdrawn(Withdrawn):::terminal
  start -->|"Paper<br/>Started"| Draft
  Draft -->|"Paper<br/>SentToReview"| n_In_review
  n_In_review -->|"Paper<br/>Revised<br/>[minor changes]"| Draft
  n_In_review -->|"Accepted"| Accepted
  Draft -->|"Paper<br/>Withdrawn"| Withdrawn
  classDef start fill:#000,stroke:#000,color:#000
  classDef terminal stroke-width:3px`;

const MEMO_FLOW = `flowchart TB
  start((" ")):::start
  Open(Open)
  Closed(Closed):::terminal
  start -->|"PaperStarted"| Open
  Open -->|"Memo<br/>Closed"| Closed
  classDef start fill:#000,stroke:#000,color:#000
  classDef terminal stroke-width:3px`;

const PAPER_STATE = `stateDiagram-v2
  state "Writing phase" as Writing
  state Writing {
    state "Draft" as Draft
  }
  state "Review phase" as Review
  state Review {
    state "In review" as n_In_review
    state "Accepted" as Accepted
  }
  state "Withdrawn" as Withdrawn
  [*] --> Draft : Paper<br/>Started
  Draft --> n_In_review : Paper<br/>SentToReview
  n_In_review --> Draft : Paper<br/>Revised<br/>[minor changes]
  n_In_review --> Accepted : Accepted
  Draft --> Withdrawn : Paper<br/>Withdrawn
  Accepted --> [*]
  Withdrawn --> [*]`;

describe('req-inline-state-machine: inline', () => {
  it('reads the states, the groups and the transitions from the list fields of the owner, with different key names in 2 fixtures', () => {
    expect(validateProfile(read('parcels', 'profile'))).toEqual([]);
    expect(validateProfile(read('documents', 'profile'))).toEqual([]);
    const a = textOf(load('parcels').index, 'parcel-machine', 'shp-parcel');
    const b = textOf(load('documents').index, 'paper-machine', 'pap-main');
    expect(a.mermaid).toContain('Delivered(Delivered):::closing');
    expect(b.mermaid).toContain('n_In_review(In review)');
    // The states are no nodes, so no box opens a node. The text of the other fixture shares no word of the keys.
    expect(a.boxes).toEqual({});
    expect(b.boxes).toEqual({});
    expect(a.empty).toBe(false);
    expect(a.mermaid).not.toContain('Paper');
    expect(b.mermaid).not.toContain('Parcel');
  });

  it('leaves a transition that names an unknown state out of the drawing and lists it in the problems', () => {
    const text = textOf(load('parcels', (_p, g) => parcel(g).moves.push({ origin: 'Nowhere', target: 'Lost', cause: 'x' })).index, 'parcel-machine', 'shp-parcel');
    expect(text.mermaid).not.toContain('Nowhere');
    expect(text.problems).toEqual(['Transition 6 of "shp-parcel" names a state that the owner does not have. The diagram leaves it out.']);
  });

  it('draws an owner with no state as an empty diagram', () => {
    const text = textOf(load('parcels', (_p, g) => (parcel(g).stops = [])).index, 'parcel-machine', 'shp-parcel');
    expect(text.empty).toBe(true);
  });

  it('refuses a map that mixes the node mode and the inline mode, and a map that misses a key', () => {
    const problems = (edit: (state: any) => void, fixture: Fixture = 'parcels') => {
      const profile = read(fixture, 'profile');
      edit(profile.diagrams[0].state);
      return validateProfile(profile).join('\n');
    };
    expect(problems((s) => (s.kind = 'happening'))).toContain('mixes the node mode (kind) and the inline mode (states, groups, transitions, labelField, splitAfter). A map uses 1 mode.');
    expect(problems((s) => (s.parent = 'x'))).toContain('mixes the node mode');
    expect(problems((s) => delete s.transitions)).toContain('needs the key "transitions"');
    expect(problems((s) => delete s.states)).toContain('needs the key "states"');
    expect(problems((s) => delete s.states.group)).toContain('has the key "groups" and needs the key "group" in "states"');
    expect(problems((s) => delete s.groups)).toContain('has the key "group" in "states" and needs the key "groups"');
    expect(problems((s) => delete s.labelField, 'documents')).toContain('has the key "splitAfter" and needs the key "labelField"');
    expect(problems((s) => delete s.transitions.to)).toContain('/diagrams/0/state/transitions');
    expect(problems((s) => (s.notation = 'sequence'))).toContain('/diagrams/0/state/notation');
    expect(problems((s) => (s.extra = 1))).toContain('/diagrams/0/state');
    // A node mode map with a missing key, and a node mode map with the flowchart notation.
    const orders = read('orders', 'profile');
    delete orders.diagrams[0].state.end;
    expect(validateProfile(orders).join('\n')).toContain('misses the keys "end" of the node mode');
    const flow = read('orders', 'profile');
    flow.diagrams[0].state.notation = 'flowchart';
    expect(validateProfile(flow).join('\n')).toContain('has the notation "flowchart", which needs the inline mode');
    const order = read('orders', 'profile');
    order.diagrams[0].state.labelField = 'x';
    expect(validateProfile(order).join('\n')).toContain('mixes the node mode');
  });
});

describe('req-inline-state-machine: creation', () => {
  it('draws a transition with no source from the start mark, in each notation', () => {
    const flow = mermaidOf('parcels', 'parcel-machine', 'shp-parcel');
    expect(flow).toContain('  start((" ")):::start\n');
    expect(flow).toContain('  start -->|"Parcel<br/>Registered"| Packed\n');
    expect(mermaidOf('parcels', 'parcel-machine-plain', 'shp-parcel')).toContain('  [*] --> Packed : Parcel<br/>Registered\n');
    expect(mermaidOf('documents', 'paper-machine', 'pap-main')).toContain('  start -->|"Paper<br/>Started"| Draft\n');
  });

  it('draws no start mark when no transition creates the owner', () => {
    const flow = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => (parcel(g).moves = parcel(g).moves.filter((m: any) => m.origin)));
    expect(flow.split('\n')[0]).toBe('flowchart TB');
    expect(flow).not.toContain('start');
    expect(flow).not.toContain('classDef start');
    expect(drawn(flow)).toContain('<svg');
  });
});

describe('req-inline-state-machine: groups', () => {
  it('draws each group as a box with its title in the order of the list, and a state with no group outside the boxes', () => {
    const flow = mermaidOf('parcels', 'parcel-machine', 'shp-parcel');
    expect(flow.indexOf('subgraph pickup["Pickup leg"]')).toBeLessThan(flow.indexOf('subgraph drop["Delivery leg"]'));
    expect(flow).toContain('  Lost(Lost):::closing\n');
    expect(flow).not.toContain('    Lost(');
    const reversed = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => parcel(g).legs.reverse());
    expect(reversed.indexOf('subgraph drop[')).toBeLessThan(reversed.indexOf('subgraph pickup['));
    // The state notation draws a group as a composite state.
    expect(mermaidOf('parcels', 'parcel-machine-plain', 'shp-parcel')).toContain('  state "Pickup leg" as pickup\n  state pickup {\n    state "Packed" as Packed');
  });

  it('draws an owner with no groups with all states outside any box', () => {
    const flow = mermaidOf('documents', 'paper-machine', 'pap-memo');
    expect(flow).toBe(MEMO_FLOW);
    expect(flow).not.toContain('subgraph');
    expect(drawn(flow)).toContain('<svg');
    const plain = mermaidOf('documents', 'paper-machine-plain', 'pap-memo');
    expect(plain).not.toContain('state Open {');
    expect(drawn(plain)).toContain('<svg');
  });

  it('draws no box for a group with no state and keeps the state with an unknown group outside the boxes', () => {
    const flow = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => {
      parcel(g).legs.push({ slug: 'idle', heading: 'Idle' });
      parcel(g).stops.find((s: any) => s.place === 'Lost').leg = 'ghost';
    });
    expect(flow).not.toContain('Idle');
    expect(flow).toContain('  Lost(Lost):::closing\n');
  });

  it('gives a name that is no safe id a safe id and keeps the text escaped', () => {
    const flow = mermaidOf('documents', 'paper-machine', 'pap-main', (_p, g) => {
      paper(g).statuses.push({ slug: 'start' }, { slug: 'a"b(c)' }, { slug: '9 lives' });
      paper(g).sections.push({ code: 'end', caption: 'Say "hi" <b>' });
      paper(g).statuses[0].section = 'end';
    });
    expect(flow).toContain('  start((" ")):::start\n');
    expect(flow).toContain('  n_start(start)\n');
    expect(flow).toContain('  n_a_b_c_(a#34;b#40;c#41;)\n');
    expect(flow).toContain('  n_9_lives(9 lives)\n');
    expect(flow).toContain('subgraph n_end["Say #34;hi#34; #60;b#62;"]');
    expect(drawn(flow)).toContain('<svg');
  });
});

describe('req-inline-state-machine: flowchart', () => {
  it('writes the Mermaid flowchart text line by line for 2 fixtures', () => {
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel')).toBe(PARCEL_FLOW);
    expect(mermaidOf('documents', 'paper-machine', 'pap-main')).toBe(PAPER_FLOW);
    expect(mermaidOf('documents', 'paper-machine', 'pap-memo')).toBe(MEMO_FLOW);
  });

  it('names the class of an end state after the key that marks it, made safe, with a prefix for a keyword, and writes no class line without an end state', () => {
    const renamed = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (p, g) => {
      p.diagrams[0].state.states.end = 'is end';
      parcel(g).stops.forEach((x: any) => (x['is end'] = x.closing, delete x.closing));
    });
    expect(renamed).toContain('Lost(Lost):::is_end\n');
    expect(renamed).toContain('  classDef is_end stroke-width:3px');
    const clash = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (p, g) => {
      p.diagrams[0].state.states.end = 'start';
      parcel(g).stops.forEach((x: any) => (x.start = x.closing, delete x.closing));
    });
    expect(clash).toContain('Lost(Lost):::c_start\n');
    expect(clash).toContain('  classDef start fill:');
    const keyword = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (p, g) => {
      p.diagrams[0].state.states.end = 'end';
      parcel(g).stops.forEach((x: any) => (x.end = x.closing, delete x.closing));
    });
    expect(keyword).toContain('Lost(Lost):::c_end\n');
    expect(keyword).toContain('  classDef c_end stroke-width:3px');
    expect(drawn(keyword)).toContain('<svg');
    const none = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => parcel(g).stops.forEach((x: any) => delete x.closing));
    expect(none).not.toContain('classDef closing');
    expect(none).toContain('classDef start');
  });

  it('writes the same text on each call', () => {
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel')).toBe(PARCEL_FLOW);
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel')).toBe(mermaidOf('parcels', 'parcel-machine', 'shp-parcel'));
  });

  it('draws each text with pele and gives each state, each group and each arrow a mark in the SVG', () => {
    for (const [fixture, diagram, owner] of [['parcels', 'parcel-machine', 'shp-parcel'], ['documents', 'paper-machine', 'pap-main'], ['documents', 'paper-machine', 'pap-memo']] as const) {
      const text = textOf(load(fixture).index, diagram, owner);
      const svg = drawn(text.mermaid);
      for (const key of Object.keys(text.labels)) expect(svg).toContain(`data-id="${key}"`);
      expect(svg).toContain('data-id="start"');
      expect(svg).toContain('pele-shape-circle start');
    }
    expect(drawn(PARCEL_FLOW)).toContain('closing');
  });

  it('names the label of an arrow by its id in the SVG, also for 2 arrows between the same 2 states', () => {
    const text = textOf(load('parcels', (_p, g) => parcel(g).moves.push({ origin: 'Packed', target: 'Loaded', cause: 'hap-mislaid' })).index, 'parcel-machine', 'shp-parcel');
    expect(text.labels).toMatchObject({ L_Packed_Loaded_0: 'hap-loaded', L_Packed_Loaded_2: 'hap-mislaid' });
    expect(drawn(text.mermaid)).toContain('data-id="L_Packed_Loaded_2"');
  });

  it('gives each label its own id in the SVG when 2 pairs of state ids join to the same name', () => {
    const text = textOf(load('parcels', (_p, g) => {
      const p = parcel(g);
      p.stops.push({ place: 'a_b' }, { place: 'c' }, { place: 'a' }, { place: 'b_c' });
      p.moves.push({ origin: 'Packed', target: 'a_b', cause: 'x1' }, { origin: 'Packed', target: 'a', cause: 'x2' });
      p.moves.push({ origin: 'a_b', target: 'c', cause: 'hap-loaded' }, { origin: 'a', target: 'b_c', cause: 'hap-mislaid' });
    }).index, 'parcel-machine', 'shp-parcel');
    expect(text.mermaid).toContain('  a_b t8@-->|"Parcel<br/>Loaded"| c\n');
    expect(text.mermaid).toContain('  a t9@-->|"Mislaid"| b_c\n');
    // An arrow whose name no other pair of ids gives keeps the name that pele gives.
    expect(text.labels).toMatchObject({ L_Packed_Loaded_0: 'hap-loaded', t8: 'hap-loaded', t9: 'hap-mislaid' });
    const svg = drawn(text.mermaid);
    for (const key of ['t8', 't9', 'L_Packed_Loaded_0']) expect(svg).toContain(`data-id="${key}"`);
  });
});

describe('req-inline-state-machine: notation', () => {
  it('writes the state notation by default, line by line for 2 fixtures', () => {
    expect(mermaidOf('parcels', 'parcel-machine-plain', 'shp-parcel')).toBe(PARCEL_STATE);
    expect(mermaidOf('documents', 'paper-machine-plain', 'pap-main')).toBe(PAPER_STATE);
  });

  it('draws the state notation with pele and names the label of an arrow by its edge', () => {
    for (const [fixture, diagram, owner] of [['parcels', 'parcel-machine-plain', 'shp-parcel'], ['documents', 'paper-machine-plain', 'pap-main'], ['documents', 'paper-machine-plain', 'pap-memo']] as const) {
      const text = textOf(load(fixture).index, diagram, owner);
      const svg = drawn(text.mermaid);
      for (const key of Object.keys(text.labels)) expect(svg).toContain(`data-id="${key}"`);
    }
    expect(textOf(load('parcels').index, 'parcel-machine-plain', 'shp-parcel').labels).toEqual({ edge0: 'hap-registered', edge1: 'hap-loaded', edge2: 'hap-delivered', edge3: 'hap-mislaid' });
  });

  it('uses the state notation when the key notation says state', () => {
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (p) => (p.diagrams[0].state.notation = 'state'))).toBe(PARCEL_STATE);
  });
});

describe('req-inline-state-machine: label', () => {
  it('breaks the line after the part that the field of the owner names when the text starts with it', () => {
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel')).toContain('start -->|"Parcel<br/>Registered"| Packed');
  });

  it('writes the whole text on 1 line when the text does not start with that part, or equals it', () => {
    const flow = mermaidOf('parcels', 'parcel-machine', 'shp-parcel');
    expect(flow).toContain('Loaded -->|"Mislaid"| Lost');
    const equal = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => (g.items.find((n: any) => n.key === 'hap-mislaid').tag = 'Parcel'));
    expect(equal).toContain('Loaded -->|"Parcel"| Lost');
    const other = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => (parcel(g).label = 'Crate'));
    expect(other).toContain('start -->|"ParcelRegistered"| Packed');
    expect(other).not.toContain('<br/>Registered');
    // Without the key splitAfter, no label breaks.
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (p) => delete p.diagrams[0].state.splitAfter)).toContain('start -->|"ParcelRegistered"| Packed');
  });

  it('writes the raw value when the label names no node, and the title of the node when the map has no labelField', () => {
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel')).toContain('Loaded -->|"returned"| Packed');
    const titled = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (p) => {
      delete p.diagrams[0].state.labelField;
      delete p.diagrams[0].state.splitAfter;
    });
    expect(titled).toContain('start -->|"Parcel registered"| Packed');
    expect(titled).toContain('Loaded -->|"returned"| Packed');
    // A node with no text in the label field gives its title.
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => delete g.items.find((n: any) => n.key === 'hap-mislaid').tag)).toContain('Loaded -->|"Parcel<br/>mislaid"| Lost');
  });

  it('writes the same label in the state notation with a line break that pele draws', () => {
    const plain = mermaidOf('documents', 'paper-machine-plain', 'pap-main');
    expect(plain).toContain('Draft --> n_In_review : Paper<br/>SentToReview');
    expect(drawn(plain)).toContain('SentToReview');
  });

  it('maps the label of an arrow to the id of the node that it names', () => {
    expect(textOf(load('documents').index, 'paper-machine', 'pap-main').labels).toEqual({
      L_start_Draft_0: 'occ-started',
      L_Draft_n_In_review_0: 'occ-sent',
      L_n_In_review_Draft_0: 'occ-revise',
      L_n_In_review_Accepted_0: 'occ-accepted',
      L_Draft_Withdrawn_0: 'occ-withdrawn',
    });
  });
});

describe('req-inline-state-machine: note', () => {
  it('adds the note in square brackets as the last line of the label, in each notation', () => {
    expect(mermaidOf('parcels', 'parcel-machine', 'shp-parcel')).toContain('"Parcel<br/>Delivered<br/>[signed]"');
    expect(mermaidOf('parcels', 'parcel-machine-plain', 'shp-parcel')).toContain(' : Parcel<br/>Delivered<br/>[signed]');
    expect(mermaidOf('documents', 'paper-machine', 'pap-main')).toContain('"Paper<br/>Revised<br/>[minor changes]"');
  });

  it('writes the note alone when the label is empty, escapes the note and leaves the label of an unmarked arrow bare', () => {
    const flow = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => {
      const t = parcel(g).moves[4];
      t.cause = '';
      t.remark = 'a "b" <c>';
    });
    expect(flow).toContain('Loaded -->|"[a #34;b#34; #60;c#62;]"| Packed');
    expect(drawn(flow)).toContain('<svg');
    const bare = mermaidOf('parcels', 'parcel-machine', 'shp-parcel', (_p, g) => (parcel(g).moves[4].cause = ''));
    expect(bare).toContain('  Loaded --> Packed\n');
  });
});

// ---------- the check ----------

// An owner whose machine breaks each rule once. The numbers of the transitions are in the list order.
const broken = {
  key: 'shp-broken',
  type: 'shipment',
  label: 'Broken',
  legs: [{ slug: 'a', heading: 'A' }, { slug: 'a', heading: 'Again' }, { slug: 'Packed', heading: 'Same as a state' }, { slug: 'idle', heading: 'Idle' }],
  stops: [{ place: 'Packed', leg: 'a' }, { place: 'Sent', leg: 'ghost' }, { place: 'Done', leg: 'a', closing: true }, { place: 'Done' }, { place: 'Island' }],
  moves: [
    { target: 'Packed', cause: 'e1' },
    { target: 'Packed', cause: 'e1' },
    { origin: 'Packed', target: 'Sent', cause: 'e2' },
    { origin: 'Packed', target: 'Sent', cause: 'e2' },
    { origin: 'Sent', target: 'Done', cause: 'e3' },
    { origin: 'Done', target: 'Sent', cause: 'e4' },
    { origin: 'Sent', target: 'Sent', cause: 'e5' },
    { origin: 'Nowhere', target: 'Sent', cause: 'e6' },
    { origin: 'Sent', target: 'Gone', cause: 'e7' },
  ],
};

const BROKEN_DETAILS = [
  ['parcel-machine', 'duplicate-state', 'Done', '4'],
  ['parcel-machine', 'duplicate-group', 'a', '2'],
  ['parcel-machine', 'group-state-name', 'Packed', ''],
  ['parcel-machine', 'unknown-group', 'Sent', 'ghost'],
  ['parcel-machine', 'empty-group', 'Packed', ''],
  ['parcel-machine', 'empty-group', 'idle', ''],
  ['parcel-machine', 'duplicate-transition', '2', 'e1'],
  ['parcel-machine', 'duplicate-transition', '4', 'e2'],
  ['parcel-machine', 'from-end', '6', 'Done'],
  ['parcel-machine', 'same-state', '7', 'Sent'],
  ['parcel-machine', 'unknown-source', '8', 'Nowhere'],
  ['parcel-machine', 'unknown-target', '9', 'Gone'],
  ['parcel-machine', 'unreachable', 'Island', ''],
];

// The parcels fixture with the broken owner. The second diagram is left out, so each finding comes once.
const withBroken = (gate: boolean) =>
  load('parcels', (p, g) => {
    g.items.push(structuredClone(broken));
    p.diagrams.pop();
    if (gate) p.gates = { fail: ['bad-transition'] };
  });
const graphsOf = (l: { index: Index }) => indexGraphs([{ id: 'g', label: 'G', model: l.index.model }]);

describe('req-state-machine-check: unknown', () => {
  it('reports a transition that names a source or a target state that the owner does not have', () => {
    const found = machineFindings(withBroken(false).index).filter((f) => f.problem === 'unknown-source' || f.problem === 'unknown-target');
    expect(found.map((f) => [f.node, f.diagram, f.problem, f.subject, f.target, f.message])).toEqual([
      ['shp-broken', 'parcel-machine', 'unknown-source', '8', 'Nowhere', 'Transition 8 of "shp-broken" in the diagram "parcel-machine" leaves the state "Nowhere", which the owner does not have.'],
      ['shp-broken', 'parcel-machine', 'unknown-target', '9', 'Gone', 'Transition 9 of "shp-broken" in the diagram "parcel-machine" goes to the state "Gone", which the owner does not have.'],
    ]);
  });

  it('reports nothing for the machines of the 2 fixtures, and nothing for a diagram in the node mode', () => {
    expect(machineFindings(load('parcels').index)).toEqual([]);
    expect(machineFindings(load('documents').index)).toEqual([]);
    const orders = buildIndex(buildModel(read('orders', 'graph'), read('orders', 'profile')));
    expect(machineFindings(orders)).toEqual([]);
  });
});

describe('req-state-machine-check: unique', () => {
  it('reports a transition with the same source and the same label value as an earlier one', () => {
    const found = machineFindings(withBroken(false).index).filter((f) => f.problem === 'duplicate-transition');
    expect(found.map((f) => f.message)).toEqual([
      'Transition 2 of "shp-broken" in the diagram "parcel-machine" has the same source (none) and the same label value "e1" as transition 1.',
      'Transition 4 of "shp-broken" in the diagram "parcel-machine" has the same source "Packed" and the same label value "e2" as transition 3.',
    ]);
  });

  it('counts the empty source of a creation transition as a source', () => {
    const found = machineFindings(single((_p, g) => parcel(g).moves.push({ target: 'Lost', cause: 'hap-registered' })).index);
    expect(found.map((f) => [f.problem, f.subject, f.target])).toEqual([['duplicate-transition', '6', 'hap-registered']]);
    // The same label from another source is no finding.
    expect(machineFindings(single((_p, g) => parcel(g).moves.push({ origin: 'Packed', target: 'Lost', cause: 'hap-registered' })).index)).toEqual([]);
  });
});

describe('req-state-machine-check: end', () => {
  it('reports a transition that leaves an end state and a transition whose source is its target', () => {
    const found = machineFindings(withBroken(false).index).filter((f) => f.problem === 'from-end' || f.problem === 'same-state');
    expect(found.map((f) => f.message)).toEqual([
      'Transition 6 of "shp-broken" in the diagram "parcel-machine" leaves the end state "Done".',
      'Transition 7 of "shp-broken" in the diagram "parcel-machine" goes from the state "Sent" to itself.',
    ]);
  });

  it('reports 1 transition of an end state to itself as 2 findings with 2 keys', () => {
    const found = machineFindings(single((_p, g) => parcel(g).moves.push({ origin: 'Lost', target: 'Lost', cause: 'x' })).index);
    expect(found.map((f) => f.problem)).toEqual(['from-end', 'same-state']);
  });
});

describe('req-state-machine-check: reachable', () => {
  it('reports a state that no path from a creation transition reaches', () => {
    const found = machineFindings(withBroken(false).index).filter((f) => f.problem === 'unreachable');
    expect(found.map((f) => f.message)).toEqual(['The state "Island" of "shp-broken" in the diagram "parcel-machine" is not reached by any path from a creation transition.']);
    // With no creation transition, no state is reached.
    const cut = machineFindings(single((_p, g) => (parcel(g).moves = parcel(g).moves.filter((m: any) => m.origin))).index);
    expect(cut.map((f) => [f.problem, f.subject])).toEqual([['unreachable', 'Packed'], ['unreachable', 'Loaded'], ['unreachable', 'Delivered'], ['unreachable', 'Lost']]);
  });
});

describe('req-state-machine-check: groups', () => {
  it('reports a state with an unknown group, a group with no state, a repeated group name and a group name that is a state name', () => {
    const found = machineFindings(withBroken(false).index).filter((f) => ['unknown-group', 'empty-group', 'duplicate-group', 'group-state-name', 'duplicate-state'].includes(f.problem));
    expect(found.map((f) => f.message)).toEqual([
      'State 4 of "shp-broken" in the diagram "parcel-machine" repeats the name "Done" of state 3.',
      'Group 2 of "shp-broken" in the diagram "parcel-machine" repeats the name "a" of group 1.',
      'The owner "shp-broken" in the diagram "parcel-machine" has a group and a state with the name "Packed".',
      'The state "Sent" of "shp-broken" in the diagram "parcel-machine" names the group "ghost", which the owner does not have.',
      'The group "Packed" of "shp-broken" in the diagram "parcel-machine" has no state.',
      'The group "idle" of "shp-broken" in the diagram "parcel-machine" has no state.',
    ]);
  });
});

describe('req-state-machine-check: names', () => {
  it('reports a state and a group with no name and a transition with no target state, and the diagram leaves them out', () => {
    const l = single((_p, g) => {
      const p = parcel(g);
      p.stops.push({ place: '' });
      p.legs.push({ slug: '', heading: 'Nameless' });
      p.moves.push({ cause: 'x' });
    });
    expect(machineFindings(l.index).map((f) => [f.problem, f.subject, f.target, f.message])).toEqual([
      ['unnamed-state', '5', '', 'State 5 of "shp-parcel" in the diagram "parcel-machine" has no name.'],
      ['unnamed-group', '3', '', 'Group 3 of "shp-parcel" in the diagram "parcel-machine" has no name.'],
      ['unknown-target', '6', '', 'Transition 6 of "shp-parcel" in the diagram "parcel-machine" has no target state.'],
    ]);
    const text = textOf(l.index, 'parcel-machine', 'shp-parcel');
    expect(text.mermaid).not.toContain('Nameless');
    expect(text.problems).toEqual(['Transition 6 of "shp-parcel" names a state that the owner does not have. The diagram leaves it out.']);
  });

  it('reports each repeat of a state name with its own number, so 2 repeats are 2 findings with 2 keys', () => {
    const repeat = (p: any, g: any) => parcel(g).stops.push({ place: 'Lost' }, { place: 'Lost' });
    const found = machineFindings(single(repeat).index);
    expect(found.map((f) => [f.problem, f.subject, f.target])).toEqual([['duplicate-state', 'Lost', '5'], ['duplicate-state', 'Lost', '6']]);
    expect(found[1].message).toBe('State 6 of "shp-parcel" in the diagram "parcel-machine" repeats the name "Lost" of state 4.');
    const gated = gateFindings(graphsOf(single((p, g) => {
      repeat(p, g);
      p.gates = { fail: ['bad-transition'] };
    })));
    expect(new Set(gated.map((f) => JSON.stringify(f.detail))).size).toBe(2);
  });
});

describe('req-state-machine-check: gate', () => {
  it('lists bad-transition as a gate kind of the profile and of the schema', () => {
    expect(GATE_KINDS).toContain('bad-transition');
    expect(validateProfile({ ...read('parcels', 'profile'), gates: { fail: ['bad-transition'] } })).toEqual([]);
  });

  it('gives each finding structured details and never gives 2 findings the same key', () => {
    const found = gateFindings(graphsOf(withBroken(true)));
    expect(found.every((f) => f.gate === 'bad-transition' && f.node === 'shp-broken')).toBe(true);
    expect(found.map((f) => f.detail)).toEqual(BROKEN_DETAILS);
    expect(new Set(found.map((f) => JSON.stringify([f.node, f.detail]))).size).toBe(found.length);
    // With no gate in the profile, the check gives nothing.
    expect(gateFindings(graphsOf(withBroken(false)))).toEqual([]);
  });

  it('gives 2 diagrams of 1 owner 2 different keys for the same problem', () => {
    const l = load('parcels', (p, g) => {
      g.items.push(structuredClone(broken));
      p.gates = { fail: ['bad-transition'] };
    });
    const found = gateFindings(graphsOf(l));
    expect(found).toHaveLength(BROKEN_DETAILS.length * 2);
    expect(new Set(found.map((f) => JSON.stringify([f.node, f.detail]))).size).toBe(found.length);
  });

  it('fails the check command and shows the finding when the profile lists the gate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smc-'));
    folders.push(dir);
    const l = withBroken(true);
    writeFileSync(join(dir, 'graph.json'), JSON.stringify(l.graph));
    writeFileSync(join(dir, 'profile.json'), JSON.stringify(l.profile));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await run(['check', '--graph', join(dir, 'graph.json'), '--profile', join(dir, 'profile.json')])).toBe(1);
      const out = [...log.mock.calls, ...error.mock.calls].map((c) => c.join(' ')).join('\n');
      expect(out).toContain('leaves the end state "Done"');
      expect(out).toContain('check failed: 13 errors');
      const clean = load('parcels', (p) => (p.gates = { fail: ['bad-transition'] }));
      writeFileSync(join(dir, 'graph.json'), JSON.stringify(clean.graph));
      writeFileSync(join(dir, 'profile.json'), JSON.stringify(clean.profile));
      expect(await run(['check', '--graph', join(dir, 'graph.json'), '--profile', join(dir, 'profile.json')])).toBe(0);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it('reports a bad machine of a proposed owner node as an error when gates.fail lists bad-transition and as a warning if not', () => {
    const node = { key: 'shp-new', type: 'shipment', label: 'New', stops: [{ place: 'A' }, { place: 'B' }], moves: [{ target: 'A', cause: 'x' }, { origin: 'A', target: 'A', cause: 'y' }, { origin: 'A', target: 'Q', cause: 'z' }] };
    const messages = [
      'The state "B" of "shp-new" in the diagram "parcel-machine" is not reached by any path from a creation transition.',
      'Transition 2 of "shp-new" in the diagram "parcel-machine" goes from the state "A" to itself.',
      'Transition 3 of "shp-new" in the diagram "parcel-machine" goes to the state "Q", which the owner does not have.',
    ];
    const hardBase = load('parcels', (p) => {
      p.diagrams.pop();
      p.gates = { fail: ['bad-transition'] };
    });
    const hard = validateNode(hardBase.graph, hardBase.index.profile, node);
    expect([...hard.errors].sort()).toEqual([...messages].sort());
    expect(hard.valid).toBe(false);
    const softBase = load('parcels', (p) => p.diagrams.pop());
    const soft = validateNode(softBase.graph, softBase.index.profile, node);
    expect(soft.errors).toEqual([]);
    expect(soft.valid).toBe(true);
    expect([...soft.warnings].sort()).toEqual([...messages].sort());
    // A good node adds nothing, and the problems that the graph already has are not reported again.
    const listed = withBroken(true);
    const good = validateNode(listed.graph, listed.index.profile, { key: 'shp-ok', type: 'shipment', label: 'Ok', stops: [{ place: 'A' }], moves: [{ target: 'A', cause: 'x' }] });
    expect(good).toEqual({ valid: true, errors: [], warnings: [] });
  });

  it('lists the findings in the deliverables report and in its lines, with no gate', () => {
    const l = withBroken(false);
    const report = deliverableReport(graphsOf(l));
    expect(report.transitions?.map((f) => [f.graph, f.node, f.diagram, f.problem, f.subject, f.target])).toEqual(BROKEN_DETAILS.map((d) => ['g', 'shp-broken', ...d]));
    expect(deliverableReport(graphsOf(l), { scope: 'shp-parcel' }).transitions).toBeUndefined();
    expect(deliverableReport(graphsOf(l), { kinds: ['happening'] }).transitions).toBeUndefined();
    expect(deliverableReport(graphsOf(l), { scope: 'shp-broken' }).transitions).toHaveLength(BROKEN_DETAILS.length);
    const text = formatDeliverables(report, false);
    expect(text).toContain('shp-broken: Transition 6 of "shp-broken" in the diagram "parcel-machine" leaves the end state "Done".');
    expect(text).toContain(`${BROKEN_DETAILS.length} problem(s) of state machines in the fields of their owners.`);
    expect(deliverableReport(graphsOf(load('documents'))).transitions).toBeUndefined();
  });
});
