// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the page on a large invented graph: no layout above the limit of the canvas, counts only for an open menu,
// and a selection in the tree that renders only the rows that change. The graph comes from test/helpers/large-graph.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceData } from '@semspec/core';
import { Core } from '@/lib/core';
import { EMPTY_FILTERS, patchGraph } from '@/lib/store';
import { largeGraph } from './../helpers/large-graph';
import { installStorage, pickInTree, renderApp, renderWorkspace, settle, wait } from './harness';
import * as layered from '@/lib/layered';
import * as client from '@/lib/layout-client';

// The layout function runs on the main thread in jsdom, so a spy on it counts every layout of the page.
vi.mock('@/lib/layered', async (original) => {
  const module = await original<typeof import('@/lib/layered')>();
  return { ...module, layeredLayout: vi.fn(module.layeredLayout) };
});

// The spy counts the jobs that the canvas starts, in the worker or on the main thread.
vi.mock('@/lib/layout-client', async (original) => {
  const module = await original<typeof import('@/lib/layout-client')>();
  return { ...module, layoutAsync: vi.fn(module.layoutAsync) };
});

const layouts = () => vi.mocked(layered.layeredLayout);
const jobs = () => vi.mocked(client.layoutAsync);

function workspaceOf(name: string, count: number): WorkspaceData {
  const { model } = largeGraph(name, count, 5);
  return { title: 'Large', graphs: [{ id: name, label: model.profile.project, model }] };
}

// The layout waits for a frame and runs in the wait after it, and the canvas draws in the next one.
const afterLayout = async () => {
  await wait(100);
  await settle();
};

beforeEach(() => {
  installStorage();
  layouts().mockClear();
  jobs().mockClear();
});
afterEach(() => vi.restoreAllMocks());

describe.each(['product', 'safety'])('req-large-graph, no-hidden-layout (%s profile)', (name) => {
  it('shows the notice at once and lays out no node above the limit', async () => {
    renderWorkspace(workspaceOf(name, 400));
    act(() => patchGraph(name, { scope: { type: 'all' } }));
    expect(screen.getByText(/nodes are too many for a canvas/)).toBeTruthy();
    await afterLayout();
    expect(layouts()).not.toHaveBeenCalled();
  });

  it('lays out no node in the Cards view above the limit', async () => {
    renderWorkspace(workspaceOf(name, 400));
    act(() => patchGraph(name, { scope: { type: 'all' }, view: 'cards' }));
    expect(screen.getByText(/nodes are too many for a canvas/)).toBeTruthy();
    await afterLayout();
    expect(layouts()).not.toHaveBeenCalled();
  });

  it('lays out nothing for a filter change that stays above the limit, and lays out the nodes below it', async () => {
    const data = workspaceOf(name, 400);
    renderWorkspace(data);
    const lowKind = data.graphs[0].model.profile.kinds.find((k) => k.role === 'hierarchy' && k.parents?.length && data.graphs[0].model.nodes.filter((n) => n.kind === k.id).length > 300)!.id;
    // The layered layout is the one that runs in the worker. A profile can name another layout as its default.
    act(() => patchGraph(name, { scope: { type: 'all' }, layoutChoice: 'layered' }));
    act(() => patchGraph(name, { filters: { ...EMPTY_FILTERS, kinds: [lowKind] } }));
    await afterLayout();
    expect(screen.getByText(/nodes are too many for a canvas/)).toBeTruthy();
    expect(layouts()).not.toHaveBeenCalled();
    // A filter below the limit draws the nodes.
    act(() => patchGraph(name, { filters: { ...EMPTY_FILTERS, kinds: [lowKind], q: data.graphs[0].model.nodes.find((n) => n.kind === lowKind)!.id } }));
    await afterLayout();
    expect(layouts()).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.react-flow__node').length).toBeGreaterThan(0);
  });
});

describe('req-large-graph, no-hidden-layout: draw anyway', () => {
  it('starts no layout for another scope above the limit until the reader chooses to draw it', async () => {
    renderWorkspace(workspaceOf('product', 400));
    act(() => patchGraph('product', { scope: { type: 'all' }, layoutChoice: 'layered' }));
    await userEvent.setup().click(screen.getByRole('button', { name: /^Draw \d+ nodes anyway$/ }));
    await afterLayout();
    expect(jobs()).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.react-flow__node').length).toBeGreaterThan(0);
    jobs().mockClear();
    // The root node is another scope with more nodes than the limit. The choice for the first scope does not carry over.
    act(() => patchGraph('product', { scope: { type: 'node', id: 'prd-0' } }));
    expect(screen.getByText(/nodes are too many for a canvas/)).toBeTruthy();
    await afterLayout();
    expect(jobs()).not.toHaveBeenCalled();
  });
});

describe('req-large-graph, open-facet-counts', () => {
  it('counts no facet for a closed menu, and counts only the open menu', async () => {
    const counts = vi.spyOn(Core, 'facetCounts');
    renderApp('product');
    await pickInTree('epic-checkout');
    counts.mockClear();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Search id, title and statement' }), 'card');
    await settle();
    expect(counts).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Filter by kind' }));
    await settle();
    const keys = counts.mock.calls.map((c) => c[3]);
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys)).toEqual(new Set(['kinds']));
    expect(await screen.findAllByRole('option')).not.toHaveLength(0);
  });

  it('keeps the label of a selected value in a chip while its menu is closed', async () => {
    const counts = vi.spyOn(Core, 'facetCounts');
    renderApp('product');
    await pickInTree('epic-checkout');
    act(() => patchGraph('product', { filters: { ...EMPTY_FILTERS, kinds: ['story'] } }));
    await settle();
    expect(screen.getByText('Kind: Story')).toBeTruthy();
    expect(counts).not.toHaveBeenCalled();
  });
});

describe('req-large-graph, tree-rows', () => {
  it('renders again only the rows whose state changes when a row is selected, with 2000 rows open', async () => {
    const data = workspaceOf('product', 2300);
    const model = data.graphs[0].model;
    renderWorkspace(data);
    act(() => patchGraph('product', { open: new Set(['g:hier', ...model.nodes.map((n) => n.id)]) }));
    await settle();
    const rows = document.querySelectorAll('[data-testid="tree-panel"] [role="treeitem"]');
    expect(rows.length).toBeGreaterThan(1900);

    // A row reads the label of its kind once for each render. The count shows how many rows render.
    const labels = Core.KIND_LABEL;
    let reads = 0;
    vi.spyOn(Core, 'KIND_LABEL', 'get').mockReturnValue(new Proxy(labels, { get: (target, key) => (reads++, target[key as string]) }));
    const pick = rows[5].querySelector('button:not([tabindex="-1"])') as HTMLElement;
    await userEvent.setup().click(pick);
    await settle();
    expect(document.querySelector('[data-testid="tree-panel"] [aria-selected="true"]')).not.toBeNull();
    // The new scope and the selection change 1 row. The rest of the page reads a few labels too.
    expect(reads).toBeLessThan(60);
  });
});
