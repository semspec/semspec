// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Unit tests of the rule engine of the core: the selector, the owner and the 7 rule types. They read no file.
// Each test runs with 2 invented profiles that use different names for every kind, field, edge and property.
// A fixed name in a rule type fails a test.
import { describe, expect, it } from 'vitest';
import { buildModel, gateFindings, indexGraphs, ownerOf, ruleFindings, ruleWarnings, selectNodes, type Model, type ProfileInput, type Rule, type RuleValue } from '@semspec/core';

interface Names {
  owner: string;
  state: string;
  data: string;
  type: string;
  up: string;
  edge: string;
  link: string;
  start: string;
  startV: RuleValue;
  end: string;
  endV: RuleValue;
  prop: string;
  entries: string;
  key: string;
  typeRef: string;
  oneA: string;
  oneB: string;
  tags: string;
}

const ORDERS: Names = { owner: 'process', state: 'step', data: 'trigger', type: 'shape', up: 'inProcess', edge: 'next', link: 'answers', start: 'first', startV: true, end: 'last', endV: true, prop: 'cause', entries: 'body', key: 'name', typeRef: 'shape', oneA: 'members', oneB: 'alias', tags: 'tags' };
const REVIEW: Names = { owner: 'paper', state: 'phase', data: 'memo', type: 'label', up: 'ofPaper', edge: 'moves', link: 'mirrors', start: 'entry', startV: 'yes', end: 'closing', endV: 'final', prop: 'by', entries: 'items', key: 'tag', typeRef: 'about', oneA: 'text', oneB: 'ref', tags: 'marks' };
const VARIANTS = [['order process', ORDERS], ['document review', REVIEW]] as const;

type Raw = Record<string, any>;
const node = (id: string, kind: string, extra: Raw = {}): Raw => ({ id, kind, ...extra });

function profileOf(n: Names, rules: Rule[], fail?: string[]): ProfileInput {
  const kind = (id: string, parents?: string) => ({ id, label: id, plural: `${id}s`, role: 'hierarchy', color: { light: '#111111', dark: '#eeeeee' }, ...(parents ? { parents: [[parents]] } : {}) });
  return {
    project: 'Invented',
    source: { nodes: 'nodes', id: 'id', kind: 'kind' },
    fields: { title: ['title'], statement: [] },
    lifecycle: { field: 'life', fallback: 'live', states: { done: { muted: true } } },
    kinds: [kind(n.owner), kind(n.state, n.up), kind(n.data, n.up), kind(n.type)],
    edges: { [n.up]: { labels: ['In', 'Has'], down: true }, [n.edge]: { labels: ['To', 'From'], properties: { [n.prop]: { type: 'string' } } }, [n.link]: { labels: ['Answers', 'Answered by'] } },
    links: [n.edge, n.link],
    rules,
    ...(fail ? { gates: { fail } } : {}),
  } as unknown as ProfileInput;
}

// 1 rule of each type. The graph of `baseline` follows all of them.
function rulesOf(n: Names): Rule[] {
  return [
    { id: 'one-start', type: 'count', select: { kind: n.state, owner: n.owner }, where: { name: n.start, value: n.startV }, exactly: 1 },
    { id: 'reach', type: 'reachable', select: { kind: n.state, owner: n.owner }, start: { name: n.start, value: n.startV }, edges: [n.edge] },
    { id: 'no-leave', type: 'no-out', select: { kind: n.state, owner: n.owner }, where: { name: n.end, value: n.endV }, edges: [n.edge] },
    { id: 'same', type: 'same-owner', select: { kind: n.state, owner: n.owner }, edge: n.edge, property: n.prop },
    { id: 'same-entries', type: 'equal', select: { kind: n.data }, edge: n.link, field: n.entries, key: n.key },
    { id: 'one-field', type: 'one-of', select: { kind: n.type }, fields: [n.oneA, n.oneB] },
    { id: 'typed', type: 'target-kind', select: { kind: n.data }, field: n.entries, key: n.typeRef, targetKind: n.type },
    { id: 'prop-kind', type: 'target-kind', select: { kind: n.state }, edge: n.edge, property: n.prop, targetKind: n.data },
  ];
}

