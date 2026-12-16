// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the status review (req-status-review): the queue in the order of the table, the link, the item with its details,
// the steps, the state change as a pending decision, and the read-only page. The fetch of the page is a mock of serve.
// Each test runs with the 2 invented profiles of the review helper, which have other lifecycle fields and other states.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import { TOKEN_HEADER, setDecisionsToken } from '@/lib/decisions-source';
import { formatLink, parseLink } from '@/lib/link';
import { resetSignoff, setPageReader } from '@/lib/signoff-store';
import { applyLink, linkOf, patchGraph, useAppStore } from '@/lib/store';
import { setSourceHost } from '@/lib/source';
import { STATES, freshServer, mockSignoff, pending, reviewFixture, statusVariants, type MockServer, type ReviewFixture } from '../helpers/review-app';
import { installStorage, settle } from './harness';
import { setPhone } from './setup';

let server: MockServer;

beforeEach(() => {
  installStorage();
  window.history.replaceState(null, '', '/');
  resetSignoff();
  setDecisionsToken('tok');
  server = freshServer('Invented');
  mockSignoff(server);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setDecisionsToken(undefined);
  resetSignoff();
  setSourceHost({ live: false });
});

// The lifecycle values of the nodes of the fixture. The states differ in each variant.
const life = (id: string): Record<string, string> => ({ 'n-signed': STATES[id][1], 'n-outdated': STATES[id][0], 'n-new': STATES[id][0], 'n-return': STATES[id][2], 'n-plain': STATES[id][0] });
const fixtureOf = (v: ReturnType<typeof statusVariants>[number]): ReviewFixture => reviewFixture(v, { files: true, life: life(v.label) });

async function open(f: ReviewFixture, options: { scope?: boolean; on?: boolean } = {}) {
  setPhone(false);
  // Each page starts with an empty storage, so the state of an earlier page does not come back.
  installStorage();
  window.history.replaceState(null, '', '/');
  render(<App data={f.data} />);
  await settle();
  const user = userEvent.setup();
  if (options.scope !== false) act(() => patchGraph('main', { scope: { type: 'all' } }));
  await settle();
  if (options.on !== false) {
    await user.click(screen.getByTestId('status-review-toggle'));
    await settle();
  }
  return user;
}

const item = () => screen.getByTestId('status-item');
const current = () => item().getAttribute('data-node')!;
const position = () => screen.getByTestId('review-position').textContent!;
const stateButton = (state: string) => document.querySelector(`[data-state-value="${state}"]`) as HTMLButtonElement;
const shown = (f: ReviewFixture, id: string): string => f.data.graphs[0].model.nodes.find((n) => n.id === id)!.signoff!.fingerprint;

// The ids that the review shows when a person steps from the first item to the last.
async function walkAll(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
  const seen = [current()];
  const total = Number(/of (\d+)/.exec(position())![1]);
  for (let i = 1; i < total; i++) {
    await user.click(screen.getByRole('button', { name: /Next node/ }));
    seen.push(current());
  }
  return seen;
}

// Steps to the item with the id, from the first item with the Next button. It fails after the last item.
async function goTo(user: ReturnType<typeof userEvent.setup>, id: string): Promise<void> {
  const total = Number(/of (\d+)/.exec(position())![1]);
  for (let i = 0; i < total && !position().startsWith('1 of'); i++) await user.click(screen.getByRole('button', { name: /Previous node/ }));
  for (let i = 0; i < total && current() !== id; i++) await user.click(screen.getByRole('button', { name: /Next node/ }));
  expect(current()).toBe(id);
}

// The ids of the rows of the Table view, in the order that it shows.
// The nodes of the fixture that take a lifecycle state: no part and no check.
const stateNodes = (f: ReviewFixture): string[] => f.data.graphs[0].model.nodes.filter((n) => !['part', 'check'].includes(f.v.profile.kinds.find((k) => k.id === n.kind)?.role ?? '')).map((n) => n.id);

const tableIds = (): string[] => [...document.querySelectorAll('[data-testid="table-view"] tbody tr')].map((r) => r.querySelectorAll('td')[2].textContent!);

