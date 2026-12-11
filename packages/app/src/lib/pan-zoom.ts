// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The pure logic of a pan and zoom view. It has no framework dependency.
// A view maps the content to the viewport with: screen = content * scale + (x, y).

export interface View {
  x: number;
  y: number;
  scale: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
export const FIT_PADDING = 16;

// Keeps the scale in the range from min to max.
export function clampScale(scale: number, min = MIN_SCALE, max = MAX_SCALE): number {
  return Math.min(max, Math.max(min, scale));
}

// Fits the content into the viewport and centres it. A small content does not grow: the scale stays at 1 or less.
// A huge content gets a scale below the minimum, so the whole content shows.
export function fit(content: Size, viewport: Size, padding = FIT_PADDING): View {
  if (!(content.width > 0) || !(content.height > 0) || !(viewport.width > 0) || !(viewport.height > 0)) return { x: 0, y: 0, scale: 1 };
  const room = { width: Math.max(1, viewport.width - 2 * padding), height: Math.max(1, viewport.height - 2 * padding) };
  const scale = Math.min(1, room.width / content.width, room.height / content.height);
  return { x: (viewport.width - content.width * scale) / 2, y: (viewport.height - content.height * scale) / 2, scale };
}

// The lowest scale of a manual zoom after a fit. It is the minimum scale, or the fitted scale when that is lower, so the first zoom does not jump.
export function lowerBound(fitted: number, min = MIN_SCALE): number {
  return Math.min(fitted, min);
}

// Zooms by a factor. The content under the point stays under the point.
export function zoomAt(view: View, factor: number, point: Point, min = MIN_SCALE, max = MAX_SCALE): View {
  const scale = clampScale(view.scale * factor, min, max);
  const ratio = scale / view.scale;
  return { x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio, scale };
}

// Moves the view by a delta in screen units.
export function panBy(view: View, dx: number, dy: number): View {
  return { x: view.x + dx, y: view.y + dy, scale: view.scale };
}

// One step of a pinch of 2 fingers. The scale changes by the ratio of the distances.
// The content under the old midpoint moves to the new midpoint, so the view zooms about the midpoint and pans with it.
export function pinchStep(view: View, old: readonly [Point, Point], now: readonly [Point, Point], min = MIN_SCALE, max = MAX_SCALE): View {
  const before = Math.hypot(old[0].x - old[1].x, old[0].y - old[1].y);
  const after = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
  const factor = before > 0 && after > 0 ? after / before : 1;
  const scale = clampScale(view.scale * factor, min, max);
  const from = { x: (old[0].x + old[1].x) / 2, y: (old[0].y + old[1].y) / 2 };
  const to = { x: (now[0].x + now[1].x) / 2, y: (now[0].y + now[1].y) / 2 };
  const content = { x: (from.x - view.x) / view.scale, y: (from.y - view.y) / view.scale };
  return { x: to.x - content.x * scale, y: to.y - content.y * scale, scale };
}

// The CSS transform of a view. The transform origin is the top left corner.
export function toTransform(view: View): string {
  return `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
}
