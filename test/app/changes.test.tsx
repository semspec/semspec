// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the Changes mode: the base, the colours, the removed nodes, the details, the Change filter and the state.
// The base graph of the tests is the product fixture with 4 edits: 1 node is new, 1 is changed, 1 is removed, and 1 has changed conditions.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildModel, graphDiff, viewProfile, type Graph, type PageDiff, type ProfileInput, type WorkspaceData } from '@semspec/core';
import { App } from '@/App';
import { CountIndicator } from '@/components/kind';
import { formatLink, parseLink } from '@/lib/link';
import { startLive } from '@/lib/live';
import { NO_DIFF, chooseBase, hydrate, loadDiff, useAppStore } from '@/lib/store';
import { flowNode, installStorage, pickInTree, settle, storedState, wait } from './harness';
import { setPhone } from './setup';

const dir = `${process.cwd()}/fixtures/product/`;
const profile = JSON.parse(readFileSync(`${dir}profile.json`, 'utf8')) as ProfileInput;
const current = JSON.parse(readFileSync(`${dir}graph.json`, 'utf8')) as Graph;

// The base: no 3DS story, an older text of the synonyms story, an old story that the graph lacks, and other conditions of the card story.
const base = (): Graph => ({
  nodes: [
    ...(current.nodes as Record<string, any>[])
      .filter((n) => n.id !== 'story-pay-by-card-3ds')
      .map((n) =>
        n.id === 'story-search-synonyms'
          ? { ...n, summary: 'The search ignores synonyms.' }
          : n.id === 'story-pay-by-card'
            ? { ...n, priority: 'low', scenarios: [{ key: 'declined', text: 'A declined card shows nothing.', result: 'fail' }, { key: 'refunded', text: 'A refund returns the money.' }] }
            : n,
      ),
    { id: 'story-old-wallet', kind: 'story', name: 'Old wallet', summary: 'The buyer pays from a wallet.', epics: ['epic-checkout'], follows: ['story-pay-by-card'] },
  ],
});

const model = buildModel(current, profile);
const workspace: WorkspaceData = { title: 'changes', graphs: [{ id: 'main', label: model.profile.project, model }] };
const diffPart = (over: Partial<PageDiff> = {}): PageDiff => ({ base: 'main', choose: false, graphs: { main: graphDiff(base(), current, profile) }, ...over });

function renderChanges(diff?: PageDiff) {
  setPhone(false);
  return render(<App data={workspace} diff={diff} />);
}

const toggle = () => screen.getByRole('button', { name: 'Colour the nodes by change' });
const border = (id: string) => (flowNode(id).firstElementChild as HTMLElement).style;
const userSetup = () => userEvent.setup();

async function openChanges(diff: PageDiff = diffPart()) {
  const r = renderChanges(diff);
  await pickInTree('epic-checkout');
  await userSetup().click(toggle());
  await settle();
  return r;
}

