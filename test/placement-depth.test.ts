// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the placement of a kind with `placedUnder` at any depth. Each test runs on 2 profiles with other kind names and other field names.
import { describe, expect, it } from 'vitest';
import { buildModel, type Profile } from '@semspec/core';

interface Names {
  top: string;
  mid: string;
  low: string;
  topField: string;
  midField: string;
  lowField: string;
}

const color = { light: '#1971c2', dark: '#74c0fc' };

// A profile with 3 hierarchy kinds. The lowest kind has `placedUnder` with the top kind.
function profileOf(n: Names): Profile {
  return {
    project: `Placement ${n.top}`,
    source: { nodes: 'nodes', id: 'id', kind: 'kind' },
    fields: { title: ['title'], statement: ['text'] },
    lifecycle: { field: 'state', fallback: 'live' },
    kinds: [
      { id: n.top, label: 'Top', plural: 'tops', role: 'hierarchy', color, chips: [] },
      { id: n.mid, label: 'Mid', plural: 'mids', role: 'hierarchy', parents: [[n.topField]], color, chips: [] },
      { id: n.low, label: 'Low', plural: 'lows', role: 'hierarchy', parents: [[n.midField, n.topField], [n.lowField]], placedUnder: n.top, color, chips: [] },
    ],
    edges: {
      [n.topField]: { labels: ['In', 'Holds'], down: true },
      [n.midField]: { labels: ['In', 'Holds'], down: true },
      [n.lowField]: { labels: ['After', 'Before'], down: true },
    },
  } as unknown as Profile;
}

const NAMES: Names[] = [
  { top: 'product', mid: 'feature', low: 'capability', topField: 'products', midField: 'features', lowField: 'follows' },
  { top: 'zone', mid: 'cell', low: 'device', topField: 'zones', midField: 'cells', lowField: 'behind' },
];

const unplacedOf = (n: Names, nodes: Record<string, unknown>[]) => buildModel({ nodes }, profileOf(n)).unplaced.slice().sort();

describe.each(NAMES)('placement at any depth with $top, $mid and $low', (n) => {
  it('places a node when a node of the named kind is above it at any depth', () => {
    const nodes = [
      { id: 't1', kind: n.top, title: 'Top' },
      { id: 'm1', kind: n.mid, title: 'Mid', [n.topField]: ['t1'] },
      { id: 'l-direct', kind: n.low, title: 'Low direct', [n.topField]: ['t1'] },
      { id: 'l-deep', kind: n.low, title: 'Low deep', [n.midField]: ['m1'] },
      { id: 'l-after', kind: n.low, title: 'Low after', [n.lowField]: ['l-deep'] },
      { id: 'l-after-after', kind: n.low, title: 'Low after after', [n.lowField]: ['l-after'] },
    ];
    expect(unplacedOf(n, nodes)).toEqual([]);
  });

  it('reports a node with no node of the named kind above it', () => {
    const nodes = [
      { id: 't1', kind: n.top, title: 'Top' },
      { id: 'm-loose', kind: n.mid, title: 'Mid with no top' },
      { id: 'l-under-loose', kind: n.low, title: 'Low under a loose mid', [n.midField]: ['m-loose'] },
      { id: 'l-alone', kind: n.low, title: 'Low alone' },
      { id: 'l-after-alone', kind: n.low, title: 'Low after a low alone', [n.lowField]: ['l-alone'] },
    ];
    expect(unplacedOf(n, nodes)).toEqual(['l-after-alone', 'l-alone', 'l-under-loose']);
  });

  it('ends on a cycle of parents and reports its nodes', () => {
    const cycle = [
      { id: 'a', kind: n.low, title: 'A', [n.lowField]: ['b'] },
      { id: 'b', kind: n.low, title: 'B', [n.lowField]: ['c'] },
      { id: 'c', kind: n.low, title: 'C', [n.lowField]: ['a'] },
      { id: 'self', kind: n.low, title: 'Self', [n.lowField]: ['self'] },
      { id: 'tail', kind: n.low, title: 'Tail of the cycle', [n.lowField]: ['a'] },
    ];
    expect(unplacedOf(n, cycle)).toEqual(['a', 'b', 'c', 'self', 'tail']);
  });
});