const entry = (n: Names, name: string, shape: string) => ({ [n.key]: name, [n.typeRef]: shape });

function baseline(n: Names): Raw[] {
  const e1 = [entry(n, 'x', 'ty1')];
  const e2 = [entry(n, 'z', 'ty2')];
  return [
    node('o1', n.owner),
    node('o2', n.owner),
    node('a1', n.state, { [n.up]: ['o1'], [n.start]: n.startV, [n.edge]: [{ id: 'a2', [n.prop]: 'd1' }] }),
    node('a2', n.state, { [n.up]: ['o1'], [n.edge]: [{ id: 'a3', [n.prop]: 'd2' }] }),
    node('a3', n.state, { [n.up]: ['o1'], [n.end]: n.endV }),
    node('b1', n.state, { [n.up]: ['o2'], [n.start]: n.startV, [n.edge]: [{ id: 'b2', [n.prop]: 'e1' }] }),
    node('b2', n.state, { [n.up]: ['o2'], [n.end]: n.endV }),
    node('d1', n.data, { [n.up]: ['o1'], [n.entries]: e1, [n.link]: ['c1'] }),
    node('d2', n.data, { [n.up]: ['o1'], [n.entries]: e1, [n.link]: ['c1'] }),
    node('c1', n.data, { [n.up]: ['o1'], [n.entries]: e1 }),
    node('e1', n.data, { [n.up]: ['o2'], [n.entries]: e2, [n.link]: ['c2'] }),
    node('c2', n.data, { [n.up]: ['o2'], [n.entries]: e2 }),
    node('ty1', n.type, { [n.oneA]: ['p'] }),
    node('ty2', n.type, { [n.oneB]: 'q' }),
  ];
}

interface Change {
  // A patch for the node with the id. An undefined value removes the field.
  set?: Record<string, Raw>;
  add?: Raw[];
  rules?: Rule[];
  fail?: string[];
}

function modelOf(n: Names, change: Change = {}): Model {
  const nodes = baseline(n).map((x) => {
    const patch = change.set?.[x.id];
    if (!patch) return x;
    const copy = { ...x };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete copy[k];
      else copy[k] = v;
    }
    return copy;
  });
  return buildModel({ nodes: [...nodes, ...(change.add ?? [])] }, profileOf(n, change.rules ?? rulesOf(n), change.fail));
}

const found = (n: Names, change: Change = {}, rule?: string) => ruleFindings(modelOf(n, change)).filter((f) => rule === undefined || f.rule === rule);
const only = (n: Names, id: string) => rulesOf(n).filter((r) => r.id === id);

