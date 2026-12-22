// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the layout in the Web Worker. A fake worker holds each request until the test answers it. The tests check the loader,
// the input while the layout runs, the drop of a result for an earlier set of nodes, and the layout on the main thread when the worker fails.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import type { WorkspaceData } from '@semspec/core';
import { runLayout } from '@/lib/layout-run';
import * as layouts from '@/lib/layouts';
import { resetLayoutClient, type LayoutRequest } from '@/lib/layout-client';
import { EMPTY_FILTERS, patchGraph, useAppStore } from '@/lib/store';
import { largeGraph } from './../helpers/large-graph';
import { fixtureModel, installStorage, renderWorkspace, settle, wait } from './harness';

const fake = vi.hoisted(() => {
  class FakeWorker {
    static all: FakeWorker[] = [];
    static fail = false;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    requests: LayoutRequestShape[] = [];
    terminated = false;
    constructor() {
      if (FakeWorker.fail) throw new Error('A worker is not allowed here.');
      FakeWorker.all.push(this);
    }
    postMessage(request: LayoutRequestShape) {
      this.requests.push(request);
    }
    terminate() {
      this.terminated = true;
    }
  }
  type LayoutRequestShape = { id: number; layout: 'layered' | 'grouped' | 'force'; ids: string[]; edges: { s: string; t: string; k: string }[]; mode: 'graph' | 'cards'; down: string[]; by?: string | { parents: [string, string[][]][] } };
  return { FakeWorker };
});
const { FakeWorker } = fake;

vi.mock('@/lib/layout.worker?worker&inline', () => ({ default: fake.FakeWorker }));

// The spy counts every job that the layout function runs, in the worker double or on the main thread.
vi.mock('@/lib/layout-run', async (original) => {
  const module = await original<typeof import('@/lib/layout-run')>();
  return { ...module, runLayout: vi.fn(module.runLayout) };
});

// The spies count the layouts that run on the main thread.
vi.mock('@/lib/layouts', async (original) => {
  const module = await original<typeof import('@/lib/layouts')>();
  return { ...module, grouped: vi.fn(module.grouped), forceLayout: vi.fn(module.forceLayout) };
});

// The reply of the worker to a request.
function answer(worker: InstanceType<typeof FakeWorker>, request: LayoutRequest) {
  const map = runLayout(request);
  worker.onmessage?.({ data: { id: request.id, positions: Array.from(map, ([id, p]) => [id, p.x, p.y]) } });
}

function workspace(count: number): WorkspaceData {
  const { model } = largeGraph('safety', count, 9);
  return { title: 'Large', graphs: [{ id: 'safety', label: model.profile.project, model }] };
}

const drawn = () => [...document.querySelectorAll('.react-flow__node')].map((n) => n.getAttribute('data-id')!);

beforeEach(() => {
  installStorage();
  FakeWorker.all.length = 0;
  FakeWorker.fail = false;
  vi.mocked(runLayout).mockClear();
  vi.mocked(layouts.grouped).mockClear();
  vi.mocked(layouts.forceLayout).mockClear();
  vi.stubGlobal('Worker', FakeWorker);
  resetLayoutClient();
});
afterEach(() => {
  resetLayoutClient();
  vi.unstubAllGlobals();
});