describe('req-status-review: queue', () => {
  it('queue: the review lists the nodes of the scope and the filters in the order of the table, with the number of nodes and the position', async () => {
    for (const v of statusVariants()) {
      for (const sort of [[{ id: 'title', desc: false }], [{ id: 'id', desc: true }], [{ id: 'kind', desc: false }]]) {
        const f = fixtureOf(v);
        const user = await open(f, { on: false });
        act(() => patchGraph('main', { view: 'table', sort }));
        await settle();
        const expected = tableIds().filter((id) => stateNodes(f).includes(id));
        expect(expected.length).toBeGreaterThan(3);
        await user.click(screen.getByTestId('status-review-toggle'));
        await settle();
        expect(position()).toBe(`1 of ${expected.length}`);
        expect(await walkAll(user)).toEqual(expected);
        expect(position()).toBe(`${expected.length} of ${expected.length}`);
        // A kind filter and a lifecycle filter shorten the list, and the order stays the one of the table.
        act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner], lifecycles: [life(v.label)['n-new']] } }));
        await settle();
        const kept = ['n-new', 'n-outdated'];
        // The review keeps its place by id, so the item that stays in the list is still the current one.
        expect(position()).toMatch(new RegExp(` of ${kept.length}$`));
        while (!position().startsWith('1 of')) await user.click(screen.getByRole('button', { name: /Previous node/ }));
        expect((await walkAll(user)).sort()).toEqual(kept);
        cleanup();
      }
    }
  });

  it('queue: a view with no scope and no walk takes the nodes of the whole graph, and says so', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f, { scope: false });
      expect(Number(/of (\d+)/.exec(position())![1])).toBe(stateNodes(f).length);
      expect(screen.getByText(/no scope, so the review takes the nodes of the whole graph/)).toBeTruthy();
      expect((await walkAll(user)).length).toBe(stateNodes(f).length);
      cleanup();
    }
  });

  it('queue: a scope with nodes and their parts and checks gives only the nodes that take a lifecycle state', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f);
      const nodes = f.data.graphs[0].model.nodes;
      const roles = new Map(v.profile.kinds.map((k) => [k.id, k.role]));
      const noState = nodes.filter((n) => ['part', 'check'].includes(roles.get(n.kind) ?? ''));
      expect(noState.length).toBeGreaterThan(0);
      const seen = await walkAll(user);
      expect(seen.length).toBe(nodes.length - noState.length);
      expect(seen.some((id) => noState.some((n) => n.id === id))).toBe(false);
      expect(position()).toBe(`${seen.length} of ${seen.length}`);
      cleanup();
    }
  });

  it('queue: the review keeps its place by the id of the item, and a list that gets shorter moves it to the item at the same place', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    const user = await open(f);
    await user.click(screen.getByRole('button', { name: /Next node/ }));
    await user.click(screen.getByRole('button', { name: /Next node/ }));
    const id = current();
    expect(position()).toMatch(/^3 of /);
    // A new filter keeps the item when it stays in the list.
    act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner, 'condition'] } }));
    await settle();
    expect(current()).toBe(id);
    // The item leaves the list. The review shows the item at the same place, or the last one.
    act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner], lifecycles: [STATES[v.label][2]] } }));
    await settle();
    expect(current()).toBe('n-return');
    expect(position()).toBe('1 of 1');
  });
});