describe.each(VARIANTS)('the rule engine with the %s names', (_label, n) => {
  it('gives no finding for a graph that follows every rule', () => {
    expect(found(n)).toEqual([]);
  });

  describe('the selector', () => {
    const select = (s: Parameters<typeof selectNodes>[1], change: Change = {}) => selectNodes(modelOf(n, change), s).map((x) => x.id);

    it('keeps the nodes of the kind', () => {
      expect(select({ kind: n.state })).toEqual(['a1', 'a2', 'a3', 'b1', 'b2']);
    });

    it('keeps the nodes that hold the field value as text, as a number, as a boolean or in a list', () => {
      const change: Change = { set: { a2: { [n.tags]: ['red', 'blue'], count: 3 }, a3: { [n.tags]: 'red', count: '3' }, b1: { flag: true } } };
      expect(select({ kind: n.state, field: { name: n.tags, value: 'red' } }, change)).toEqual(['a2', 'a3']);
      expect(select({ kind: n.state, field: { name: n.tags, value: 'blue' } }, change)).toEqual(['a2']);
      expect(select({ kind: n.state, field: { name: 'count', value: 3 } }, change)).toEqual(['a2', 'a3']);
      expect(select({ kind: n.state, field: { name: 'flag', value: true } }, change)).toEqual(['b1']);
      expect(select({ kind: n.state, field: { name: n.tags, value: 'green' } }, change)).toEqual([]);
    });

    it('keeps the nodes of a lifecycle state', () => {
      const change: Change = { set: { a3: { life: 'done' } } };
      expect(select({ kind: n.state, lifecycle: 'done' }, change)).toEqual(['a3']);
      expect(select({ kind: n.state, lifecycle: 'live' }, change)).toEqual(['a1', 'a2', 'b1', 'b2']);
    });

    it('keeps the nodes that have an owner of the owner kind', () => {
      const lone = node('lone', n.state);
      expect(select({ kind: n.state }, { add: [lone] })).toContain('lone');
      expect(select({ kind: n.state, owner: n.owner }, { add: [lone] })).toEqual(['a1', 'a2', 'a3', 'b1', 'b2']);
      expect(select({ kind: n.state, owner: n.data }, { add: [lone] })).toEqual([]);
    });

    it('needs every part of the selector to hold', () => {
      const change: Change = { set: { a2: { [n.tags]: ['red'], life: 'done' }, b1: { [n.tags]: ['red'] } } };
      expect(select({ kind: n.state, owner: n.owner, lifecycle: 'live', field: { name: n.tags, value: 'red' } }, change)).toEqual(['b1']);
    });
  });

  describe('the owner', () => {
    it('is the nearest node above the node of the owner kind', () => {
      const model = modelOf(n);
      expect(ownerOf(model, 'a1', n.owner)).toBe('o1');
      expect(ownerOf(model, 'b2', n.owner)).toBe('o2');
      expect(ownerOf(model, 'o1', n.owner)).toBeUndefined();
    });

    it('goes up through nodes of other kinds and prefers the nearer node', () => {
      // `deep` is in `a1`, which is in `o1`. `mid` is an owner in `o1` too. The owner of kind n.owner is the nearest one.
      const model = modelOf(n, { add: [node('mid', n.owner, { [n.up]: ['o1'] }), node('deep', n.data, { [n.up]: ['a1'] })] });
      expect(ownerOf(model, 'deep', n.state)).toBe('a1');
      expect(ownerOf(model, 'deep', n.owner)).toBe('o1');
      // `mid` has the owner `o1` only when the parent field of its kind lists the field. Its kind has none.
      expect(ownerOf(model, 'mid', n.owner)).toBeUndefined();
    });

    it('follows every parent field of the kind and takes the first node at the same distance', () => {
      const model = modelOf(n, { add: [node('two', n.state, { [n.up]: ['o2', 'o1'] })] });
      expect(ownerOf(model, 'two', n.owner)).toBe('o2');
    });

    it('gives none for a node with no node of the kind above it, and ends on a cycle', () => {
      const model = modelOf(n, { add: [node('free', n.state), node('x1', n.state, { [n.up]: ['x2'] }), node('x2', n.state, { [n.up]: ['x1'] })] });
      expect(ownerOf(model, 'free', n.owner)).toBeUndefined();
      expect(ownerOf(model, 'x1', n.owner)).toBeUndefined();
      expect(ownerOf(model, 'x1', n.state)).toBe('x2');
      expect(ownerOf(model, 'missing', n.owner)).toBeUndefined();
    });
  });

  describe('the rule type count', () => {
    it('reports an owner with no node as 0 and an owner with 2 nodes as 2', () => {
      const lonely = node('o3', n.owner);
      const two = { set: { a2: { [n.start]: n.startV } }, add: [lonely] };
      const findings = found(n, two, 'one-start');
      expect(findings.map((f) => [f.node, f.edge, f.field])).toEqual([['o1', undefined, undefined], ['o3', undefined, undefined]]);
      expect(findings[0].message).toContain('has 2 node(s) of the kind');
      expect(findings[1].message).toContain('has 0 node(s) of the kind');
      expect(findings[1].message).toContain(`${n.start} ${String(n.startV)}`);
      expect(findings[1].message).toContain('It needs exactly 1.');
    });

    it('counts all selected nodes when the rule has no where', () => {
      const rules: Rule[] = [{ id: 'two-states', type: 'count', select: { kind: n.state, owner: n.owner }, exactly: 3 }];
      expect(found(n, { rules }).map((f) => f.node)).toEqual(['o2']);
    });

    it('takes min, max and exactly as a range', () => {
      const count = (range: object): string[] => found(n, { rules: [{ id: 'r', type: 'count', select: { kind: n.state, owner: n.owner }, ...range } as Rule] }).map((f) => f.node);
      // o1 has 3 nodes, o2 has 2 nodes.
      expect(count({ min: 3 })).toEqual(['o2']);
      expect(count({ max: 2 })).toEqual(['o1']);
      expect(count({ min: 2, max: 3 })).toEqual([]);
      expect(count({ min: 4, max: 5 })).toEqual(['o1', 'o2']);
      expect(count({ exactly: 2 })).toEqual(['o1']);
      expect(found(n, { rules: [{ id: 'r', type: 'count', select: { kind: n.state, owner: n.owner }, min: 4 }] })[0].message).toContain('It needs at least 4.');
      expect(found(n, { rules: [{ id: 'r', type: 'count', select: { kind: n.state, owner: n.owner }, max: 1 }] })[0].message).toContain('It needs at most 1.');
      expect(found(n, { rules: [{ id: 'r', type: 'count', select: { kind: n.state, owner: n.owner }, min: 4, max: 5 }] })[0].message).toContain('It needs from 4 to 5.');
    });
  });

  describe('the rule type reachable', () => {
    it('reports a node that no start node reaches along the edges', () => {
      const change: Change = { add: [node('a4', n.state, { [n.up]: ['o1'] })] };
      const findings = found(n, change, 'reach');
      expect(findings.map((f) => f.node)).toEqual(['a4']);
      expect(findings[0].message).toContain(`below the ${n.owner} "o1"`);
    });

    it('follows an edge from its source to its target only', () => {
      // `a4` leads to the start node. The start node does not lead to `a4`.
      const change: Change = { add: [node('a4', n.state, { [n.up]: ['o1'], [n.edge]: [{ id: 'a1' }] })] };
      expect(found(n, change, 'reach').map((f) => f.node)).toEqual(['a4']);
    });

    it('reaches a node through nodes that the selector does not pick, and only along the named edges', () => {
      const via: Change = { set: { a1: { [n.edge]: [{ id: 'hub' }] } }, add: [node('hub', n.data, { [n.up]: ['o1'], [n.link]: ['a2'] })] };
      // a1 -> hub is an edge of the kind n.edge, and hub -> a2 is an edge of the kind n.link. The rule names n.edge only.
      expect(found(n, via, 'reach').map((f) => f.node)).toEqual(['a2', 'a3']);
      const both: Change = { ...via, rules: [{ id: 'reach', type: 'reachable', select: { kind: n.state, owner: n.owner }, start: { name: n.start, value: n.startV }, edges: [n.edge, n.link] }] };
      expect(found(n, both, 'reach')).toEqual([]);
    });

    it('reports each node of an owner with no start node', () => {
      const change: Change = { set: { b1: { [n.start]: undefined } } };
      expect(found(n, change, 'reach').map((f) => f.node)).toEqual(['b1', 'b2']);
    });
  });

  describe('the rule type no-out', () => {
    it('reports the edge that leaves a node that holds the value', () => {
      const change: Change = { set: { a3: { [n.edge]: [{ id: 'a1' }] } } };
      const findings = found(n, change, 'no-leave');
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ node: 'a3', edge: { kind: n.edge, source: 'a3', target: 'a1' } });
    });

    it('allows an outgoing edge of a kind that the rule does not name and of a node that does not hold the value', () => {
      const change: Change = { set: { a3: { [n.link]: ['a1'] } } };
      expect(found(n, change, 'no-leave')).toEqual([]);
      expect(found(n, { set: { a2: { [n.edge]: [{ id: 'a3' }] } } }, 'no-leave')).toEqual([]);
    });

    it('reports each edge of each named kind', () => {
      const rules: Rule[] = [{ id: 'no-leave', type: 'no-out', select: { kind: n.state }, where: { name: n.end, value: n.endV }, edges: [n.edge, n.link] }];
      const change: Change = { rules, set: { a3: { [n.edge]: [{ id: 'a1' }, { id: 'a2' }], [n.link]: ['a1'] } } };
      expect(found(n, change).map((f) => f.edge?.kind)).toEqual([n.edge, n.edge, n.link]);
    });
  });

  describe('the rule type same-owner', () => {
    it('reports an edge between nodes with 2 owners', () => {
      const findings = found(n, { set: { a2: { [n.edge]: [{ id: 'b2' }] } } }, 'same');
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ node: 'a2', edge: { kind: n.edge, source: 'a2', target: 'b2' } });
      expect(findings[0].message).toContain('"o1" and "o2"');
    });

    it('reports a node that an edge property names when its owner is another one', () => {
      const findings = found(n, { set: { a1: { [n.edge]: [{ id: 'a2', [n.prop]: 'e1' }] } } }, 'same');
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ node: 'a1', field: n.prop, edge: { source: 'a1', target: 'a2' } });
      expect(findings[0].message).toContain('"e1"');
    });

    it('reports a property that names no node and skips an edge with no such property', () => {
      expect(found(n, { set: { a1: { [n.edge]: [{ id: 'a2', [n.prop]: 'nobody' }] } } }, 'same')[0].message).toContain('which is not a node');
      expect(found(n, { set: { a1: { [n.edge]: [{ id: 'a2' }] } } }, 'same')).toEqual([]);
    });

    it('reports a property whose value is not a text', () => {
      for (const value of [7, true, { id: 'e1' }]) {
        const findings = found(n, { set: { a1: { [n.edge]: [{ id: 'a2', [n.prop]: value }] } } }, 'same');
        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({ node: 'a1', field: n.prop });
        expect(findings[0].message).toContain('has a value that is not a node id');
      }
    });

    it('checks only the edges of the rule when it names no property', () => {
      const rules: Rule[] = [{ id: 'same', type: 'same-owner', select: { kind: n.state, owner: n.owner }, edge: n.edge }];
      expect(found(n, { rules, set: { a1: { [n.edge]: [{ id: 'a2', [n.prop]: 'e1' }] } } })).toEqual([]);
    });
  });

  describe('the rule type equal', () => {
    it('reports the entries that only 1 node has', () => {
      const change: Change = { set: { d1: { [n.entries]: [entry(n, 'x', 'ty1'), entry(n, 'w', 'ty2')] } } };
      const findings = found(n, change, 'same-entries');
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ node: 'd1', field: n.entries, edge: { kind: n.link, source: 'd1', target: 'c1' } });
      expect(findings[0].message).toContain('Only "d1" has "w".');
      expect(findings[0].message).not.toContain('Only "c1"');
      const other = found(n, { set: { d1: { [n.entries]: [] } } }, 'same-entries');
      expect(other[0].message).toContain('Only "c1" has "x".');
    });

    it('reports the entries with the same key and different content', () => {
      const change: Change = { set: { d1: { [n.entries]: [entry(n, 'x', 'ty2')] } } };
      const findings = found(n, change, 'same-entries');
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('The entries "x" differ.');
      expect(findings[0].message).not.toContain('Only');
    });

    it('ignores the order of the entries', () => {
      const both = [entry(n, 'x', 'ty1'), entry(n, 'y', 'ty2')];
      const change: Change = { set: { d1: { [n.entries]: both }, c1: { [n.entries]: [...both].reverse() }, d2: { [n.entries]: both } } };
      expect(found(n, change, 'same-entries')).toEqual([]);
    });

    it('compares the whole entry when the rule has no key, and entries that are plain values', () => {
      const rules: Rule[] = [{ id: 'same-entries', type: 'equal', select: { kind: n.data }, edge: n.link, field: n.entries }];
      expect(found(n, { rules })).toEqual([]);
      const change: Change = { rules, set: { d1: { [n.entries]: [{ [n.key]: 'x', [n.typeRef]: 'ty9' }] } } };
      const message = found(n, change)[0].message;
      expect(message).toContain('Only "d1" has');
      expect(message).toContain('Only "c1" has');
      const plain: Change = { rules, set: { d1: { [n.entries]: ['a', 'b'] }, c1: { [n.entries]: ['b', 'a'] }, d2: { [n.entries]: ['a', 'b'] } } };
      expect(found(n, plain)).toEqual([]);
      expect(found(n, { rules, set: { d1: { [n.entries]: 'a' }, d2: { [n.entries]: ['a'] }, c1: { [n.entries]: ['a'] } } })).toEqual([]);
    });

    it('reports a field that holds 2 entries with the same identity, whatever the order', () => {
      const a = entry(n, 'x', 'ty1');
      const b = entry(n, 'x', 'ty2');
      for (const list of [[a, b], [b, a]]) {
        const findings = found(n, { set: { d1: { [n.entries]: list }, c1: { [n.entries]: [b] }, d2: { [n.entries]: [b] } } }, 'same-entries');
        expect(findings.map((f) => [f.node, f.field])).toEqual([['d1', n.entries]]);
        expect(findings[0].message).toContain(`The field "${n.entries}" of the node "d1" holds more than 1 entry with the identity "x".`);
      }
      const other = found(n, { set: { c1: { [n.entries]: [a, b] } } }, 'same-entries');
      expect(other.map((f) => f.node)).toEqual(['c1']);
    });

    it('treats a missing field as no entry', () => {
      expect(found(n, { set: { d1: { [n.entries]: undefined } } }, 'same-entries')[0].message).toContain('Only "c1" has "x".');
      expect(found(n, { set: { d1: { [n.entries]: undefined }, c1: { [n.entries]: undefined }, d2: { [n.entries]: undefined } } }, 'same-entries')).toEqual([]);
    });
  });

  describe('the rule type one-of', () => {
    it('reports a node that holds none or both of the fields', () => {
      const both = found(n, { set: { ty1: { [n.oneB]: 'q' } } }, 'one-field');
      expect(both).toHaveLength(1);
      expect(both[0]).toMatchObject({ node: 'ty1', field: `${n.oneA}, ${n.oneB}` });
      expect(both[0].message).toContain('holds 2 of the fields');
      const none = found(n, { set: { ty2: { [n.oneB]: undefined } } }, 'one-field');
      expect(none).toHaveLength(1);
      expect(none[0].node).toBe('ty2');
      expect(none[0].field).toBeUndefined();
      expect(none[0].message).toContain('holds none of the fields');
    });

    it('counts an empty text and an empty list as no value', () => {
      expect(found(n, { set: { ty1: { [n.oneB]: '' }, ty2: { [n.oneA]: [] } } }, 'one-field')).toEqual([]);
    });
  });

  describe('the rule type target-kind', () => {
    it('reports an entry of a field that names no node or a node of another kind', () => {
      const change: Change = { set: { d1: { [n.entries]: [entry(n, 'x', 'ty1'), entry(n, 'y', 'nobody'), entry(n, 'w', 'a1'), { [n.key]: 'v' }] }, c1: { [n.entries]: [entry(n, 'x', 'ty1')] } } };
      const findings = found(n, change, 'typed');
      expect(findings.map((f) => [f.node, f.field])).toEqual([['d1', n.entries], ['d1', n.entries], ['d1', n.entries]]);
      expect(findings[0].message).toContain('names "nobody", which is not a node');
      expect(findings[1].message).toContain(`names the node "a1" of the kind "${n.state}". It needs the kind "${n.type}"`);
      expect(findings[2].message).toContain(`has an entry with no node id in the key "${n.typeRef}"`);
    });

    it('reads an entry that is a plain id', () => {
      const rules: Rule[] = [{ id: 'tagged', type: 'target-kind', select: { kind: n.state }, field: n.tags, targetKind: n.data }];
      const change: Change = { rules, set: { a1: { [n.tags]: ['d1', 'a2', 'gone'] }, a2: { [n.tags]: 'd2' }, a3: { [n.tags]: 5 } } };
      const findings = found(n, change);
      expect(findings.map((f) => f.node)).toEqual(['a1', 'a1', 'a3']);
      expect(findings[2].message).toContain('has an entry with no node id');
    });

    it('reports an edge property that names a node of another kind', () => {
      const change: Change = { set: { a1: { [n.edge]: [{ id: 'a2', [n.prop]: 'a3' }] }, a2: { [n.edge]: [{ id: 'a3', [n.prop]: 'missing' }] }, b1: { [n.edge]: [{ id: 'b2', [n.prop]: 7 }] } } };
      const findings = found(n, change, 'prop-kind');
      expect(findings.map((f) => [f.node, f.field, f.edge?.target])).toEqual([['a1', n.prop, 'a2'], ['a2', n.prop, 'a3'], ['b1', n.prop, 'b2']]);
      expect(findings[0].message).toContain(`names the node "a3" of the kind "${n.state}"`);
      expect(findings[1].message).toContain('names "missing", which is not a node');
      expect(findings[2].message).toContain('has a value that is not a node id');
    });

    it('skips an edge that has no such property', () => {
      expect(found(n, { set: { a1: { [n.edge]: [{ id: 'a2' }] } } }, 'prop-kind')).toEqual([]);
    });
  });

  describe('a finding', () => {
    it('names the rule, the node, and the edge or the field', () => {
      const change: Change = { set: { a3: { [n.edge]: [{ id: 'a1' }] }, ty1: { [n.oneB]: 'q' } } };
      const findings = found(n, change);
      expect(findings.map((f) => f.rule)).toEqual(['no-leave', 'one-field']);
      for (const f of findings) {
        expect(f.message.startsWith(`Rule "${f.rule}": `)).toBe(true);
        expect(f.message).toContain(`"${f.node}"`);
      }
      const edge = findings.find((f) => f.rule === 'no-leave')!;
      expect(edge.edge).toEqual({ kind: n.edge, source: 'a3', target: 'a1' });
      expect(findings.find((f) => f.rule === 'one-field')!.field).toBe(`${n.oneA}, ${n.oneB}`);
    });

    it('ends with the message of the rule when it has one', () => {
      const rules = rulesOf(n).map((r) => (r.id === 'no-leave' ? { ...r, message: 'An end node has no next node.' } : r));
      const [f] = found(n, { rules, set: { a3: { [n.edge]: [{ id: 'a1' }] } } }, 'no-leave');
      expect(f.message.endsWith(' An end node has no next node.')).toBe(true);
      expect(found(n, { set: { a3: { [n.edge]: [{ id: 'a1' }] } } }, 'no-leave')[0].message.endsWith('.')).toBe(true);
    });

    it('comes in the order of the rules of the profile', () => {
      const rules = [...rulesOf(n)].reverse();
      const findings = found(n, { rules, set: { a3: { [n.edge]: [{ id: 'a1' }] }, ty1: { [n.oneB]: 'q' }, a2: { [n.start]: n.startV } } });
      expect(findings.map((f) => f.rule)).toEqual(['one-field', 'no-leave', 'one-start']);
    });

    it('is empty for a profile with no rules', () => {
      expect(found(n, { rules: [] })).toEqual([]);
    });
  });

  describe('the gate', () => {
    const broken: Change = { set: { a3: { [n.edge]: [{ id: 'a1' }] }, ty1: { [n.oneB]: 'q' } } };
    const graphs = (change: Change) => indexGraphs([{ id: 'g', label: 'g', model: modelOf(n, change) }]);

    it('makes a rule id a gate kind of gates.fail', () => {
      const gate = gateFindings(graphs({ ...broken, fail: ['no-leave'] }));
      expect(gate.map((f) => [f.gate, f.graph, f.node])).toEqual([['no-leave', 'g', 'a3']]);
      expect(gate[0].message).toContain('Rule "no-leave"');
    });

    it('gives a warning for a rule that gates.fail does not list', () => {
      const warned = ruleWarnings(graphs({ ...broken, fail: ['no-leave'] }));
      expect(warned.map((f) => f.gate)).toEqual(['one-field']);
      expect(warned.map((f) => f.node)).not.toContain('a3');
      expect(gateFindings(graphs(broken))).toEqual([]);
      expect(ruleWarnings(graphs(broken)).map((f) => f.gate).sort()).toEqual(['no-leave', 'one-field']);
    });

    it('reports a finding once, as a gate finding or as a warning', () => {
      const both = [...gateFindings(graphs({ ...broken, fail: ['no-leave', 'one-field'] })), ...ruleWarnings(graphs({ ...broken, fail: ['no-leave', 'one-field'] }))];
      expect(both.map((f) => f.gate).sort()).toEqual(['no-leave', 'one-field']);
    });
  });
});
