// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The carriers of a field and the values that a node takes from them, with caches in the index.
import type { Index, VNode } from './types.js';
import { filterValues } from './tagged.js';
import { treeKinds } from './profile.js';
import { neighbourIds } from './explore.js';

function carrierKinds(index: Index, field: string): Set<string> {
  const cached = index.carrierCache.get(field);
  if (cached) return cached;
  const kinds = new Set<string>();
  index.model.nodes.forEach((n) => n.d[field] !== undefined && kinds.add(n.kind));
  index.carrierCache.set(field, kinds);
  return kinds;
}

// The values of a carrier. A carrier with no value has the value ''.
export function ownValues(n: VNode, field: string, from?: 'keys'): string[] {
  const list = filterValues(n.d[field], from);
  return list.length ? list : [''];
}

export const fromOf = (index: Index, field: string) => index.profile.fieldFilters?.find((f) => f.field === field)?.from;

// The carrier caches live and die with the index, so a rebuilt index (a live reload) starts empty.
// Each cache holds the answer for 1 field and 1 node, so a filter change reads it and walks nothing.
interface CarrierCaches {
  above: Map<string, Map<string, string[]>>;
  below: Map<string, Map<string, string[]>>;
  values: Map<string, Map<string, ReadonlySet<string>>>;
}
const carrierCaches = new WeakMap<Index, CarrierCaches>();

function cachesOf(index: Index): CarrierCaches {
  let found = carrierCaches.get(index);
  if (!found) carrierCaches.set(index, (found = { above: new Map(), below: new Map(), values: new Map() }));
  return found;
}

// The entry of 1 field in a cache of a node.
function slot<T>(cache: Map<string, Map<string, T>>, field: string): Map<string, T> {
  let found = cache.get(field);
  if (!found) cache.set(field, (found = new Map()));
  return found;
}

function walkAbove(index: Index, id: string, field: string, seen: Set<string>): string[] {
  const n = index.byId.get(id);
  if (!n || seen.has(id)) return [];
  seen.add(id);
  if (carrierKinds(index, field).has(n.kind)) return [id];
  return n.up.flatMap((p) => walkAbove(index, p, field, seen));
}

// The nearest carriers above a node, through the scope parents. A carrier returns itself.
export function carriersAbove(index: Index, id: string, field: string): string[] {
  const cache = slot(cachesOf(index).above, field);
  let found = cache.get(id);
  if (!found) cache.set(id, (found = walkAbove(index, id, field, new Set())));
  return found;
}

function walkBelow(index: Index, id: string, field: string, out: Set<string>, seen: Set<string>): Set<string> {
  const n = index.byId.get(id);
  if (!n || seen.has(id)) return out;
  seen.add(id);
  if (carrierKinds(index, field).has(n.kind)) out.add(id);
  (index.scopeChildren.get(id) ?? []).forEach((c) => walkBelow(index, c, field, out, seen));
  return out;
}

// Every carrier at or below a node, through the scope children.
function carriersBelow(index: Index, id: string, field: string): string[] {
  const cache = slot(cachesOf(index).below, field);
  let found = cache.get(id);
  if (!found) cache.set(id, (found = Array.from(walkBelow(index, id, field, new Set(), new Set()))));
  return found;
}

export function treeNeighbours(index: Index, id: string): string[] {
  const tree = treeKinds(index.profile);
  return Array.from(neighbourIds(index, id)).filter((o) => tree.includes(index.byId.get(o)!.kind));
}

// The values of a field for a node, taken from the node or from its relatives.
// The index caches the result for each field and node. The caller must not change the set.
// The module is not part of the public exports: `fieldValues` of explore.ts hands out a copy.
export function cachedFieldValues(index: Index, field: string, id: string): ReadonlySet<string> {
  const cache = slot(cachesOf(index).values, field);
  const hit = cache.get(id);
  if (hit) return hit;
  const n = index.byId.get(id);
  const out = new Set<string>();
  if (!n) return out;
  const relatives = (x: string) => [...carriersAbove(index, x, field), ...carriersBelow(index, x, field)];
  let list = relatives(id);
  if (!list.length && !treeKinds(index.profile).includes(n.kind)) list = treeNeighbours(index, id).flatMap(relatives);
  list.forEach((c) => ownValues(index.byId.get(c)!, field, fromOf(index, field)).forEach((v) => out.add(v)));
  cache.set(id, out);
  return out;
}