let store: Map<string, string>;
beforeEach(() => {
  store = installStorage();
  window.history.replaceState(null, '', '/');
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) as DOMRect);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('req-graph-diff-view: base', () => {
  it('disables the Changes toggle with a tooltip that says why when the page has no base', async () => {
    renderChanges();
    expect((toggle() as HTMLButtonElement).disabled).toBe(true);
    await userSetup().hover(screen.getByTestId('changes-disabled'));
    await wait(400);
    expect((await screen.findAllByText(/needs a base/)).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('base-trigger')).toBeNull();
    expect(screen.queryByTestId('base-label')).toBeNull();
  });

  it('shows the base of a built page and offers no choice', async () => {
    renderChanges(diffPart());
    expect(screen.getByTestId('base-label').textContent).toContain('Base main');
    expect(screen.queryByTestId('base-trigger')).toBeNull();
    expect((toggle() as HTMLButtonElement).disabled).toBe(false);
  });

  it('offers the branches and the tags of a served page and a field for a revision, and a new choice reads the diff again', async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        fetched.push(url);
        if (url === '/api/refs') return { ok: true, status: 200, json: async () => ({ branches: ['main', 'older'], tags: ['v1'] }) };
        const asked = decodeURIComponent(url.split('base=')[1]);
        return { ok: true, status: 200, json: async () => ({ ...diffPart({ base: asked }), choose: true }) };
      }),
    );
    renderChanges({ base: null, choose: true, graphs: {} });
    expect((toggle() as HTMLButtonElement).disabled).toBe(true);
    const user = userSetup();
    await user.click(screen.getByTestId('base-trigger'));
    await settle();
    expect(fetched).toContain('/api/refs');
    await user.click(screen.getByTestId('base-select'));
    await settle();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['main', 'older', 'v1']);
    expect(screen.getByText('Branches')).toBeTruthy();
    expect(screen.getByText('Tags')).toBeTruthy();
    await user.click(screen.getByRole('option', { name: 'older' }));
    await settle();
    expect(fetched).toContain('/api/diff?base=older');
    expect(useAppStore.getState().diff.base).toBe('older');
    expect((toggle() as HTMLButtonElement).disabled).toBe(false);
    // A revision typed in the field reads the diff of that revision.
    await user.click(screen.getByTestId('base-trigger'));
    await user.type(screen.getByTestId('base-input'), 'HEAD~2');
    await user.click(screen.getByRole('button', { name: 'Use' }));
    await settle();
    expect(fetched).toContain('/api/diff?base=HEAD~2');
    expect(useAppStore.getState().diff.base).toBe('HEAD~2');
  });

  it('refuses a revision that starts with a dash, and keeps the old base when the server cannot read a new one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/api/refs' ? { ok: true, status: 200, json: async () => ({ branches: [], tags: [] }) } : { ok: false, status: 500, json: async () => ({ error: 'The command "git" failed: unknown revision' }) },
      ),
    );
    renderChanges({ ...diffPart(), choose: true });
    const user = userSetup();
    await user.click(screen.getByTestId('base-trigger'));
    await user.type(screen.getByTestId('base-input'), '--bad');
    await user.click(screen.getByRole('button', { name: 'Use' }));
    expect(screen.getByTestId('base-error').textContent).toContain('not valid');
    expect(useAppStore.getState().base).toBe('main');
    await user.clear(screen.getByTestId('base-input'));
    await user.type(screen.getByTestId('base-input'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Use' }));
    await settle();
    expect(screen.getByTestId('base-error').textContent).toContain('unknown revision');
    expect(useAppStore.getState().base).toBe('main');
    expect(useAppStore.getState().diff.base).toBe('main');
  });
});

