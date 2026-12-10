// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The Changes mode of the page: the values of the change, the check of a base name and the model with the change of each node.
// This module does no I/O. The command line package computes the diff. The page reads it.
import type { GraphDiff, Index, Model, NodeChange, VEdge, VNode, Walk } from './types.js';
import { computeScope, neighbourIds } from './explore.js';

// The values of the Change filter, in the order of the legend. A node with no change is unchanged.
export const CHANGE_VALUES = ['new', 'changed', 'removed', 'unchanged'] as const;
export type ChangeValue = (typeof CHANGE_VALUES)[number];

export const CHANGE_LABEL: Record<ChangeValue, string> = { new: 'New', changed: 'Changed', removed: 'Removed', unchanged: 'Unchanged' };

// The reason why a text cannot be a base revision, or null. The command line and the page use the same rule.
export function baseProblem(revision: string): string | null {
  if (!revision.trim()) return 'The base revision is empty.';
  if (revision.startsWith('-') || /[\u0000-\u001f]/.test(revision)) return `The base revision "${revision}" is not valid.`;
  return null;
}

// The model with the change of each node. The result is a new model, and the input stays as it is.
// With `removed`, the nodes that the base has and the graph lacks join the model, with their base edges.
// A removed node keeps only the parents that the model has.
export function withChanges(model: Model, diff: GraphDiff | undefined, options: { removed: boolean }): Model {
  if (!diff) return model;
  const nodes: VNode[] = model.nodes.map((n) => {
    const change = diff.nodes[n.id];
    return change && change !== 'removed' ? { ...n, change } : n;
  });
  if (!options.removed || !diff.removed.length) return { ...model, nodes };
  const has = new Set(nodes.map((n) => n.id));
  const fresh = diff.removed.filter((n) => !has.has(n.id));
  const known = new Set([...has, ...fresh.map((n) => n.id)]);
  const keep = (ids: string[]) => ids.filter((id) => known.has(id));
  const gone: VNode[] = fresh.map((n) => ({ ...n, parents: keep(n.parents), up: keep(n.up), change: 'removed' as NodeChange, removed: true }));
  const edges: VEdge[] = diff.removedEdges.filter((e) => known.has(e.s) && known.has(e.t));
  return { ...model, nodes: [...nodes, ...gone], edges: [...model.edges, ...edges] };
}

// The number of nodes for each change, over all nodes of a diff. A node with no change is not counted.
export function changeTotals(diff: GraphDiff | undefined): Record<NodeChange, number> {
  const out: Record<NodeChange, number> = { new: 0, changed: 0, removed: 0 };
  for (const change of Object.values(diff?.nodes ?? {})) out[change]++;
  return out;
}

// The number of nodes for each change below a node. The nodes are those that a scope of the node covers, without the node itself, and each node counts once.
// The node own change is not in the count, because the tree row of the node shows it as a tag.
// A removed node counts when the model holds it, which is the case in the Changes mode.
export type NodeChangeCounts = Record<NodeChange, number>;
const belowCache = new WeakMap<Index, Map<string, NodeChangeCounts>>();
export function changesBelow(index: Index, id: string): NodeChangeCounts {
  let cache = belowCache.get(index);
  if (!cache) belowCache.set(index, (cache = new Map()));
  const hit = cache.get(id);
  if (hit) return hit;
  const out: NodeChangeCounts = { new: 0, changed: 0, removed: 0 };
  computeScope(index, { id }).ids.forEach((n) => {
    if (n === id) return;
    const change = index.byId.get(n)?.change;
    if (change) out[change]++;
  });
  cache.set(id, out);
  return out;
}

// The nodes of `ids` that have a change, as a walk with their direct neighbours. A neighbour with no change stays on the canvas as context.
export function changeWalk(index: Index, ids: Iterable<string>): Walk {
  const shown = new Set<string>();
  const intro = new Map<string, Set<string>>();
  const changed = Array.from(ids).filter((id) => index.byId.get(id)?.change);
  for (const id of changed) {
    shown.add(id);
    intro.set(id, new Set(['']));
  }
  for (const id of changed) {
    neighbourIds(index, id).forEach((o) => {
      if (shown.has(o)) return;
      shown.add(o);
      intro.set(o, new Set([id]));
    });
  }
  return { shown, intro };
}