describe('req-large-graph, background-layout', () => {
  it('runs the layout in the worker, shows a loader after 150 ms, and keeps the page open to input', async () => {
    renderWorkspace(workspace(120));
    act(() => patchGraph('safety', { scope: { type: 'all' } }));
    await wait(100);
    const worker = FakeWorker.all[0];
    expect(worker.requests).toHaveLength(1);
    expect(worker.requests[0].ids).toHaveLength(120);
    // Under 150 ms no loader shows, so a fast change shows no flash.
    expect(screen.queryByRole('status', { name: /Laying out/ })).toBeNull();
    await wait(100);
    expect(screen.getByRole('status', { name: 'Laying out 120 nodes' })).toBeTruthy();
    expect(drawn()).toHaveLength(0);

    // The tree and the search box answer while the layout runs.
    const input = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
    fireEvent.change(input('Find in the tree'), { target: { value: 'abc' } });
    expect(input('Find in the tree').value).toBe('abc');
    fireEvent.change(input('Search id, title and statement'), { target: { value: 'x' } });
    expect(input('Search id, title and statement').value).toBe('x');
    fireEvent.change(input('Search id, title and statement'), { target: { value: '' } });
    fireEvent.change(input('Find in the tree'), { target: { value: '' } });
    expect(screen.getByRole('status', { name: 'Laying out 120 nodes' })).toBeTruthy();

    // The changes of the search sent new requests. The last one holds the 120 nodes.
    await wait(100);
    const latest = FakeWorker.all[FakeWorker.all.length - 1];
    await act(async () => answer(latest, latest.requests[latest.requests.length - 1]));
    await settle();
    expect(drawn()).toHaveLength(120);
    expect(screen.queryByRole('status', { name: /Laying out/ })).toBeNull();
  });

  it('drops the result for an earlier set of nodes', async () => {
    const data = workspace(120);
    renderWorkspace(data);
    act(() => patchGraph('safety', { scope: { type: 'all' } }));
    await wait(50);
    const first = FakeWorker.all[0];
    const early = first.requests[0];
    // A filter change replaces the set of nodes. The worker restarts and gets the new request.
    const kind = data.graphs[0].model.nodes.find((n) => n.kind === 'goal')!.kind;
    act(() => patchGraph('safety', { filters: { ...EMPTY_FILTERS, kinds: [kind] } }));
    await wait(50);
    const second = FakeWorker.all[1];
    expect(first.terminated).toBe(true);
    const late = second.requests[0];
    expect(late.ids.length).toBeLessThan(early.ids.length);
    expect(late.id).toBeGreaterThan(early.id);
    await act(async () => answer(second, late));
    await settle();
    expect(drawn().sort()).toEqual(late.ids.slice().sort());
    // A late answer of the first request changes nothing.
    await act(async () => answer(first, early));
    await settle();
    expect(drawn().sort()).toEqual(late.ids.slice().sort());
  });

  it('lays out on the main thread when the worker cannot start', async () => {
    FakeWorker.fail = true;
    renderWorkspace(workspace(60));
    act(() => patchGraph('safety', { scope: { type: 'all' } }));
    await wait(100);
    await settle();
    expect(drawn()).toHaveLength(60);
    expect(FakeWorker.all).toHaveLength(0);
  });

  it('lays out on the main thread when the worker fails while it runs', async () => {
    renderWorkspace(workspace(60));
    act(() => patchGraph('safety', { scope: { type: 'all' } }));
    await wait(50);
    const worker = FakeWorker.all[0];
    await act(async () => worker.onerror?.());
    await wait(100);
    await settle();
    expect(drawn()).toHaveLength(60);
  });

  // The product fixture has a profile with nesting, so its default layout is the grouped layout.
  it('runs the grouped layout in the worker and lays out nothing on the main thread meanwhile', async () => {
    const model = fixtureModel('product');
    renderWorkspace({ title: 'Nested', graphs: [{ id: 'product', label: model.profile.project, model }] });
    act(() => patchGraph('product', { scope: { type: 'all' } }));
    await wait(100);
    const worker = FakeWorker.all[0];
    expect(worker.requests).toHaveLength(1);
    expect(worker.requests[0].layout).toBe('grouped');
    expect(worker.requests[0].by).toBeDefined();
    await wait(100);
    expect(screen.getByRole('status', { name: `Laying out ${model.nodes.length} nodes` })).toBeTruthy();
    expect(layouts.grouped).not.toHaveBeenCalled();
    expect(drawn()).toHaveLength(0);
    await act(async () => answer(worker, worker.requests[0]));
    await settle();
    expect(drawn().length).toBeGreaterThan(5);
    expect(screen.queryByRole('status', { name: /Laying out/ })).toBeNull();
  });

  it('runs the force layout in the worker and lays out nothing on the main thread meanwhile', async () => {
    renderWorkspace(workspace(60));
    act(() => patchGraph('safety', { scope: { type: 'all' }, layoutChoice: 'force' }));
    await wait(250);
    const worker = FakeWorker.all[0];
    expect(worker.requests[0].layout).toBe('force');
    expect(screen.getByRole('status', { name: 'Laying out 60 nodes' })).toBeTruthy();
    expect(layouts.forceLayout).not.toHaveBeenCalled();
    await act(async () => answer(worker, worker.requests[0]));
    await settle();
    expect(drawn()).toHaveLength(60);
  });

  it('stops the job of the worker when the canvas goes away', async () => {
    renderWorkspace(workspace(60));
    act(() => patchGraph('safety', { scope: { type: 'all' } }));
    await wait(50);
    const worker = FakeWorker.all[0];
    expect(worker.requests).toHaveLength(1);
    expect(worker.terminated).toBe(false);
    // The Table replaces the canvas. The worker must not go on with the layout.
    act(() => patchGraph('safety', { view: 'table' }));
    await wait(50);
    expect(worker.terminated).toBe(true);
  });

  it('starts no layout on the main thread for a canvas that went away', async () => {
    vi.unstubAllGlobals();
    renderWorkspace(workspace(60));
    act(() => patchGraph('safety', { scope: { type: 'all' } }));
    await wait(5);
    expect(runLayout).not.toHaveBeenCalled();
    act(() => patchGraph('safety', { view: 'table' }));
    await wait(300);
    expect(runLayout).not.toHaveBeenCalled();
  });

  it('shows the loader at once when the layout runs on the main thread', async () => {
    vi.unstubAllGlobals();
    renderWorkspace(workspace(60));
    act(() => patchGraph('safety', { scope: { type: 'all' } }));
    await wait(5);
    expect(screen.getByRole('status', { name: 'Laying out 60 nodes' })).toBeTruthy();
    expect(runLayout).not.toHaveBeenCalled();
    await wait(300);
    expect(runLayout).toHaveBeenCalledTimes(1);
    expect(drawn()).toHaveLength(60);
  });

  it('fits the canvas after a switch of the layout and does not restore the viewport of the old layout', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) as DOMRect);
    const stored = { x: 10, y: 20, zoom: 0.9 };
    renderWorkspace(workspace(40));
    act(() => patchGraph('safety', { scope: { type: 'all' }, layoutChoice: 'layered', viewport: { graph: stored } }));
    await wait(50);
    let worker = FakeWorker.all[FakeWorker.all.length - 1];
    await act(async () => answer(worker, worker.requests[worker.requests.length - 1]));
    await settle();
    expect(useAppStore.getState().graphs.safety.viewport.graph).toEqual(stored);
    fireEvent.click(screen.getByLabelText('Force layout'));
    await wait(50);
    worker = FakeWorker.all[FakeWorker.all.length - 1];
    expect(worker.requests[worker.requests.length - 1].layout).toBe('force');
    await act(async () => answer(worker, worker.requests[worker.requests.length - 1]));
    await settle();
    await settle();
    expect(useAppStore.getState().graphs.safety.viewport.graph).not.toEqual(stored);
    vi.restoreAllMocks();
  });
});