describe('req-graph-diff-view: colours', () => {
  it('colours each node of the Graph by its change, mutes the unchanged nodes and turns the kind colours neutral', async () => {
    await openChanges();
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(border('story-pay-by-card-3ds').borderColor).toBe('var(--change-new)');
    expect(border('story-pay-by-card').borderColor).toBe('var(--change-changed)');
    expect(border('story-old-wallet').borderColor).toBe('var(--change-removed)');
    expect(border('story-save-card').borderColor).toBe('var(--muted-foreground)');
    expect(flowNode('story-save-card').firstElementChild!.className).toContain('opacity-60');
    const styles = [...document.querySelectorAll<HTMLElement>('.react-flow__node, .react-flow__node *, .react-flow__minimap-node')].map((n) => n.getAttribute('style') ?? '');
    expect(styles.filter((s) => s.includes('--kind-'))).toEqual([]);
    // A condition has a change too.
    expect(border('story-pay-by-card#charged').borderColor).toBe('var(--change-new)');
    expect(border('story-pay-by-card#declined').borderColor).toBe('var(--change-changed)');
    await userSetup().click(toggle());
    await settle();
    expect(border('story-pay-by-card-3ds').borderColor).toContain('--kind-');
  });

  it('shows a legend with the 4 values new, changed, removed and unchanged', async () => {
    await openChanges();
    expect([...document.querySelectorAll('[data-legend="change"]')].map((e) => e.textContent)).toEqual(['New', 'Changed', 'Removed', 'Unchanged']);
  });

  it('colours the cards, the rows of the table and the rows of the tree by change', async () => {
    await openChanges();
    const user = userSetup();
    // The tree.
    const row = (id: string) => document.querySelector(`[data-testid="tree-panel"] [data-node="${id}"]`) as HTMLElement;
    // Open the tree from the top until the rows show.
    for (let i = 0; i < 6 && !row('story-pay-by-card-3ds'); i++) {
      const closed = document.querySelector('[data-testid="tree-panel"] [role="treeitem"][aria-expanded="false"] button[aria-label^="Expand "]:not(.invisible)') as HTMLElement | null;
      if (!closed) break;
      await user.click(closed);
    }
    expect(row('story-pay-by-card-3ds').querySelector('[data-change="new"]')).not.toBeNull();
    expect(row('story-pay-by-card').querySelector('[data-change="changed"]')).not.toBeNull();
    expect(row('story-old-wallet').querySelector('[data-change="removed"]')).not.toBeNull();
    // The cards.
    await user.click(screen.getByRole('tab', { name: 'Cards' }));
    await settle();
    const card = (id: string) => (flowNode(id).firstElementChild!.firstElementChild as HTMLElement).style;
    expect(card('story-pay-by-card-3ds').borderColor).toBe('var(--change-new)');
    expect(card('story-old-wallet').borderStyle).toBe('dashed');
    expect(flowNode('story-pay-by-card-3ds').querySelector('[data-change="new"]')).not.toBeNull();
    // The table.
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    await settle();
    const table = within(screen.getByTestId('table-view'));
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toContain('Change');
    const rowOf = (id: string) => table.getAllByRole('row').find((r) => r.textContent?.includes(id))!;
    expect(rowOf('story-pay-by-card-3ds').querySelector('[data-change="new"]')?.textContent).toBe('New');
    expect(rowOf('story-old-wallet').querySelector('[data-change="removed"]')?.textContent).toBe('Removed');
    expect(rowOf('story-save-card').querySelector('[data-change="unchanged"]')?.textContent).toBe('Unchanged');
    expect(rowOf('story-pay-by-card-3ds').getAttribute('style')).toContain('--change-new');
  });

  it('keeps 1 colour mode on: the Changes mode turns the status colours off and the status colours turn it off', async () => {
    await openChanges();
    const status = screen.getByRole('button', { name: 'Colour the nodes by result' });
    expect(useAppStore.getState().graphs.main.changes).toBe(true);
    await userSetup().click(status);
    await settle();
    expect(useAppStore.getState().graphs.main.changes).toBe(false);
    expect(useAppStore.getState().graphs.main.statusColour).toBe(true);
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    await userSetup().click(toggle());
    await settle();
    expect(useAppStore.getState().graphs.main.changes).toBe(true);
    expect(useAppStore.getState().graphs.main.statusColour).toBe(false);
    expect(status.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('req-graph-diff-view: removed', () => {
  it('draws a removed node with a dashed outline and its base edges, and only in the Changes mode', async () => {
    renderChanges(diffPart());
    await pickInTree('epic-checkout');
    await settle();
    expect(flowNode('story-old-wallet')).toBeNull();
    expect(document.querySelector('[data-testid="tree-panel"] [data-node="story-old-wallet"]')).toBeNull();
    await userSetup().click(toggle());
    await settle();
    expect(border('story-old-wallet').borderStyle).toBe('dashed');
    expect(border('story-pay-by-card').borderStyle).toBe('solid');
    const edge = [...document.querySelectorAll('.react-flow__edge')].find((e) => e.getAttribute('aria-label') === 'Edge from story-pay-by-card to story-old-wallet');
    expect(edge).toBeTruthy();
    expect(edge!.querySelector('path')!.getAttribute('style') ?? '').toContain('stroke-dasharray');
  });

  it('selects a removed node and shows its base fields in the details panel', async () => {
    await openChanges();
    fireEvent.click(flowNode('story-old-wallet'));
    await settle();
    const panel = within(screen.getByTestId('details-panel'));
    expect(panel.getByText('Old wallet')).toBeTruthy();
    expect(panel.getByText('The buyer pays from a wallet.')).toBeTruthy();
    expect(panel.getByTestId('removed-note').textContent).toContain('removed');
    expect(panel.getByTestId('removed-note').textContent).toContain('base main');
  });

  it('ends the selection and the scope of a removed node when the Changes mode ends', async () => {
    await openChanges();
    fireEvent.click(flowNode('story-old-wallet'));
    await settle();
    expect(useAppStore.getState().graphs.main.selected).toBe('story-old-wallet');
    await userSetup().click(toggle());
    await settle();
    expect(useAppStore.getState().graphs.main.selected).toBeNull();
    expect(screen.getByTestId('scope-chip').textContent).toContain('Checkout');
    // A scope on the removed node returns to no scope.
    await userSetup().click(toggle());
    await settle();
    act(() => useAppStore.setState((s) => ({ graphs: { ...s.graphs, main: { ...s.graphs.main, scope: { type: 'node', id: 'story-old-wallet' } } } })));
    await settle();
    await userSetup().click(toggle());
    await settle();
    expect(useAppStore.getState().graphs.main.scope).toBeNull();
    expect(screen.getByTestId('welcome')).toBeTruthy();
  });
});

describe('req-graph-diff-view: details', () => {
  it('shows each changed field with its base value and its new value, and the added, changed and removed conditions', async () => {
    await openChanges();
    fireEvent.click(flowNode('story-pay-by-card'));
    await settle();
    const panel = within(screen.getByTestId('details-panel'));
    expect(panel.getByText('Changes')).toBeTruthy();
    const field = document.querySelector('[data-field-change="priority"]') as HTMLElement;
    expect(field.querySelector('[data-change-value="base"]')!.textContent).toContain('low');
    expect(field.querySelector('[data-change-value="new"]')!.textContent).toContain('high');
    const items = [...document.querySelectorAll('[data-condition-change]')];
    expect(items.map((i) => i.getAttribute('data-condition-change'))).toEqual(['new', 'changed', 'removed']);
    expect(items[0].textContent).toContain('A valid card is charged once.');
    expect(items[1].textContent).toContain('A declined card shows nothing.');
    expect(items[1].textContent).toContain('A declined card shows a message.');
    expect(items[2].textContent).toContain('A refund returns the money.');
    // A node with no change has no Changes section.
    fireEvent.click(flowNode('story-save-card'));
    await settle();
    expect(document.querySelector('[data-field-change]')).toBeNull();
    expect(within(screen.getByTestId('details-panel')).queryByText('Changes')).toBeNull();
  });
});

describe('req-graph-diff-view: filter', () => {
  const counts = () => Object.fromEntries([...document.querySelectorAll('[cmdk-item]')].map((i) => [i.textContent!.replace(/\d+$/, ''), Number(/(\d+)$/.exec(i.textContent!)![1])]));

  const option = (label: string) => [...document.querySelectorAll('[cmdk-item]')].find((i) => i.textContent!.replace(/\d+$/, '') === label)!;

  it('offers a Change filter with a count for each value in the Changes mode, and applies it with the scope and the other filters', async () => {
    renderChanges(diffPart());
    await pickInTree('epic-checkout');
    expect(screen.queryByRole('button', { name: 'Filter by change' })).toBeNull();
    await userSetup().click(toggle());
    await settle();
    const user = userSetup();
    await user.click(screen.getByRole('button', { name: 'Filter by change' }));
    expect(Object.keys(counts())).toEqual(['New', 'Changed', 'Removed', 'Unchanged']);
    // The scope is the checkout epic: the new 3DS story and the new condition are new. The removed story is removed.
    const all = counts();
    expect(all.Removed).toBe(1);
    expect(all.New).toBeGreaterThanOrEqual(2);
    await user.click(option('Removed'));
    await settle();
    expect(useAppStore.getState().graphs.main.filters.changes).toEqual(['removed']);
    expect(screen.getByRole('status').textContent).toContain('1 nodes');
    expect(flowNode('story-old-wallet')).toBeTruthy();
    expect(flowNode('story-pay-by-card')).toBeNull();
    // With the new filter too, the 2 values are OR. The kind filter is AND.
    await user.click(option('New'));
    await settle();
    expect(useAppStore.getState().graphs.main.filters.changes).toEqual(['removed', 'new']);
    expect(flowNode('story-pay-by-card-3ds')).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Filter by kind' }));
    await user.click(option('Scenario'));
    await settle();
    expect(flowNode('story-pay-by-card-3ds')).toBeNull();
    expect(flowNode('story-pay-by-card#charged')).toBeTruthy();
    // Turning the mode off drops the filter.
    await user.keyboard('{Escape}');
    await user.click(toggle());
    await settle();
    expect(useAppStore.getState().graphs.main.filters.changes).toEqual([]);
  });
});

describe('req-graph-diff-view: state', () => {
  it('keeps the mode and the base in the store, in the browser storage and in the hash', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => (url === '/api/refs' ? { branches: ['main', 'older'], tags: [] } : { ...diffPart({ base: 'older' }), choose: true }) })));
    const r = renderChanges({ ...diffPart(), choose: true });
    await pickInTree('epic-checkout');
    await userSetup().click(toggle());
    await settle();
    expect(window.location.hash).toBe('#graph=main&scope=epic-checkout&node=epic-checkout&base=main&colour=changes');
    await userSetup().click(screen.getByTestId('base-trigger'));
    await userSetup().type(screen.getByTestId('base-input'), 'older{Enter}');
    await settle();
    expect(window.location.hash).toContain('base=older');
    r.unmount();
    expect(storedState(store).base).toBe('older');
    expect(storedState(store).graphs.main.changes).toBe(true);
    expect(useAppStore.getState().base).toBe('older');
  });

  it('opens the same view from a link with the base and the mode, and an old link still works', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => (url === '/api/refs' ? { branches: [], tags: [] } : { ...diffPart({ base: decodeURIComponent(url.split('base=')[1]) }), choose: true }) })));
    expect(parseLink('#graph=main&scope=epic-checkout&base=feature%2Fx&colour=changes')).toEqual({ graph: 'main', scope: 'epic-checkout', base: 'feature/x', colour: 'changes' });
    expect(formatLink({ graph: 'main', base: 'feature/x', colour: 'changes' })).toBe('#graph=main&base=feature%2Fx&colour=changes');
    // An old link has no base and no colour part. A colour part with an unknown value is ignored.
    expect(parseLink('#graph=main&scope=epic-checkout&node=epic-checkout')).toEqual({ graph: 'main', scope: 'epic-checkout', node: 'epic-checkout' });
    expect(parseLink('#colour=rainbow')).toEqual({});
    window.history.replaceState(null, '', '#graph=main&scope=epic-checkout&node=story-old-wallet&base=older&colour=changes');
    renderChanges({ base: 'main', choose: true, graphs: diffPart().graphs });
    await waitFor(() => expect(useAppStore.getState().diff.base).toBe('older'));
    await settle();
    expect(useAppStore.getState().graphs.main.changes).toBe(true);
    // The node of the link is a removed node of the new base. It is selected once the diff is there.
    expect(useAppStore.getState().graphs.main.selected).toBe('story-old-wallet');
    expect(border('story-old-wallet').borderStyle).toBe('dashed');
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
  });

  it('reads an old stored state with no mode and no base, and a link with no base part', async () => {
    store.set('semspec:changes:' + 'x', '');
    window.history.replaceState(null, '', '#graph=main&scope=epic-checkout');
    renderChanges(diffPart());
    await settle();
    expect(useAppStore.getState().graphs.main.changes).toBe(false);
    expect(useAppStore.getState().graphs.main.filters.changes).toEqual([]);
    expect(screen.getByTestId('scope-chip').textContent).toContain('Checkout');
  });
});

