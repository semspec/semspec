// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Layout of the canvas: a layered layout from dagre, and a placement of new nodes next to the
// node they come from, so a walk keeps its orientation.
import { Core, type VEdge } from './core';
import { SIZE, layeredLayout, type Mode, type Pos, type Size } from './layered';

export { SIZE };
export type { Mode, Pos, Size };

// A layered layout from left to right: the hierarchy reads from the left. An edge that the profile
// marks `down` runs from the general node to the specific node. The others follow the edge itself.
export function layered(ids: string[], edges: VEdge[], mode: Mode): Map<string, Pos> {
  return layeredLayout(ids, edges, mode, Core.DOWN_EDGES);
}

function overlaps(a: Pos, b: Pos, size: Size): boolean {
  return Math.abs(a.x - b.x) < size.w + 12 && Math.abs(a.y - b.y) < size.h + 8;
}

// Places new nodes beside their source: to the right of it, or to the left when the source
// points at the new node. A new node never lands on a node that is already placed.
export function placeNear(
  placed: Map<string, Pos>,
  source: string,
  added: { id: string; left: boolean }[],
  mode: Mode,
): Map<string, Pos> {
  const size = SIZE[mode];
  const next = new Map(placed);
  const origin = placed.get(source) ?? { x: 0, y: 0 };
  const gapX = size.w + (mode === 'cards' ? 90 : 110);
  const stepY = size.h + (mode === 'cards' ? 28 : 18);
  const sides = { right: 0, left: 0 };
  added.forEach(({ id, left }) => {
    const side = left ? 'left' : 'right';
    const x = origin.x + (left ? -gapX : gapX);
    let slot = sides[side]++;
    for (let tries = 0; tries < 400; tries++) {
      // Slots alternate below and above the source row: 0, +1, -1, +2, -2 ...
      const offset = slot === 0 ? 0 : Math.ceil(slot / 2) * (slot % 2 ? 1 : -1);
      const candidate = { x, y: origin.y + offset * stepY };
      let free = true;
      next.forEach((p) => {
        if (free && overlaps(p, candidate, size)) free = false;
      });
      if (free) {
        next.set(id, candidate);
        return;
      }
      slot++;
      sides[side] = slot + 1;
    }
    next.set(id, { x, y: origin.y });
  });
  return next;
}
