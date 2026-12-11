// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The layered layout from dagre, as a pure function. It needs no profile and no DOM, so the page runs it
// in a Web Worker and, when no worker is available, on the main thread.
import * as dagre from '@dagrejs/dagre';

export type Mode = 'graph' | 'cards';
export interface Pos {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}

// The part of an edge that the layout reads.
export interface LayoutEdge {
  s: string;
  t: string;
  k: string;
}

// The size of a node of each mode. The layout and the placement use it to keep nodes apart.
export const SIZE: Record<Mode, Size> = {
  graph: { w: 230, h: 40 },
  cards: { w: 232, h: 120 },
};

// Lays out the nodes from left to right. An edge of a kind in `down` runs from the general node to the specific node.
// The others follow the edge itself.
export function layeredLayout(ids: string[], edges: LayoutEdge[], mode: Mode, down: ReadonlySet<string>): Map<string, Pos> {
  const size = SIZE[mode];
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: mode === 'cards' ? 28 : 18, ranksep: mode === 'cards' ? 90 : 110, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  ids.forEach((id) => g.setNode(id, { width: size.w, height: size.h }));
  edges.forEach((e) => {
    if (!g.hasNode(e.s) || !g.hasNode(e.t)) return;
    if (down.has(e.k)) g.setEdge(e.t, e.s);
    else g.setEdge(e.s, e.t);
  });
  dagre.layout(g);
  const out = new Map<string, Pos>();
  ids.forEach((id) => {
    const n = g.node(id);
    out.set(id, { x: n.x - size.w / 2, y: n.y - size.h / 2 });
  });
  return out;
}