describe('req-status-review: link', () => {
  it('link: formatLink and parseLink round-trip the review flag and the kind and lifecycle filters, and an old link reads as before', () => {
    const values = { graph: 'main', scope: 'a b', review: 'status' as const, kinds: ['x&y', 'z'], lifecycles: ['on,off'] };
    const hash = formatLink(values);
    expect(hash).toBe('#graph=main&scope=a%20b&review=status&kind=x%26y&kind=z&lifecycle=on%2Coff');
    expect(parseLink(hash)).toEqual(values);
    expect(formatLink({ graph: 'main', review: 'status' })).toBe('#graph=main&review=status');
    expect(parseLink('#graph=main&scope=s&node=n&base=b&colour=changes')).toEqual({ graph: 'main', scope: 's', node: 'n', base: 'b', colour: 'changes' });
    expect(parseLink('#review=other&kind=&kind=a&kind=a')).toEqual({ kinds: ['a'] });
    expect(formatLink({ graph: 'main', kinds: [], lifecycles: [] })).toBe('#graph=main');
  });

  it('link: the address holds the review, the scope and the filters, and a link opens the same review on a page with other filters and a walk', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f, { on: false });
      act(() => patchGraph('main', { scope: { type: 'node', id: 'n-signed' }, filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner], lifecycles: [STATES[v.label][1]] } }));
      await user.click(screen.getByTestId('status-review-toggle'));
      await settle();
      const link = linkOf();
      expect(link).toMatchObject({ graph: 'main', scope: 'n-signed', review: 'status', kinds: [v.names.owner], lifecycles: [STATES[v.label][1]] });
      const hash = formatLink(link);
      expect(window.location.hash).toBe(hash);
      expect(hash).toContain(`&review=status&kind=${v.names.owner}&lifecycle=${STATES[v.label][1]}`);
      const sent = position();
      // A second page with another stored state: other filters, another scope and the review off.
      cleanup();
      cleanup();
      window.history.replaceState(null, '', '/');
      const other = fixtureOf(v);
      await open(other, { on: false });
      act(() => patchGraph('main', { scope: { type: 'node', id: 'n-new' }, filters: { ...useAppStore.getState().graphs.main.filters, q: 'x', kinds: ['condition'], lifecycles: [STATES[v.label][0]], deliveries: ['d'] } }));
      act(() => applyLink(parseLink(hash)));
      await settle();
      const g = useAppStore.getState().graphs.main;
      expect(g.statusReview).toBe(true);
      expect(g.scope).toEqual({ type: 'node', id: 'n-signed' });
      expect(g.filters.kinds).toEqual([v.names.owner]);
      expect(g.filters.lifecycles).toEqual([STATES[v.label][1]]);
      expect(g.filters.q).toBe('');
      expect(g.filters.deliveries).toEqual([]);
      expect(position()).toBe(sent);
      // A link with the review and no filter means no filter, and no scope means the whole graph.
      act(() => applyLink(parseLink('#graph=main&review=status')));
      await settle();
      expect(useAppStore.getState().graphs.main.scope).toBeNull();
      expect(useAppStore.getState().graphs.main.filters.kinds).toEqual([]);
      cleanup();
    }
  });
});

describe('req-status-review: summary', () => {
  it('summary: an item shows the kind, the id, the title, the statement and the lifecycle state, and Expand shows the details of the node as the details panel does', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f);
      act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner] } }));
      await settle();
      await goTo(user, 'n-signed');
      const node = f.data.graphs[0].model.nodes.find((n) => n.id === 'n-signed')!;
      const card = within(item());
      expect(card.getByText(node.kind, { exact: false })).toBeTruthy();
      expect(card.getByText('n-signed')).toBeTruthy();
      expect(card.getByText(node.title)).toBeTruthy();
      expect(card.getByText(node.statement)).toBeTruthy();
      expect(card.getByTestId('item-state').textContent).toBe(STATES[v.label][1]);
      expect(card.queryByTestId('item-details')).toBeNull();
      await user.click(card.getByRole('button', { name: 'Expand' }));
      const expanded = within(card.getByTestId('item-details')).getByTestId('details-panel');
      expect(expanded.textContent).toContain(node.title);
      expect(expanded.textContent).toContain('Signed off by Alice Example');
      // The side panel shows the same content for the same node.
      act(() => patchGraph('main', { selected: 'n-signed' }));
      await settle();
      const side = screen.getAllByTestId('details-panel').find((p) => !expanded.contains(p) && p !== expanded)!;
      expect(side.textContent).toBe(expanded.textContent);
      await user.click(card.getByRole('button', { name: 'Collapse' }));
      expect(card.queryByTestId('item-details')).toBeNull();
      cleanup();
    }
  });
});

describe('req-status-review: step', () => {
  it('step: Next and Previous and the keys J and K move the review, and a key in a text field does not', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    const user = await open(f);
    const first = current();
    expect(screen.getByRole('button', { name: /Previous node/ }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: /Next node/ }));
    const second = current();
    expect(second).not.toBe(first);
    expect(position()).toMatch(/^2 of /);
    await user.click(screen.getByRole('button', { name: /Previous node/ }));
    expect(current()).toBe(first);
    fireEvent.keyDown(window, { key: 'j' });
    expect(current()).toBe(second);
    fireEvent.keyDown(window, { key: 'J' });
    expect(position()).toMatch(/^3 of /);
    fireEvent.keyDown(window, { key: 'k' });
    expect(current()).toBe(second);
    // A key with a modifier is not a step.
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    expect(current()).toBe(second);
    // A key in a field, a text area, a select and an element that a person can edit is not a step.
    for (const make of [() => document.createElement('input'), () => document.createElement('textarea'), () => document.createElement('select'), () => Object.assign(document.createElement('div'), { contentEditable: 'true' })]) {
      const field = make();
      document.body.appendChild(field);
      field.focus();
      fireEvent.keyDown(field, { key: 'j' });
      fireEvent.keyDown(field, { key: 'k' });
      expect(current()).toBe(second);
      field.remove();
    }
    // The last item has no Next, and the key does nothing there.
    const total = Number(/of (\d+)/.exec(position())![1]);
    for (let i = 2; i < total + 3; i++) fireEvent.keyDown(window, { key: 'j' });
    expect(position()).toBe(`${total} of ${total}`);
    expect(screen.getByRole('button', { name: /Next node/ }).hasAttribute('disabled')).toBe(true);
  });
});