describe('req-graph-diff-view: find', () => {
  const counts = (el: Element | null) => (el?.querySelector('[data-testid="change-counts"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('shows the counts of new, changed and removed nodes on the cards of the start page and on the tree rows, in the Changes mode only', async () => {
    renderChanges(diffPart());
    await settle();
    expect(document.querySelector('[data-testid="welcome"] [data-testid="change-counts"]')).toBeNull();
    expect(document.querySelector('[data-testid="tree-panel"] [data-testid="change-counts"]')).toBeNull();
    await userSetup().click(toggle());
    await settle();
    const card = [...document.querySelectorAll('[data-testid="welcome"] button')].find((b) => b.textContent!.includes('Checkout'))!;
    expect(counts(card)).toBe('2 new2 changed1 removed');
    await pickInTree('epic-checkout');
    await settle();
    const row = document.querySelector('[data-testid="tree-panel"] [data-node="epic-checkout"]');
    expect(counts(row)).toBe('2 new2 changed1 removed');
    expect(row!.querySelector('[data-change="new"]')!.getAttribute('style')).toContain('--change-new');
  });

  it('offers Show the changes only in the Changes mode, and draws the changed nodes with their neighbours', async () => {
    renderChanges(diffPart());
    await settle();
    expect(screen.queryByRole('button', { name: 'Show the changes' })).toBeNull();
    await userSetup().click(toggle());
    await settle();
    await userSetup().click(screen.getByRole('button', { name: 'Show the changes' }));
    await settle();
    const state = useAppStore.getState().graphs.main;
    expect(state.scope).toEqual({ type: 'all' });
    expect(state.filters.changes).toEqual(['new', 'changed', 'removed']);
    expect(border('story-pay-by-card-3ds').borderStyle).toBe('solid');
    expect(border('story-search-synonyms').borderStyle).toBe('solid');
    expect(border('story-old-wallet').borderStyle).toBe('dashed');
    // An unchanged neighbour stays on the canvas, muted.
    expect(flowNode('epic-checkout')).toBeTruthy();
    expect(flowNode('story-save-card')).toBeTruthy();
    expect(border('story-save-card').borderColor).not.toContain('--change-');
  });

  it('offers Show the changes when the scope is too large for the canvas, and draws only the changed nodes with their neighbours', async () => {
    const many = (n: number, extra: Record<string, unknown> = {}) =>
      Array.from({ length: n }, (_, i) => ({ id: `story-bulk-${i}`, kind: 'story', name: `Bulk ${i}`, epics: ['epic-checkout'], ...extra }));
    const big = { nodes: [...(current.nodes as Record<string, any>[]), ...many(320)] };
    const was = { nodes: [...(current.nodes as Record<string, any>[]), ...many(320, { summary: 'Old.' }).map((n, i) => (i < 4 ? n : { ...n, summary: undefined }))] };
    const bigModel = buildModel(big, profile);
    const data: WorkspaceData = { title: 'changes', graphs: [{ id: 'main', label: bigModel.profile.project, model: bigModel }] };
    setPhone(false);
    render(<App data={data} diff={{ base: 'main', choose: false, graphs: { main: graphDiff(was, big, profile) } }} />);
    await pickInTree('epic-checkout');
    await userSetup().click(toggle());
    await settle();
    expect(screen.getByText(/nodes are too many for a canvas/)).toBeTruthy();
    await userSetup().click(screen.getByRole('button', { name: 'Show the changes' }));
    await settle();
    expect(screen.queryByText(/nodes are too many for a canvas/)).toBeNull();
    expect(flowNode('story-bulk-0')).toBeTruthy();
    expect(flowNode('story-bulk-10')).toBeNull();
  });
});

