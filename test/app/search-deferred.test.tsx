// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the deferred search. The tests hold the deferred value of React back, as a busy page does, and check that the box shows
// each key at once, the stored state keeps the text, the views apply the text later, and a loader shows while they wait.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { Core } from '@/lib/core';
import { EMPTY_FILTERS, patchGraph, useAppStore } from '@/lib/store';
import { largeGraph } from './../helpers/large-graph';
import { installStorage, renderApp, renderWorkspace, settle, wait } from './harness';

// While `held` is a text, a string that goes through useDeferredValue stays that text, so the page waits for the deferred render.
const stale = vi.hoisted(() => ({ held: null as string | null }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useDeferredValue: (value: unknown) => (stale.held !== null && typeof value === 'string' ? stale.held : value) };
});

const box = () => screen.getByRole('textbox', { name: 'Search id, title and statement' }) as HTMLInputElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
// The count of the search box: the nodes that the views show of the nodes of the scope.
const count = () => within(screen.getByTestId('filter-bar')).getByText(/^\d+ of \d+$/).textContent!.split(' of ').map(Number);
const stored = () => useAppStore.getState().graphs.product.filters.q;

beforeEach(() => {
  installStorage();
  stale.held = null;
});
afterEach(() => {
  stale.held = null;
});

describe('req-large-graph, deferred-search', () => {
  it('shows a key in the box at once, keeps the text in the stored state, and applies it to the views after the input', async () => {
    renderApp('product');
    act(() => patchGraph('product', { scope: { type: 'all' }, view: 'table' }));
    await settle();
    // The page is busy: the views still hold the earlier text.
    stale.held = '';
    type('checkout');
    expect(box().value).toBe('checkout');
    expect(stored()).toBe('checkout');
    const [shown, all] = count();
    expect(shown).toBe(all);
    // The page is free again: the views apply the text.
    stale.held = null;
    type('checkout!');
    await settle();
    expect(count()[0]).toBeLessThan(all);
    expect(stored()).toBe('checkout!');
  });

  it('filters nothing and counts nothing again for a key that the views wait for', async () => {
    renderApp('product');
    act(() => patchGraph('product', { scope: { type: 'all' }, view: 'table' }));
    await settle();
    stale.held = '';
    const apply = vi.spyOn(Core, 'applyFilters');
    const counts = vi.spyOn(Core, 'facetCounts');
    type('c');
    type('ch');
    type('che');
    expect(box().value).toBe('che');
    expect(apply).not.toHaveBeenCalled();
    expect(counts).not.toHaveBeenCalled();
    // The deferred text arrives: the views filter once.
    stale.held = null;
    type('chec');
    await settle();
    expect(apply).toHaveBeenCalled();
    apply.mockRestore();
    counts.mockRestore();
  });

  it('keeps the filters other than the text applied while the text waits', async () => {
    renderApp('product');
    act(() => patchGraph('product', { scope: { type: 'all' }, view: 'table', filters: { ...EMPTY_FILTERS, kinds: ['epic'] } }));
    await settle();
    stale.held = '';
    type('a');
    expect(count()[0]).toBe(2);
  });
});

describe('req-large-graph, loader', () => {
  it('shows the search status over the notice that the nodes are too many for a canvas', async () => {
    const { model } = largeGraph('product', 400, 5);
    renderWorkspace({ title: 'Large', graphs: [{ id: 'product', label: model.profile.project, model }] });
    act(() => patchGraph('product', { scope: { type: 'all' } }));
    await settle();
    expect(screen.getByText(/nodes are too many for a canvas/)).toBeTruthy();
    stale.held = '';
    type('basket');
    await wait(100);
    expect(screen.queryByRole('status', { name: /^Searching/ })).toBeNull();
    await wait(100);
    expect(screen.getByRole('status', { name: 'Searching 400 nodes' })).toBeTruthy();
    expect(screen.getByText(/nodes are too many for a canvas/)).toBeTruthy();
  });

  async function showsLoader(view: 'table' | 'graph') {
    renderApp('product');
    act(() => patchGraph('product', { scope: { type: 'node', id: 'epic-checkout' }, view }));
    await settle();
    stale.held = '';
    type('card');
    await wait(100);
    expect(screen.queryByRole('status', { name: /^Searching/ })).toBeNull();
    await wait(100);
    expect(screen.getByRole('status', { name: /^Searching \d+ nodes?$/ })).toBeTruthy();
    // The rest of the page answers: the box takes the next key.
    type('cards');
    expect(box().value).toBe('cards');
    // The result shows, and the loader goes.
    stale.held = null;
    type('cardss');
    await settle();
    expect(screen.queryByRole('status', { name: /^Searching/ })).toBeNull();
  }

  it('shows a loader that names the search after 150 ms while the table view waits', () => showsLoader('table'));
  it('shows a loader that names the search after 150 ms while the graph view waits', () => showsLoader('graph'));
});