describe('req-status-review: set-state', () => {
  it('set-state: a state button sends the state with the fingerprint of the node, shows the pending change with Withdraw, counts it in the bar and moves to the next item', async () => {
    for (const v of statusVariants()) {
      server = freshServer('Invented');
      mockSignoff(server);
      const f = fixtureOf(v);
      const user = await open(f);
      act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner] } }));
      await settle();
      await goTo(user, 'n-new');
      const at = position();
      // The state that the node has is not a choice. The other states of the profile are.
      expect(stateButton(STATES[v.label][0]).hasAttribute('disabled')).toBe(true);
      expect(Object.keys(Object.fromEntries([...document.querySelectorAll('[data-state-value]')].map((b) => [b.getAttribute('data-state-value'), 1])))).toEqual(STATES[v.label]);
      await user.click(stateButton(STATES[v.label][1]));
      await settle();
      const post = server.posts.at(-1)!;
      expect(post.path).toBe('/api/signoff/state');
      expect(post.body).toEqual({ graph: 'main', node: 'n-new', state: STATES[v.label][1], from: STATES[v.label][0], fingerprint: shown(f, 'n-new') });
      expect(post.headers[TOKEN_HEADER]).toBe('tok');
      // The review moved on, and the bar counts the state change.
      expect(current()).not.toBe('n-new');
      expect(position()).not.toBe(at);
      expect(screen.getByTestId('bar-states').textContent).toContain('1');
      expect(screen.getByTestId('bar-signoffs').textContent).toContain('0');
      await user.click(screen.getByRole('button', { name: /Previous node/ }));
      expect(current()).toBe('n-new');
      expect(within(screen.getByTestId('pending-state')).getByText(`Pending state: ${STATES[v.label][1]}`)).toBeTruthy();
      await user.click(screen.getByTestId('bar-states'));
      expect(screen.getByTestId('bar-item').textContent).toContain(`New state: ${STATES[v.label][1]}`);
      await user.keyboard('{Escape}');
      // A sign-off request of the same node does not clear the state change, and Withdraw takes only the state change.
      await user.click(within(item()).getByRole('button', { name: /Withdraw/ }));
      await settle();
      expect(server.posts.at(-1)).toMatchObject({ path: '/api/signoff/withdraw', body: { graph: 'main', node: 'n-new', action: 'state' } });
      expect(screen.queryByTestId('pending-state')).toBeNull();
      expect(screen.getByTestId('bar-states').hasAttribute('disabled')).toBe(true);
      // The commit button saves the state change with the other decisions.
      await user.click(stateButton(STATES[v.label][2]));
      await settle();
      await user.click(screen.getByRole('button', { name: /Commit/ }));
      await settle();
      expect(server.commits).toBe(1);
      expect(screen.getByTestId('commit-done').textContent).toContain('1 with a new state');
      cleanup();
    }
  });

  it('set-state: shows the error of a node that changed after the item showed it, offers the state control for a node of a kind with no sign-off, and offers none for a node with a changed file', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    const reload = vi.fn();
    setPageReader(reload);
    const user = await open(f);
    await goTo(user, 'n-new');
    server.fail['/api/signoff/state'] = { status: 409, error: 'The node changed after the page showed it. The change is not saved. Read the node again, and then set the state.' };
    await user.click(stateButton(STATES[v.label][1]));
    await settle();
    expect(screen.getByTestId('state-error').textContent).toContain('The node changed after the page showed it.');
    expect(reload).toHaveBeenCalled();
    expect(server.payload.graphs[0].pending).toEqual([]);
    // A node of a kind that is not in signoff.kinds has a lifecycle, so it has the state control.
    await goTo(user, 'n-plain');
    expect(screen.getByTestId('state-control')).toBeTruthy();
    await user.click(stateButton(STATES[v.label][1]));
    await settle();
    expect(server.posts.at(-1)!.body).toEqual({ graph: 'main', node: 'n-plain', state: STATES[v.label][1], from: STATES[v.label][0], fingerprint: f.data.graphs[0].model.nodes.find((n) => n.id === 'n-plain')!.fingerprint });
    expect(f.data.graphs[0].model.nodes.find((n) => n.id === 'n-plain')!.signoff).toBeUndefined();
    // A node whose file has changes takes no state change, and the item names the file.
    server.payload.graphs[0].changed = ['n-signed'];
    act(() => useAppStore.setState({}));
    await goTo(user, 'n-signed');
    await act(async () => void (await (await import('@/lib/signoff-store')).loadSignoff()));
    await settle();
    expect(screen.getByTestId('state-block').textContent).toContain('graph/n-signed.yaml');
    expect(document.querySelector('[data-state-value]')).toBeNull();
  });
});