describe('req-graph-diff-view: compact counts', () => {
  const indicator = (id: string) => document.querySelector(`[data-testid="tree-panel"] [data-node="${id}"] [data-testid="change-counts"]`) as HTMLElement | null;

  it('holds the words in the accessible name and in the markup, and shows them only when the row is wide, in the colour of each change', async () => {
    await openChanges();
    const el = indicator('epic-checkout')!;
    expect(el.getAttribute('aria-label')).toBe('2 new, 2 changed, 1 removed');
    const row = document.querySelector('[data-testid="tree-panel"] [data-node="epic-checkout"]')!;
    expect(row.className).toContain('@container');
    const parts = [...el.querySelectorAll('[data-count]')] as HTMLElement[];
    expect(parts.map((p) => p.getAttribute('data-count'))).toEqual(['new', 'changed', 'removed']);
    expect(parts.map((p) => p.style.color)).toEqual(['var(--change-new)', 'var(--change-changed)', 'var(--change-removed)']);
    for (const p of parts) {
      const words = p.querySelector('span')!;
      expect(words.className).toContain('hidden');
      expect(words.className).toContain('@[26rem]:inline');
      expect(p.firstChild!.textContent).toMatch(/^\d+$/);
    }
    expect(parts[0].textContent).toBe('2 new');
  });

  it('shows the words of the counts in a tooltip', async () => {
    await openChanges();
    await userSetup().hover(indicator('epic-checkout')!);
    await wait(400);
    expect((await screen.findAllByText('2 new, 2 changed, 1 removed')).length).toBeGreaterThan(0);
  });

  it('hides a count of 0, and renders nothing when all counts are 0', () => {
    const items = [
      { key: 'a', count: 3, label: 'alpha', colour: 'var(--good)' },
      { key: 'b', count: 0, label: 'beta', colour: 'var(--warn)' },
      { key: 'c', count: 1, label: 'gamma', colour: 'var(--destructive)' },
    ];
    const { container, rerender } = render(<CountIndicator items={items} testId="x" />);
    expect(container.querySelector('[data-testid="x"]')!.getAttribute('aria-label')).toBe('3 alpha, 1 gamma');
    expect(container.querySelector('[data-count="b"]')).toBeNull();
    rerender(<CountIndicator items={items.map((i) => ({ ...i, count: 0 }))} testId="x" />);
    expect(container.querySelector('[data-testid="x"]')).toBeNull();
  });

  it('shows a leaf with its own change tag and no count', async () => {
    await openChanges();
    await pickInTree('story-pay-by-card-3ds');
    const leaf = document.querySelector('[data-testid="tree-panel"] [data-node="story-pay-by-card-3ds"]');
    expect(leaf).toBeTruthy();
    expect(leaf!.querySelector('[data-change="new"]')!.textContent).toBe('New');
    expect(indicator('story-pay-by-card-3ds')).toBeNull();
  });
});

