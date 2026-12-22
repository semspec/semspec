// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The 3 layouts of the canvas as 1 pure function over a plain job. The Web Worker and the main thread
// fallback both call it. A job holds no function, so it crosses the worker boundary.
import { layeredLayout, type LayoutEdge, type Mode, type Pos } from './layered';
import { forceLayout, grouped, type GroupBy, type LayoutName } from './layouts';
import type { VEdge } from './core';

// A group rule that a message can carry: an edge kind, or the parents rule of each node.
export type WireBy = string | { parents: [string, string[][]][] };

export interface LayoutJob {
  layout: LayoutName;
  ids: string[];
  edges: LayoutEdge[];
  mode: Mode;
  // The edge kinds that run from the general node to the specific node.
  down: string[];
  // The nesting of the grouped layout.
  by?: WireBy;
}

// Turns a group rule into a value that a message can carry. The parents rule is read for each node.
export function wireBy(by: GroupBy | undefined, ids: string[]): WireBy | undefined {
  if (by === undefined || typeof by === 'string') return by;
  return { parents: ids.map((id) => [id, by.parents(id)] as [string, string[][]]) };
}

function groupByOf(by: WireBy): GroupBy {
  if (typeof by === 'string') return by;
  const rules = new Map(by.parents);
  return { parents: (id) => rules.get(id) ?? [] };
}

export function runLayout(job: LayoutJob): Map<string, Pos> {
  const down = new Set(job.down);
  if (job.layout === 'grouped' && job.by !== undefined) return grouped(job.ids, job.edges as VEdge[], job.mode, groupByOf(job.by), down);
  if (job.layout === 'force') return forceLayout(job.ids, job.edges as VEdge[], job.mode);
  return layeredLayout(job.ids, job.edges, job.mode, down);
}