describe('req-status-review: read-only', () => {
  it('read-only: a page with no token of serve shows the items and the details and no state control, and makes no request', async () => {
    for (const v of statusVariants()) {
      setDecisionsToken(undefined);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const f = fixtureOf(v);
      const user = await open(f);
      expect(position()).toMatch(/^1 of /);
      expect(screen.getByTestId('review-read-only').textContent).toContain('no state control');
      expect(screen.queryByTestId('state-control')).toBeNull();
      expect(document.querySelector('[data-state-value]')).toBeNull();
      expect(screen.queryByTestId('signoff-bar')).toBeNull();
      await user.click(within(item()).getByRole('button', { name: 'Expand' }));
      expect(within(item()).getByTestId('details-panel')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: /Next node/ }));
      expect(position()).toMatch(/^2 of /);
      expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/signoff/state'), expect.anything());
      expect(server.posts).toEqual([]);
      cleanup();
    }
  });
});

const hashChange = async (hash: string) => {
  window.history.replaceState(null, '', `/${hash}`);
  act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')));
  await settle();
};

describe('req-status-review: link-exact', () => {
  it('link-exact: a status review link names its whole set, so a link with no scope, depth, kind, lifecycle or colour key clears them on a page that shows them, also by a change of the hash', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      await open(f, { on: false });
      const [, live] = STATES[v.label];
      await hashChange(`#graph=main&scope=n-signed&depth=1&review=status&kind=${v.names.owner}&lifecycle=${live}`);
      let g = useAppStore.getState().graphs.main;
      expect(g).toMatchObject({ statusReview: true, scope: { type: 'node', id: 'n-signed' }, depth: 1 });
      expect(g.filters.kinds).toEqual([v.names.owner]);
      await hashChange('#graph=main&review=status');
      g = useAppStore.getState().graphs.main;
      expect(g.statusReview).toBe(true);
      expect(g.scope).toBeNull();
      expect(g.depth).toBeNull();
      expect(g.filters.kinds).toEqual([]);
      expect(g.filters.lifecycles).toEqual([]);
      cleanup();
    }
  });

  it('link-exact: a status review link with no colour key turns the Changes mode of the page off, and a link with the colour key turns it on', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      await open(f, { on: false });
      act(() => patchGraph('main', { changes: true }));
      act(() => applyLink(parseLink('#graph=main&review=status')));
      await settle();
      expect(useAppStore.getState().graphs.main).toMatchObject({ statusReview: true, changes: false });
      expect(linkOf().colour).toBeUndefined();
      act(() => applyLink(parseLink('#graph=main&review=status&colour=changes')));
      await settle();
      expect(useAppStore.getState().graphs.main.changes).toBe(true);
      cleanup();
    }
  });

  it('link-exact: a status review link keeps a kind and a lifecycle state that no node has now, so the queue is empty and not the whole graph', async () => {
    for (const v of statusVariants()) {
      const f = reviewFixture(v, { files: true, life: {} });
      await open(f, { on: false });
      const unused = STATES[v.label][2];
      expect(f.data.graphs[0].model.nodes.some((n) => n.lifecycle === unused)).toBe(false);
      act(() => applyLink(parseLink(`#graph=main&review=status&lifecycle=${unused}`)));
      await settle();
      expect(useAppStore.getState().graphs.main.filters.lifecycles).toEqual([unused]);
      expect(position()).toBe('0 nodes');
      expect(window.location.hash).toContain(`lifecycle=${unused}`);
      cleanup();
    }
  });
});

