// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The pure logic of the sign-off state on the page: the badge, the filter, the review queue, the counts of the bar and the
// reason why a node takes no decision. Each test runs with the 2 invented profiles of the sign-off helper.
import { describe, expect, it } from 'vitest';
import {
  applyFilters,
  barLists,
  buildIndex,
  buildReturnEntry,
  buildSignoffEntry,
  decisionBlock,
  facetCounts,
  graphDiff,
  pendingCount,
  profileSignoffProblems,
  queueCounts,
  reviewFieldChanges,
  reviewMarkers,
  reviewQueue,
  signoffBadge,
  signoffStateOf,
  summaryOf,
  type Filters,
  type Model,
  type SignoffPayload,
  type SignoffPendingItem,
} from '@semspec/core';
import { ALICE, BOB, graphOf, modelOf, ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const DATE = '2026-01-31T09:30:00Z';

// The 2 variants with a provenance marker. The first has the default review code, the second names its own code.
const withMarker = (v: string): Record<string, any> =>
  v === 'alpha'
    ? {
        vocabularies: { how: { label: 'How', definition: 'How a fact was obtained.', concepts: [{ code: 'inferred', label: 'Worked out' }, { code: 'read', label: 'Read in a source' }] } },
        provenance: { label: 'How known', marker: { field: 'how', vocabulary: 'how' } },
      }
    : {
        vocabularies: { basis: { label: 'Basis', definition: 'The basis of a fact.', concepts: [{ code: 'guess', label: 'A guess' }, { code: 'read', label: 'Read in a source' }] } },
        provenance: { label: 'Basis', marker: { field: 'basis', vocabulary: 'basis' } },
        signoff: { kinds: ['story'], field: 'approvals', entry: { name: 'who', email: 'mail', date: 'on', fingerprint: 'print' }, fingerprint: { fields: ['summary', 'remarks'] }, reviewMarkers: ['guess'] },
      };

const variants = signoffVariants(withMarker);
const markerOf = (v: SignoffVariant) => ({ field: v.label === 'alpha' ? 'how' : 'basis', review: v.label === 'alpha' ? 'inferred' : 'guess' });
// A node of a kind that takes no sign-off.
const plainNode = (v: SignoffVariant, id = 'other-1'): Record<string, any> => ({ [v.names.id]: id, [v.names.kind]: v.label === 'alpha' ? 'note' : 'epic', [v.label === 'alpha' ? 'title' : 'label']: 'A plain node' });

// A node with 1 sign-off of a person, current or made out of date by a later change of the statement.
function signed(v: SignoffVariant, id: string, person = ALICE, over: Record<string, unknown> = {}): Record<string, any> {
  const node = ownerNode(v, id, over);
  return { ...node, [v.names.sign]: [buildSignoffEntry(v.profile, node, person, DATE)] };
}
function outdated(v: SignoffVariant, id: string, person = ALICE): Record<string, any> {
  const before = ownerNode(v, id);
  return { ...ownerNode(v, id, { [v.names.statement]: 'The system keeps a record of each change and each read.' }), [v.names.sign]: [buildSignoffEntry(v.profile, before, person, DATE)] };
}

const filters = (over: Partial<Filters> = {}): Filters => ({ q: '', kinds: [], lifecycles: [], deliveries: [], modules: [], statuses: [], ...over });

describe.each(variants)('req-signoff-check: the badge and the filter ($label)', (v) => {
  const nodes = () => [signed(v, 'a-signed'), outdated(v, 'b-outdated'), ownerNode(v, 'c-none'), plainNode(v)];

  it('badge: a signed node names the last current person and the day, an out-of-date node and a node with no entry have their words, and a kind with no sign-off has none', () => {
    const model = modelOf(v, nodes());
    const by = (id: string) => model.nodes.find((n) => n.id === id)!;
    expect(signoffBadge(by('a-signed'))).toEqual({ state: 'signed', text: 'Signed off by Alice Example on 2026-01-31' });
    expect(signoffBadge(by('b-outdated'))).toEqual({ state: 'outdated', text: 'Out of date' });
    expect(signoffBadge(by('c-none'))).toEqual({ state: 'none', text: 'No sign-off' });
    expect(signoffBadge(by('other-1'))).toBeUndefined();
    expect(signoffStateOf(by('other-1'))).toBeUndefined();
    // With 2 current entries the badge names the last one in the file.
    const node = ownerNode(v, 'both');
    const both = modelOf(v, [{ ...node, [v.names.sign]: [buildSignoffEntry(v.profile, node, ALICE, DATE), buildSignoffEntry(v.profile, node, BOB, '2026-02-02T10:00:00Z')] }]);
    expect(signoffBadge(both.nodes[0])!.text).toBe('Signed off by Bob Example on 2026-02-02');
    // 1 current entry makes a node signed, also when another entry is out of date.
    const mixed = modelOf(v, [{ ...node, [v.names.sign]: [buildSignoffEntry(v.profile, { ...node, [v.names.statement]: 'Old text.' }, ALICE, DATE), buildSignoffEntry(v.profile, node, BOB, DATE)] }]);
    expect(signoffStateOf(mixed.nodes[0])).toBe('signed');
  });

  it('filter: the sign-off facet selects signed, outdated and none, counts each, and leaves out a node of a kind that takes no sign-off', () => {
    const model = modelOf(v, nodes());
    const index = buildIndex(model);
    const all = model.nodes.map((n) => n.id);
    const pick = (list: string[]) => applyFilters(index, all, filters({ signoffs: list }));
    expect(pick(['signed'])).toEqual(['a-signed']);
    expect(pick(['outdated'])).toEqual(['b-outdated']);
    expect(pick(['none'])).toEqual(['c-none']);
    expect(pick(['signed', 'outdated']).sort()).toEqual(['a-signed', 'b-outdated']);
    expect(pick([])).toEqual(all);
    const counts = facetCounts(index, all, filters(), 'signoffs');
    expect([...counts.entries()].sort()).toEqual([['none', 1], ['outdated', 1], ['signed', 1]]);
  });

  it('summary: carries the badge of a node of a sign-off kind and none for another kind or a profile with no key', () => {
    const model = modelOf(v, nodes());
    const index = buildIndex(model);
    expect(summaryOf(index, index.byId.get('a-signed')!).signoff?.state).toBe('signed');
    expect('signoff' in summaryOf(index, index.byId.get('other-1')!)).toBe(false);
    const plain = modelOf({ ...v, profile: { ...v.profile, signoff: undefined } } as SignoffVariant, [ownerNode(v, 'x')]);
    expect('signoff' in summaryOf(buildIndex(plain), plain.nodes[0])).toBe(false);
  });
});

describe.each(variants)('req-signoff-review: the queue ($label)', (v) => {
  const n = v.names;
  const base = () => [ownerNode(v, 'same'), ownerNode(v, 'edited'), ownerNode(v, 'cond'), ownerNode(v, 'removed'), plainNode(v)];

  it('queue: lists a new node, a node with a changed field and a node with a changed condition as changed, and no other node', () => {
    const baseGraph = graphOf(v, base());
    const edited = ownerNode(v, 'edited', { [n.statement]: 'A new statement.' });
    const cond = ownerNode(v, 'cond');
    (cond[n.parts] as Record<string, unknown>[])[0][n.partText] = 'A change adds 2 lines to the record.';
    const now = [ownerNode(v, 'same'), edited, cond, ownerNode(v, 'added'), plainNode(v, 'other-1')];
    const model = modelOf(v, now);
    const diff = graphDiff(baseGraph, graphOf(v, now), v.profile);
    expect(reviewQueue(model, diff).changed).toEqual(['edited', 'cond', 'added']);
  });

  it('queue: a change of the sign-off entries alone is no change, and a removed node and a kind with no sign-off are never in the queue', () => {
    const baseGraph = graphOf(v, base());
    const node = ownerNode(v, 'same');
    const person = { name: BOB.name, email: BOB.email };
    const now = [
      { ...node, [n.sign]: [buildSignoffEntry(v.profile, node, ALICE, DATE)], returns: [buildReturnEntry(v.profile, node, person, DATE, 'Too vague.')] },
      ownerNode(v, 'edited'),
      ownerNode(v, 'cond'),
      { ...plainNode(v), extra: 'A changed field of a kind with no sign-off.' },
    ];
    const model = modelOf(v, now);
    const diff = graphDiff(baseGraph, graphOf(v, now), v.profile);
    expect(diff.nodes.same).toBe('changed');
    expect(diff.nodes.removed).toBe('removed');
    expect(reviewFieldChanges(model.profile, diff, 'same')).toEqual([]);
    expect(reviewQueue(model, diff).changed).toEqual([]);
    expect(reviewQueue({ ...model, nodes: [...model.nodes, { ...model.nodes[0], id: 'removed', removed: true }] }, diff).changed).toEqual([]);
  });

  it('queue: lists a node with an out-of-date sign-off, and no node with 1 current entry or no entry', () => {
    const model = modelOf(v, [signed(v, 'ok'), outdated(v, 'late'), ownerNode(v, 'none'), plainNode(v)]);
    expect(reviewQueue(model).outdated).toEqual(['late']);
    const node = ownerNode(v, 'mixed');
    const mixed = modelOf(v, [{ ...node, [n.sign]: [buildSignoffEntry(v.profile, { ...node, [n.statement]: 'Old.' }, ALICE, DATE), buildSignoffEntry(v.profile, node, BOB, DATE)] }]);
    expect(reviewQueue(mixed).outdated).toEqual([]);
  });

  it('queue: lists the nodes with a review marker, from the code of the profile or the default code, and none for another code or without a marker', () => {
    const m = markerOf(v);
    const model = modelOf(v, [ownerNode(v, 'guessed', { [m.field]: m.review }), ownerNode(v, 'read', { [m.field]: 'read' }), ownerNode(v, 'plain'), { ...plainNode(v), [m.field]: m.review }]);
    expect(reviewMarkers(model.profile)).toEqual([m.review]);
    expect(reviewQueue(model).inferred).toEqual(['guessed']);
    // A profile with no marker has no review marker.
    const without = modelOf({ ...v, profile: { ...v.profile, provenance: undefined } } as SignoffVariant, [ownerNode(v, 'guessed', { [m.field]: m.review })]);
    expect(reviewMarkers(without.profile)).toEqual([]);
    expect(reviewQueue(without).inferred).toEqual([]);
    // The default code needs a vocabulary that has it.
    const noDefault = modelOf({ ...v, profile: { ...v.profile, signoff: { ...v.profile.signoff, reviewMarkers: undefined }, vocabularies: { [v.profile.provenance!.marker!.vocabulary]: { concepts: [{ code: 'read', label: 'Read' }] } } } } as unknown as SignoffVariant, [ownerNode(v, 'x')]);
    expect(reviewMarkers(noDefault.profile)).toEqual([]);
  });

  it('queue: counts each group, and gives no changed node without a diff', () => {
    const m = markerOf(v);
    const baseGraph = graphOf(v, [ownerNode(v, 'late')]);
    const now = [outdated(v, 'late'), ownerNode(v, 'guessed', { [m.field]: m.review }), ownerNode(v, 'added')];
    const model: Model = modelOf(v, now);
    const diff = graphDiff(baseGraph, graphOf(v, now), v.profile);
    expect(queueCounts(reviewQueue(model, diff))).toEqual({ changed: 3, outdated: 1, inferred: 1 });
    expect(queueCounts(reviewQueue(model))).toEqual({ changed: 0, outdated: 1, inferred: 1 });
  });

  it('profile: a review marker needs the marker, a code of its vocabulary and no code twice', () => {
    const problems = (extra: (id: string) => Record<string, unknown>) => {
      const own = signoffVariants((id) => ({ ...withMarker(id), ...extra(id) }))[v.label === 'alpha' ? 0 : 1];
      return profileSignoffProblems(modelOf(own, [ownerNode(own, 'x')]).profile);
    };
    const signoffOf = (id: string, list: string[]) => ({ signoff: { ...(id === 'alpha' ? { kinds: ['requirement'], field: 'signoffs' } : { kinds: ['story'], field: 'approvals', entry: { name: 'who', email: 'mail', date: 'on', fingerprint: 'print' } }), reviewMarkers: list } });
    expect(problems((id) => signoffOf(id, [markerOf(v).review]))).toEqual([]);
    expect(problems((id) => signoffOf(id, ['nope']))).toEqual([expect.stringMatching(/reviewMarkers names the code "nope", which is not a code of the vocabulary/)]);
    expect(problems((id) => signoffOf(id, [markerOf(v).review, markerOf(v).review]))).toEqual([expect.stringMatching(/names the code ".*" twice/)]);
    expect(problems((id) => ({ ...signoffOf(id, ['x']), provenance: undefined }))).toEqual([expect.stringMatching(/needs provenance.marker/)]);
  });
});

describe('req-signoff-commit: the bar', () => {
  const item = (node: string, action: 'signoff' | 'return', over: Partial<SignoffPendingItem> = {}): SignoffPendingItem => ({ node, action, name: 'Alice', email: 'a@example.org', time: DATE, fingerprint: 'f', file: `${node}.yaml`, clean: true, ...over });
  const payload: SignoffPayload = {
    person: { name: 'Alice', email: 'a@example.org' },
    graphs: [
      { id: 'one', label: 'One', pending: [item('a', 'signoff'), item('b', 'return', { comment: 'Too vague.' })], changed: ['a', 'c'] },
      { id: 'two', label: 'Two', pending: [item('d', 'signoff')], changed: ['e', 'f'] },
    ],
  };

  it('bar: counts the pending sign-offs, the returns and the other changed nodes, and leaves out a changed node that has a pending decision', () => {
    const lists = barLists(payload);
    expect(lists.signoffs.map((d) => `${d.graph}:${d.item.node}`)).toEqual(['one:a', 'two:d']);
    expect(lists.returns.map((d) => `${d.graph}:${d.item.node}`)).toEqual(['one:b']);
    expect(lists.others).toEqual([{ graph: 'one', node: 'c' }, { graph: 'two', node: 'e' }, { graph: 'two', node: 'f' }]);
    expect(pendingCount(payload)).toBe(3);
    expect(barLists(null)).toEqual({ signoffs: [], returns: [], states: [], others: [] });
    expect(pendingCount(undefined)).toBe(0);
  });

  it('decision: names why a node takes no decision, which are no identity, a graph error and a node file with changes, and gives none for a clean node', () => {
    expect(decisionBlock(payload, 'one', 'z')).toBeUndefined();
    expect(decisionBlock(payload, 'one', 'c', 'graph/c.yaml')).toBe('The file "graph/c.yaml" of this node has changes that are not committed, so the node takes no decision. Commit or discard the changes first.');
    expect(decisionBlock({ ...payload, person: undefined, personError: 'Set user.name.' }, 'one', 'z')).toBe('Set user.name.');
    expect(decisionBlock({ ...payload, person: undefined }, 'one', 'z')).toMatch(/git config user.name/);
    expect(decisionBlock({ person: payload.person, graphs: [{ id: 'one', label: 'One', pending: [], changed: [], error: 'The graph is broken.' }] }, 'one', 'z')).toBe('The graph is broken.');
    expect(decisionBlock(payload, 'three', 'z')).toBe('The server gives no sign-off for this graph.');
    expect(decisionBlock(null, 'one', 'z')).toBe('The server gave no sign-off data.');
    const problem = { ...payload, graphs: [{ id: 'one', label: 'One', pending: [item('a', 'signoff', { clean: false, problem: 'The file "a.yaml" changed.' })], changed: [] }] };
    expect(decisionBlock(problem, 'one', 'a')).toBe('The file "a.yaml" changed.');
  });
});