describe('req-graph-diff-view: live', () => {
  it('reads the diff again on a reload event of serve and keeps the mode, the base and the selection', async () => {
    // The first diff of base "older" has the synonyms story as changed. After the save, the base lacks the story, so it is new.
    const without = (): Graph => ({ nodes: (base().nodes as Record<string, any>[]).filter((n) => n.id !== 'story-search-synonyms') });
    let saved = false;
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        fetched.push(url);
        if (url === '/api/refs') return { ok: true, status: 200, json: async () => ({ branches: ['main', 'older'], tags: [] }) };
        const asked = decodeURIComponent(url.split('base=')[1]);
        return { ok: true, status: 200, json: async () => ({ base: asked, choose: true, graphs: { main: graphDiff(saved ? without() : base(), current, profile) } }) };
      }),
    );
    const meta = document.createElement('meta');
    meta.name = 'semspec-live';
    meta.content = '1';
    document.head.append(meta);
    const listeners = new Map<string, () => void>();
    const source = { addEventListener: (name: string, fn: () => void) => void listeners.set(name, fn) };
    const served = (): PageDiff => ({ base: 'main', choose: true, graphs: { main: graphDiff(saved ? without() : base(), current, profile) } });
    let r = renderChanges(served());
    await pickInTree('epic-checkout');
    const user = userSetup();
    await user.click(toggle());
    await user.click(screen.getByTestId('base-trigger'));
    await user.type(screen.getByTestId('base-input'), 'older{Enter}');
    await settle();
    useAppStore.setState({ graphs: { main: { ...useAppStore.getState().graphs.main, selected: 'story-pay-by-card' } } });
    await settle();
    expect(useAppStore.getState().diff.graphs.main.nodes['story-search-synonyms']).toBe('changed');
    const reads = fetched.filter((u) => u === '/api/diff?base=older').length;
    // The page reloads on the event. The memory is empty, the hash and the storage stay, and serve renders the page again with the command base.
    startLive({
      reload: () => {
        r.unmount();
        useAppStore.setState({ active: '', graphs: {}, base: null, diff: NO_DIFF });
        r = renderChanges(served());
      },
      open: () => source as unknown as EventSource,
    });
    saved = true;
    act(() => listeners.get('reload')!());
    await settle();
    await waitFor(() => expect(useAppStore.getState().diff.graphs.main?.nodes['story-search-synonyms']).toBe('new'));
    await settle();
    const state = useAppStore.getState();
    expect(fetched.filter((u) => u === '/api/diff?base=older').length).toBe(reads + 1);
    expect(state.base).toBe('older');
    expect(state.diff.base).toBe('older');
    expect(state.graphs.main.changes).toBe(true);
    expect(state.graphs.main.selected).toBe('story-pay-by-card');
    expect(state.graphs.main.scope).toEqual({ type: 'node', id: 'epic-checkout' });
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    meta.remove();
  });
});