describe('req-status-review: link-depth', () => {
  it('link-depth: the link of a status review holds the depth of the scope, and a page that opens the link restores it', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f, { on: false });
      act(() => patchGraph('main', { scope: { type: 'node', id: 'n-signed' }, depth: 1 }));
      await user.click(screen.getByTestId('status-review-toggle'));
      await settle();
      expect(linkOf()).toMatchObject({ scope: 'n-signed', depth: 1 });
      const hash = formatLink(linkOf());
      expect(hash).toContain('&depth=1&');
      expect(parseLink(hash).depth).toBe(1);
      expect(parseLink('#graph=main&depth=x').depth).toBeUndefined();
      const sent = position();
      cleanup();
      await open(fixtureOf(v), { on: false });
      act(() => applyLink(parseLink(hash)));
      await settle();
      expect(useAppStore.getState().graphs.main).toMatchObject({ scope: { type: 'node', id: 'n-signed' }, depth: 1 });
      expect(position()).toBe(sent);
      // A scope with no depth has no depth key.
      act(() => patchGraph('main', { depth: null }));
      expect(linkOf().depth).toBeUndefined();
      cleanup();
    }
  });
});

describe('req-status-review: cursor', () => {
  it('cursor: the review stores the shown item and its position at once, and a page that starts from the stored state shows the same item', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f);
      expect(useAppStore.getState().graphs.main).toMatchObject({ reviewNode: current(), reviewPos: 0 });
      await goTo(user, 'n-return');
      const at = position();
      expect(useAppStore.getState().graphs.main.reviewNode).toBe('n-return');
      await settle();
      // The page reloads, for example when a committed file changes. The storage and the address stay.
      cleanup();
      render(<App data={fixtureOf(v).data} />);
      await settle();
      expect(current()).toBe('n-return');
      expect(position()).toBe(at);
      cleanup();
    }
  });
});

describe('req-status-review: advance-guard', () => {
  it('advance-guard: after a state request the review advances only when the node that was sent is still the current item', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    const real = globalThis.fetch;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal('fetch', (url: string, init?: any) => (url === '/api/signoff/state' ? gate.then(() => real(url, init)) : real(url, init)));
    const user = await open(f);
    await goTo(user, 'n-new');
    const sent = position();
    void user.click(stateButton(STATES[v.label][1]));
    await settle();
    // The person steps on while the request runs.
    await user.click(screen.getByRole('button', { name: /Next node/ }));
    const there = current();
    expect(there).not.toBe('n-new');
    release();
    await settle();
    expect(server.posts.at(-1)!.path).toBe('/api/signoff/state');
    expect(current()).toBe(there);
    expect(position()).not.toBe(sent);
    cleanup();
  });
});

describe('req-status-review: bar-state', () => {
  it('bar-state: opening a node from the list of state changes closes the status review and shows the node in the explorer', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    server.payload.graphs[0].pending = [pending('n-new', 'state', { state: STATES[v.label][1], from: STATES[v.label][0] })];
    const user = await open(f);
    await user.click(screen.getByTestId('bar-states'));
    await user.click(within(screen.getByTestId('bar-item')).getByRole('button'));
    await settle();
    const g = useAppStore.getState().graphs.main;
    expect(g.statusReview).toBe(false);
    expect(g.review).toBe(false);
    expect(screen.queryByTestId('status-review')).toBeNull();
    expect(g.selected).toBe('n-new');
    cleanup();
  });

  it('bar-state: a pending state change shows the label of the vocabulary of its own graph and not the one of the active view', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    const code = STATES[v.label][1];
    const other = structuredClone(f.data.graphs[0]);
    other.id = 'other';
    other.label = 'Other';
    other.model.profile = { ...other.model.profile, vocabularies: { life: { label: 'Life', definition: 'The states.', concepts: [{ code, label: 'Ready to build' }] } }, fieldVocabularies: { [other.model.profile.lifecycle.field]: 'life' } };
    f.data.graphs.push(other);
    server.payload.graphs.push({ id: 'other', label: 'Other', pending: [pending('n-new', 'state', { state: code, from: STATES[v.label][0] })], changed: [] });
    await open(f, { on: false });
    await settle();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('bar-states'));
    expect(screen.getByTestId('bar-item').textContent).toContain('New state: Ready to build');
    cleanup();
  });
});
