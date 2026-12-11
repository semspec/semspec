// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the worker of the layered layout: it answers a request with the positions of the pure layout function.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { layeredLayout } from '../packages/app/src/lib/layered';
import { forceLayout, grouped } from '../packages/app/src/lib/layouts';
import { wireBy } from '../packages/app/src/lib/layout-run';

const send = vi.fn();
(globalThis as unknown as { self: object }).self = { postMessage: send, onmessage: null };

// The worker module sets `onmessage` of the scope when it loads, so it loads once after the fake scope exists. Each case starts with a clean spy.
beforeAll(async () => {
  await import('../packages/app/src/lib/layout.worker');
});
beforeEach(() => send.mockClear());

describe('req-large-graph, background-layout: the worker', () => {
  it('answers a request with the positions of the layout function', () => {
    const scope = (globalThis as unknown as { self: { onmessage: (e: { data: unknown }) => void } }).self;
    const ids = ['a', 'b', 'c', 'd'];
    const edges = [
      { s: 'a', t: 'b', k: 'child' },
      { s: 'c', t: 'a', k: 'owner' },
      { s: 'a', t: 'd', k: 'child' },
    ];
    scope.onmessage({ data: { id: 7, layout: 'layered', ids, edges, mode: 'graph', down: ['owner'] } });
    const reply = send.mock.calls[0][0] as { id: number; positions: [string, number, number][] };
    expect(reply.id).toBe(7);
    const expected = layeredLayout(ids, edges, 'graph', new Set(['owner']));
    expect(new Map(reply.positions.map(([id, x, y]) => [id, { x, y }]))).toEqual(expected);
  });

  it('answers with the number of the request and an error text when the layout fails', async () => {
    const scope = (globalThis as unknown as { self: { onmessage: (e: { data: unknown }) => void } }).self;
    send.mockClear();
    scope.onmessage({ data: { id: 8, layout: 'layered', ids: ['a'], edges: [], mode: 'nope', down: [] } });
    expect(send.mock.calls[0][0]).toMatchObject({ id: 8, error: expect.any(String) });
  });

  it('answers a grouped request with the grouped layout, with the parents rule that the request carries', () => {
    const scope = (globalThis as unknown as { self: { onmessage: (e: { data: unknown }) => void } }).self;
    send.mockClear();
    const ids = ['p', 'a', 'b', 'c'];
    const edges = [
      { s: 'a', t: 'p', k: 'in' },
      { s: 'b', t: 'p', k: 'in' },
      { s: 'a', t: 'b', k: 'next' },
      { s: 'c', t: 'a', k: 'next' },
    ];
    const rule = [['in']];
    const by = { parents: (id: string) => (id === 'p' ? [] : rule) };
    scope.onmessage({ data: { id: 9, layout: 'grouped', ids, edges, mode: 'graph', down: ['in'], by: wireBy(by, ids) } });
    const reply = send.mock.calls[0][0] as { id: number; positions: [string, number, number][] };
    expect(reply.id).toBe(9);
    expect(new Map(reply.positions.map(([id, x, y]) => [id, { x, y }]))).toEqual(grouped(ids, edges as never, 'graph', by, new Set(['in'])));
  });

  it('answers a force request with the force layout', () => {
    const scope = (globalThis as unknown as { self: { onmessage: (e: { data: unknown }) => void } }).self;
    send.mockClear();
    const ids = ['a', 'b', 'c'];
    const edges = [
      { s: 'a', t: 'b', k: 'x' },
      { s: 'b', t: 'c', k: 'x' },
    ];
    scope.onmessage({ data: { id: 10, layout: 'force', ids, edges, mode: 'cards', down: [] } });
    const reply = send.mock.calls[0][0] as { id: number; positions: [string, number, number][] };
    expect(new Map(reply.positions.map(([id, x, y]) => [id, { x, y }]))).toEqual(forceLayout(ids, edges as never, 'cards'));
  });
});
