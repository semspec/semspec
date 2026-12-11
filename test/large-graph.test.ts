// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the speed of the filters on a large invented graph, and of the caches that make them fast.
// The generator in test/helpers/large-graph.ts builds the graph for 2 profiles, so a hard-coded term fails a test.
import { describe, expect, it } from 'vitest';
import { applyFilters, buildIndex, facetCounts, fieldValues, type Filters } from '@semspec/core';
import { cachedFieldValues } from '../packages/core/src/carriers';
import { LARGE_PROFILES, largeGraph, seeded } from './helpers/large-graph';

const filters = (extra: Partial<Filters>): Filters => ({ q: '', kinds: [], lifecycles: [], deliveries: [], modules: [], statuses: [], ...extra });
const median = (list: number[]) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];

describe.each(LARGE_PROFILES)('a graph of 5000 nodes of the %s profile', (name) => {
  const large = largeGraph(name, 5000, 7);
  const index = buildIndex(large.model);
  const ids = large.model.nodes.map((n) => n.id);
  const lowKind = large.model.profile.kinds.find((k) => k.role === 'hierarchy' && k.parents?.length && large.model.nodes.filter((n) => n.kind === k.id).length > 1000)!.id;
  const tagField = large.model.profile.fieldFilters![0].field;

  it('is generated again with the same seed and has 5000 nodes', () => {
    const again = largeGraph(name, 5000, 7);
    expect(large.model.nodes.length).toBe(5000);
    expect(again.model.nodes.map((n) => n.id)).toEqual(ids);
    expect(JSON.stringify(again.graph)).toBe(JSON.stringify(large.graph));
    expect(large.model.nodes.some((n) => n.kind !== lowKind)).toBe(true);
  });

  // The budget of the condition `budget`.
  it('filters by a search text and a kind, and counts 1 facet, in less than 100 ms', () => {
    const words = large.words;
    const once = (i: number) => {
      const f = filters({ q: words[i % words.length], kinds: [lowKind] });
      const start = performance.now();
      const hits = applyFilters(index, ids, f);
      const counts = facetCounts(index, ids, f, `field:${tagField}`);
      const time = performance.now() - start;
      expect(hits.length).toBeGreaterThan(0);
      expect(counts.size).toBeGreaterThan(0);
      return time;
    };
    // The first run fills the caches of the index. A search text that is new in each run still ranks the nodes again.
    once(0);
    const times = [1, 2, 3, 4, 5].map(once);
    expect(median(times)).toBeLessThan(100);
  });

  // The conditions `cached-carriers` and `open-facet-counts`.
  it('reads the values of a node from the cache of the index', () => {
    const id = ids.find((x) => index.byId.get(x)!.kind === lowKind)!;
    const first = cachedFieldValues(index, tagField, id);
    expect(first.size).toBeGreaterThan(0);
    expect(cachedFieldValues(index, tagField, id)).toBe(first);
  });

  it('hands out a new set from the public fieldValues, so a caller cannot change the cache', () => {
    const id = ids.find((x) => index.byId.get(x)!.kind === lowKind)!;
    const own = fieldValues(index, tagField, id);
    const before = [...own];
    own.add('changed by a caller');
    expect(fieldValues(index, tagField, id)).not.toBe(own);
    expect([...fieldValues(index, tagField, id)]).toEqual(before);
    expect(cachedFieldValues(index, tagField, id).has('changed by a caller')).toBe(false);
  });

  it('starts with empty caches on a rebuilt index', () => {
    const id = ids.find((x) => index.byId.get(x)!.kind === lowKind)!;
    const next = buildIndex(large.model);
    expect(cachedFieldValues(next, tagField, id)).not.toBe(cachedFieldValues(index, tagField, id));
    expect(fieldValues(next, tagField, id)).toEqual(fieldValues(index, tagField, id));
  });

  it('counts the same with and without the cache of the search', () => {
    const rnd = seeded(3);
    const f = filters({ q: large.words[Math.floor(rnd() * large.words.length)], kinds: [lowKind] });
    const counts = facetCounts(index, ids, f, 'kinds');
    // The counts of the kind facet leave the kind filter out, so they equal the kinds of the hits of the other filters.
    const hits = applyFilters(index, ids, { ...f, kinds: [] }, 'kinds');
    const byKind = new Map<string, number>();
    hits.forEach((id) => byKind.set(index.byId.get(id)!.kind, (byKind.get(index.byId.get(id)!.kind) ?? 0) + 1));
    expect(counts).toEqual(byKind);
    // A second call with the same text gives the same hits in the same order.
    expect(applyFilters(index, ids, f)).toEqual(applyFilters(index, ids, f));
  });
});
