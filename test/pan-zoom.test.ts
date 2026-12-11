// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
import { describe, expect, it } from 'vitest';
import { MAX_SCALE, MIN_SCALE, clampScale, fit, lowerBound, panBy, pinchStep, toTransform, zoomAt } from '../packages/app/src/lib/pan-zoom';

describe('req-mermaid-views: pan and zoom logic', () => {
  it('clamps the scale to the range from 0.1 to 4', () => {
    expect(MIN_SCALE).toBe(0.1);
    expect(MAX_SCALE).toBe(4);
    expect(clampScale(0.01)).toBe(0.1);
    expect(clampScale(9)).toBe(4);
    expect(clampScale(1.5)).toBe(1.5);
  });

  it('fits a wide content into the viewport and centres it', () => {
    const v = fit({ width: 1652, height: 443 }, { width: 800, height: 600 }, 16);
    expect(v.scale).toBeCloseTo((800 - 32) / 1652, 10);
    expect(v.x).toBeCloseTo(16, 10);
    expect(v.y).toBeCloseTo((600 - 443 * v.scale) / 2, 10);
  });

  it('does not grow a small content, and centres it', () => {
    expect(fit({ width: 100, height: 50 }, { width: 800, height: 600 })).toEqual({ x: 350, y: 275, scale: 1 });
  });

  it('fits a huge content below the minimum scale so that the whole content shows', () => {
    const v = fit({ width: 10000, height: 100 }, { width: 800, height: 600 });
    expect(v.scale).toBeCloseTo(768 / 10000, 10);
    expect(v.scale).toBeLessThan(MIN_SCALE);
    expect(v.x).toBeCloseTo(16, 10);
  });

  it('lets a manual zoom go down to the fitted scale when that is below the minimum scale', () => {
    expect(lowerBound(0.0768)).toBe(0.0768);
    expect(lowerBound(0.5)).toBe(MIN_SCALE);
    const view = { x: 16, y: 100, scale: 0.0768 };
    expect(zoomAt(view, 0.5, { x: 400, y: 300 }, lowerBound(view.scale)).scale).toBe(0.0768);
    expect(zoomAt(view, 2, { x: 400, y: 300 }, lowerBound(view.scale)).scale).toBeCloseTo(0.1536, 10);
  });

  it('returns the identity view for an empty content or an empty viewport', () => {
    expect(fit({ width: 0, height: 10 }, { width: 800, height: 600 })).toEqual({ x: 0, y: 0, scale: 1 });
    expect(fit({ width: 10, height: 10 }, { width: 0, height: 0 })).toEqual({ x: 0, y: 0, scale: 1 });
  });

  it('zooms about a point so that the content under the point stays still', () => {
    const view = { x: 30, y: -20, scale: 0.5 };
    const point = { x: 200, y: 120 };
    const under = { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
    const next = zoomAt(view, 2, point);
    expect(next.scale).toBe(1);
    expect(next.x + under.x * next.scale).toBeCloseTo(point.x, 10);
    expect(next.y + under.y * next.scale).toBeCloseTo(point.y, 10);
  });

  it('stops the zoom at the limits and keeps the point still there too', () => {
    const view = { x: 10, y: 10, scale: 3 };
    const point = { x: 50, y: 70 };
    const next = zoomAt(view, 10, point);
    expect(next.scale).toBe(4);
    expect(next.x + ((point.x - view.x) / view.scale) * next.scale).toBeCloseTo(point.x, 10);
    expect(zoomAt({ x: 0, y: 0, scale: 0.1 }, 0.5, point).scale).toBe(0.1);
  });

  it('pans by a delta and keeps the scale', () => {
    expect(panBy({ x: 1, y: 2, scale: 0.7 }, 10, -5)).toEqual({ x: 11, y: -3, scale: 0.7 });
  });

  it('writes the view as a CSS transform', () => {
    expect(toTransform({ x: 5, y: 6, scale: 2 })).toBe('translate(5px, 6px) scale(2)');
  });

  it('zooms by the ratio of the distances and moves with the midpoint in a pinch of 2 fingers', () => {
    const view = { x: 20, y: 10, scale: 0.5 };
    const old = [{ x: 100, y: 100 }, { x: 200, y: 100 }] as const;
    const now = [{ x: 90, y: 130 }, { x: 290, y: 130 }] as const;
    const next = pinchStep(view, old, now);
    expect(next.scale).toBeCloseTo(1, 10);
    // The content under the old midpoint is under the new midpoint.
    const under = { x: (150 - view.x) / view.scale, y: (100 - view.y) / view.scale };
    expect(next.x + under.x * next.scale).toBeCloseTo(190, 8);
    expect(next.y + under.y * next.scale).toBeCloseTo(130, 8);
  });

  it('keeps the scale in the limits and ignores a pinch of 2 fingers at the same point', () => {
    const p = { x: 5, y: 5 };
    expect(pinchStep({ x: 0, y: 0, scale: 3 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 0, y: 0 }, { x: 1000, y: 0 }]).scale).toBe(4);
    expect(pinchStep({ x: 3, y: 4, scale: 2 }, [p, p], [p, p])).toEqual({ x: 3, y: 4, scale: 2 });
  });
});