describe('req-graph-diff-view: link and base', () => {
  it('ignores a link to a removed node while the view is not in the Changes mode, and opens it in the Changes mode', async () => {
    window.history.replaceState(null, '', '#graph=main&scope=story-old-wallet&node=story-old-wallet');
    const r = renderChanges(diffPart());
    await settle();
    expect(useAppStore.getState().graphs.main.scope).toBeNull();
    expect(useAppStore.getState().graphs.main.selected).toBeNull();
    expect((toggle() as HTMLButtonElement).disabled).toBe(false);
    r.unmount();
    useAppStore.setState({ active: '', graphs: {}, base: null, diff: NO_DIFF });
    window.history.replaceState(null, '', '#graph=main&scope=story-old-wallet&node=story-old-wallet&colour=changes');
    renderChanges(diffPart());
    await settle();
    expect(useAppStore.getState().graphs.main.scope).toEqual({ type: 'node', id: 'story-old-wallet' });
    expect(useAppStore.getState().graphs.main.selected).toBe('story-old-wallet');
  });

  it('drops the Change filter when the base is cleared', async () => {
    renderChanges({ ...diffPart(), choose: true });
    await settle();
    await userSetup().click(toggle());
    await settle();
    await userSetup().click(screen.getByRole('button', { name: 'Show the changes' }));
    await settle();
    expect(useAppStore.getState().graphs.main.filters.changes).toEqual(['new', 'changed', 'removed']);
    act(() => void chooseBase(null));
    await settle();
    expect(useAppStore.getState().diff.base).toBeNull();
    expect(useAppStore.getState().graphs.main.filters.changes).toEqual([]);
  });

  it('drops a read of the diff that a newer choice of the base has replaced, also a choice of no base', async () => {
    const served = (): PageDiff => ({ ...diffPart(), choose: true });
    let finish!: (page: PageDiff) => void;
    const slow = () => new Promise<PageDiff>((resolve) => void (finish = resolve));
    hydrate(workspace, '', served());
    chooseBase('older');
    const open = loadDiff(slow);
    expect(useAppStore.getState().diff.busy).toBe(true);
    chooseBase(null);
    await loadDiff(slow);
    expect(useAppStore.getState().diff.base).toBeNull();
    finish({ ...diffPart({ base: 'older' }), choose: true });
    await open;
    expect(useAppStore.getState().base).toBeNull();
    expect(useAppStore.getState().diff.base).toBeNull();
    // The reader goes back to the base that the page shows while a read of another base is open.
    hydrate(workspace, '', served());
    chooseBase('older');
    const second = loadDiff(slow);
    chooseBase('main');
    finish({ ...diffPart({ base: 'older' }), choose: true });
    await second;
    expect(useAppStore.getState().base).toBe('main');
    expect(useAppStore.getState().diff.base).toBe('main');
    expect(useAppStore.getState().diff.busy).toBe(false);
  });

  it('keeps the choice of the reader to clear the base of the command after a reload', async () => {
    const served = (base = 'main'): PageDiff => ({ ...diffPart({ base }), choose: true });
    const reload = () => useAppStore.setState({ active: '', graphs: {}, base: null, diff: NO_DIFF });
    let r = renderChanges(served());
    await settle();
    act(() => void chooseBase(null));
    await settle();
    r.unmount();
    expect(storedState(store).base).toBeNull();
    expect(storedState(store).cleared).toBe('main');
    // The command still has the same base, and the reader cleared it: the page stays with no base.
    reload();
    r = renderChanges(served());
    await settle();
    expect(useAppStore.getState().base).toBeNull();
    expect(useAppStore.getState().diff.base).toBeNull();
    r.unmount();
    // The command has another base now: the base of the command wins.
    reload();
    r = renderChanges(served('v2'));
    await settle();
    expect(useAppStore.getState().base).toBe('v2');
    expect(useAppStore.getState().diff.base).toBe('v2');
    r.unmount();
    // A reader who never cleared the base keeps the base of the command.
    store.clear();
    reload();
    r = renderChanges(served());
    await settle();
    r.unmount();
    expect(storedState(store).cleared).toBeUndefined();
    reload();
    renderChanges(served());
    await settle();
    expect(useAppStore.getState().base).toBe('main');
  });
});

