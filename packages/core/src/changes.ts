// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The Changes mode of the page: the values of the change, the check of a base name and the model with the change of each node.
// This module does no I/O. The command line package computes the diff. The page reads it.
import type { GraphDiff, Model, NodeChange, VEdge, VNode } from './types.js';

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