describe('req-graph-diff-view: views', () => {
  it('uses the diff of a view that has its own model, so a removed node has the parents of that view', () => {
    const altProfile = viewProfile(model.profile, { parents: { story: [['follows']] } });
    const altModel = buildModel(current, altProfile);
    const altDiff = graphDiff(base(), current, altProfile);
    const mainDiff = graphDiff(base(), current, profile);
    expect(mainDiff.removed.find((n) => n.id === 'story-old-wallet')!.parents).toEqual(['epic-checkout']);
    expect(altDiff.removed.find((n) => n.id === 'story-old-wallet')!.parents).toEqual(['story-pay-by-card']);
    const data: WorkspaceData = {
      title: 'changes',
      graphs: [{ id: 'main', label: model.profile.project, model }],
      views: [
        { id: 'main', label: 'Main', graph: 'main' },
        { id: 'alt', label: 'Alt', graph: 'main', model: altModel },
      ],
    };
    // The graph has no removed node in the page of the test. Only the diff of the view has one, so the link shows which diff the view reads.
    const none = graphDiff(current, current, profile);
    hydrate(data, '#graph=alt&scope=story-old-wallet&colour=changes', { base: 'main', choose: false, graphs: { main: none }, views: { alt: altDiff } });
    expect(useAppStore.getState().graphs.alt.scope).toEqual({ type: 'node', id: 'story-old-wallet' });
    expect(useAppStore.getState().graphs.main.scope).toBeNull();
  });
});
