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
import { fixtureModel, installStorage, renderApp, settle } from './harness';
import { setLayout, setPhone } from './setup';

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

const cards = (): string[] => [...document.querySelectorAll('[data-testid="status-item"]')].map((e) => e.getAttribute('data-node')!);
const card = (id: string) => document.querySelector(`[data-testid="status-item"][data-node="${id}"]`) as HTMLElement;
const focused = () => document.querySelector('[data-testid="status-item"][data-focused="true"]')?.getAttribute('data-node');
const setLine = () => screen.getByTestId('review-set').textContent!;
const stateButton = (state: string, id?: string) => (id ? card(id) : document).querySelector(`[data-state-value="${state}"]`) as HTMLButtonElement;
const shown = (f: ReviewFixture, id: string): string => f.data.graphs[0].model.nodes.find((n) => n.id === id)!.signoff!.fingerprint;

// The nodes of the fixture that take a lifecycle state: no part and no check.
const stateNodes = (f: ReviewFixture): string[] => f.data.graphs[0].model.nodes.filter((n) => !['part', 'check'].includes(f.v.profile.kinds.find((k) => k.id === n.kind)?.role ?? '')).map((n) => n.id);

// The ids of the rows of the Table view, in the order that it shows.
const tableIds = (): string[] => [...document.querySelectorAll('[data-testid="table-view"] tbody tr')].map((r) => r.querySelectorAll('td')[2].textContent!);

describe('req-status-review: queue', () => {
  it('queue: the review shows the nodes of the scope and the filters as a list of cards in the order of the table, with the number of nodes in the set line', async () => {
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
        expect(cards()).toEqual(expected);
        expect(setLine()).toContain(`${expected.length} nodes`);
        // A kind filter and a lifecycle filter shorten the list, and the order stays the one of the table.
        act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner], lifecycles: [life(v.label)['n-new']] } }));
        await settle();
        expect(cards().sort()).toEqual(['n-new', 'n-outdated']);
        expect(screen.queryByTestId('review-position')).toBeNull();
        expect(screen.queryByRole('button', { name: /Next node|Previous node/ })).toBeNull();
        cleanup();
      }
    }
  });

  it('queue: a view with no scope and no walk takes the nodes of the whole graph, and says so', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      await open(f, { scope: false });
      expect(cards().sort()).toEqual(stateNodes(f).sort());
      expect(setLine()).toContain('Whole graph');
      expect(screen.getByText(/no scope, so the review takes the nodes of the whole graph/)).toBeTruthy();
      cleanup();
    }
  });

  it('queue: a scope with nodes and their parts and checks gives only the cards of the nodes that take a lifecycle state', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      await open(f);
      const nodes = f.data.graphs[0].model.nodes;
      const noState = nodes.filter((n) => !stateNodes(f).includes(n.id));
      expect(noState.length).toBeGreaterThan(0);
      expect(cards().length).toBe(nodes.length - noState.length);
      expect(cards().some((id) => noState.some((n) => n.id === id))).toBe(false);
      cleanup();
    }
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
      const sent = cards();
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
      expect(cards()).toEqual(sent);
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
  it('summary: a card shows the kind, the id, the title, the statement and the lifecycle state, and Expand shows the other fields, the parts and the links of the node once each, with no repeated header or statement, no action of the explorer and no empty section', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f);
      act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner] } }));
      await settle();
      const node = f.data.graphs[0].model.nodes.find((n) => n.id === 'n-signed')!;
      const inCard = within(card('n-signed'));
      expect(inCard.getByText(node.kind, { exact: false })).toBeTruthy();
      expect(inCard.getByText('n-signed')).toBeTruthy();
      expect(inCard.getByText(node.title)).toBeTruthy();
      expect(inCard.getByText(node.statement)).toBeTruthy();
      expect(inCard.getByTestId('item-state').textContent).toBe(STATES[v.label][1]);
      expect(inCard.queryByTestId('item-details')).toBeNull();
      await user.click(inCard.getByRole('button', { name: 'Expand' }));
      const expanded = within(inCard.getByTestId('item-details')).getByTestId('details-panel');
      // The expanded part does not repeat the kind, the title, the id and the statement, and it has no action of the explorer.
      expect(inCard.getAllByText(node.title)).toHaveLength(1);
      expect(inCard.getAllByText(node.statement)).toHaveLength(1);
      expect(inCard.getAllByText('n-signed')).toHaveLength(1);
      expect(inCard.queryByRole('button', { name: /Scope to this node/ })).toBeNull();
      expect(inCard.queryByRole('button', { name: /Start a walk/ })).toBeNull();
      expect(within(expanded).queryByRole('heading', { level: 2 })).toBeNull();
      // The sections below the header show: the properties and a part of the node.
      expect(within(expanded).getByText('Properties')).toBeTruthy();
      expect(expanded.textContent).toContain('A change adds a line to the record.');
      expect(expanded.textContent).toContain('Alice Example');
      // The parts show in their own section, so no edge list repeats them.
      expect(within(expanded).queryByText('Incoming edges')).toBeNull();
      expect(within(expanded).queryByText('Outgoing edges')).toBeNull();
      await user.click(inCard.getByRole('button', { name: 'Collapse' }));
      expect(inCard.queryByTestId('item-details')).toBeNull();
      // A node that takes a sign-off and has none shows no empty sign-off section.
      await user.click(within(card('n-new')).getByRole('button', { name: 'Expand' }));
      const empty = within(card('n-new')).getByTestId('item-details');
      expect(within(empty).queryByText('Sign-off')).toBeNull();
      expect(empty.textContent).not.toContain('No sign-off.');
      cleanup();
    }
  });

  it('summary: an expanded card shows the parent, each part exactly once, and each linked node once', async () => {
    const model = fixtureModel('product');
    const story = model.nodes.find((n) => n.id === 'story-pay-by-card')!;
    const names = (ids: string[]) => ids.map((id) => model.nodes.find((n) => n.id === id)!.title);
    const parent = names(story.parents);
    const parts = model.nodes.filter((n) => n.id.startsWith('story-pay-by-card#')).map((n) => n.statement);
    const linked = names(model.edges.filter((e) => e.s === story.id && e.k === 'complies').map((e) => e.t));
    expect(parent.length).toBe(1);
    expect(parts.length).toBe(2);
    expect(linked.length).toBeGreaterThan(0);
    renderApp('product');
    act(() => patchGraph(useAppStore.getState().active, { scope: { type: 'all' }, statusReview: true }));
    await settle();
    const user = userEvent.setup();
    await user.click(within(card('story-pay-by-card')).getByRole('button', { name: 'Expand' }));
    const expanded = within(card('story-pay-by-card')).getByTestId('item-details');
    // Each name shows in 1 section only. A section can show a name in more than 1 element, for example a card with a title and a tooltip.
    const sections = [...expanded.querySelectorAll('section')];
    for (const name of [...parent, ...parts]) expect(sections.filter((x) => x.textContent!.includes(name)).length, name).toBe(1);
    // A linked node shows in its own section, and never in a list of edges or in a row of a rule that names it.
    for (const name of linked) {
      expect(sections.filter((x) => x.textContent!.includes(name)).length, name).toBe(1);
      for (const title of ['Outgoing edges', 'Incoming edges']) expect(sections.filter((x) => x.querySelector('h3')?.textContent?.startsWith(title) && x.textContent!.includes(name)), `${name} in ${title}`).toHaveLength(0);
    }
    cleanup();
  });
});

describe('req-status-review: step', () => {
  it('step: the keys J and K move the focus to the next and the previous card and scroll it into view, and a key in a text field does not', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    const scrolled: string[] = [];
    const real = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute('data-node') ?? '');
    };
    try {
      await open(f);
      const all = cards();
      expect(focused()).toBe(all[0]);
      fireEvent.keyDown(window, { key: 'j' });
      expect(focused()).toBe(all[1]);
      expect(scrolled.at(-1)).toBe(all[1]);
      fireEvent.keyDown(window, { key: 'J' });
      expect(focused()).toBe(all[2]);
      fireEvent.keyDown(window, { key: 'k' });
      expect(focused()).toBe(all[1]);
      // A key with a modifier does not move the focus.
      fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
      expect(focused()).toBe(all[1]);
      // A key in a field, a text area, a select and an element that a person can edit does not move the focus.
      for (const make of [() => document.createElement('input'), () => document.createElement('textarea'), () => document.createElement('select'), () => Object.assign(document.createElement('div'), { contentEditable: 'true' })]) {
        const field = make();
        document.body.appendChild(field);
        field.focus();
        fireEvent.keyDown(field, { key: 'j' });
        fireEvent.keyDown(field, { key: 'k' });
        expect(focused()).toBe(all[1]);
        field.remove();
      }
      // The focus stops at the first and at the last card.
      for (let i = 0; i < all.length + 3; i++) fireEvent.keyDown(window, { key: 'j' });
      expect(focused()).toBe(all.at(-1));
      for (let i = 0; i < all.length + 3; i++) fireEvent.keyDown(window, { key: 'k' });
      expect(focused()).toBe(all[0]);
      expect(card(all[0]).className).toContain('ring-2');
      expect(card(all[1]).className).not.toContain('ring-2');
    } finally {
      Element.prototype.scrollIntoView = real;
    }
  });
});

describe('req-status-review: set-state', () => {
  it('set-state: a state button sends the state with the fingerprint of the node, shows the pending change with Withdraw in the same card, counts it in the bar, and does not move the focus', async () => {
    for (const v of statusVariants()) {
      server = freshServer('Invented');
      mockSignoff(server);
      const f = fixtureOf(v);
      const user = await open(f);
      act(() => patchGraph('main', { filters: { ...useAppStore.getState().graphs.main.filters, kinds: [v.names.owner] } }));
      await settle();
      const before = cards();
      fireEvent.click(card('n-new'));
      expect(focused()).toBe('n-new');
      // The state that the node has is not a choice. The other states of the profile are.
      expect(stateButton(STATES[v.label][0], 'n-new').hasAttribute('disabled')).toBe(true);
      expect([...card('n-new').querySelectorAll('[data-state-value]')].map((b) => b.getAttribute('data-state-value'))).toEqual(STATES[v.label]);
      await user.click(stateButton(STATES[v.label][1], 'n-new'));
      await settle();
      const post = server.posts.at(-1)!;
      expect(post.path).toBe('/api/signoff/state');
      expect(post.body).toEqual({ graph: 'main', node: 'n-new', state: STATES[v.label][1], from: STATES[v.label][0], fingerprint: shown(f, 'n-new') });
      expect(post.headers[TOKEN_HEADER]).toBe('tok');
      // The card shows the pending change in place. Nothing advances, and the bar counts the state change.
      expect(focused()).toBe('n-new');
      expect(cards()).toEqual(before);
      expect(within(within(card('n-new')).getByTestId('pending-state')).getByText(`Pending state: ${STATES[v.label][1]}`)).toBeTruthy();
      expect(screen.getByTestId('bar-states').textContent).toContain('1');
      expect(screen.getByTestId('bar-signoffs').textContent).toContain('0');
      await user.click(screen.getByTestId('bar-states'));
      expect(screen.getByTestId('bar-item').textContent).toContain(`New state: ${STATES[v.label][1]}`);
      await user.keyboard('{Escape}');
      // Withdraw takes only the state change.
      await user.click(within(card('n-new')).getByRole('button', { name: /Withdraw/ }));
      await settle();
      expect(server.posts.at(-1)).toMatchObject({ path: '/api/signoff/withdraw', body: { graph: 'main', node: 'n-new', action: 'state' } });
      expect(screen.queryByTestId('pending-state')).toBeNull();
      expect(screen.getByTestId('bar-states').hasAttribute('disabled')).toBe(true);
      // The commit button saves the state change with the other decisions.
      await user.click(stateButton(STATES[v.label][2], 'n-new'));
      await settle();
      await user.click(screen.getByRole('button', { name: /Commit/ }));
      await settle();
      expect(server.commits).toBe(1);
      expect(screen.getByTestId('commit-done').textContent).toContain('1 with a new state');
      cleanup();
    }
  });

  it('set-state: shows the error of a node that changed after the card showed it, offers the state control for a node of a kind with no sign-off, and offers none for a node with a changed file', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    const reload = vi.fn();
    setPageReader(reload);
    const user = await open(f);
    server.fail['/api/signoff/state'] = { status: 409, error: 'The node changed after the page showed it. The change is not saved. Read the node again, and then set the state.' };
    await user.click(stateButton(STATES[v.label][1], 'n-new'));
    await settle();
    expect(within(card('n-new')).getByTestId('state-error').textContent).toContain('The node changed after the page showed it.');
    expect(reload).toHaveBeenCalled();
    expect(server.payload.graphs[0].pending).toEqual([]);
    // A node of a kind that is not in signoff.kinds has a lifecycle, so it has the state control.
    expect(within(card('n-plain')).getByTestId('state-control')).toBeTruthy();
    await user.click(stateButton(STATES[v.label][1], 'n-plain'));
    await settle();
    expect(server.posts.at(-1)!.body).toEqual({ graph: 'main', node: 'n-plain', state: STATES[v.label][1], from: STATES[v.label][0], fingerprint: f.data.graphs[0].model.nodes.find((n) => n.id === 'n-plain')!.fingerprint });
    expect(f.data.graphs[0].model.nodes.find((n) => n.id === 'n-plain')!.signoff).toBeUndefined();
    // A node whose file has changes takes no state change, and the card names the file.
    server.payload.graphs[0].changed = ['n-signed'];
    act(() => useAppStore.setState({}));
    await act(async () => void (await (await import('@/lib/signoff-store')).loadSignoff()));
    await settle();
    expect(within(card('n-signed')).getByTestId('state-block').textContent).toContain('graph/n-signed.yaml');
    expect(card('n-signed').querySelector('[data-state-value]')).toBeNull();
  });
});

describe('req-status-review: read-only', () => {
  it('read-only: a page with no token of serve shows the cards and the details and no state control, and makes no request', async () => {
    for (const v of statusVariants()) {
      setDecisionsToken(undefined);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const f = fixtureOf(v);
      const user = await open(f);
      expect(cards().length).toBeGreaterThan(1);
      expect(screen.getByTestId('review-read-only').textContent).toContain('no state control');
      expect(screen.queryByTestId('state-control')).toBeNull();
      expect(document.querySelector('[data-state-value]')).toBeNull();
      expect(screen.queryByTestId('signoff-bar')).toBeNull();
      await user.click(within(card(cards()[0])).getByRole('button', { name: 'Expand' }));
      expect(within(card(cards()[0])).getByTestId('details-panel')).toBeTruthy();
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
      expect(cards()).toEqual([]);
      expect(setLine()).toContain('0 nodes');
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
      const sent = cards();
      cleanup();
      await open(fixtureOf(v), { on: false });
      act(() => applyLink(parseLink(hash)));
      await settle();
      expect(useAppStore.getState().graphs.main).toMatchObject({ scope: { type: 'node', id: 'n-signed' }, depth: 1 });
      expect(cards()).toEqual(sent);
      // A scope with no depth has no depth key.
      act(() => patchGraph('main', { depth: null }));
      expect(linkOf().depth).toBeUndefined();
      cleanup();
    }
  });
});

describe('req-status-review: cursor', () => {
  it('cursor: the review stores the focused card at once, and a page that starts from the stored state focuses the same card and scrolls to it', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      await open(f);
      expect(useAppStore.getState().graphs.main).toMatchObject({ reviewNode: focused(), reviewPos: 0 });
      fireEvent.click(card('n-return'));
      expect(useAppStore.getState().graphs.main.reviewNode).toBe('n-return');
      await settle();
      // The page reloads, for example when a committed file changes. The storage and the address stay.
      cleanup();
      const scrolled: string[] = [];
      const real = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this.getAttribute('data-node') ?? '');
      };
      try {
        render(<App data={fixtureOf(v).data} />);
        await settle();
        expect(focused()).toBe('n-return');
        expect(scrolled).toContain('n-return');
      } finally {
        Element.prototype.scrollIntoView = real;
      }
      cleanup();
    }
  });
});

describe('req-status-review: focus', () => {
  it('focus: the review takes the page below the header with no tree, no filter bar, no details panel and no view switch, scope or base control, on a desktop and a phone, names its set in 1 line, and Close brings back the view with the same scope and filters', async () => {
    for (const v of statusVariants()) {
      const f = fixtureOf(v);
      const user = await open(f, { on: false });
      const kind = v.names.owner;
      act(() => patchGraph('main', { scope: { type: 'node', id: 'n-signed' }, filters: { ...useAppStore.getState().graphs.main.filters, kinds: [kind], lifecycles: [STATES[v.label][1]] } }));
      await settle();
      expect(document.querySelector('[data-testid="filter-bar"]')).toBeTruthy();
      const chrome = () => [screen.queryByRole('tablist', { name: 'View' }), screen.queryByTestId('scope-chip'), screen.queryByTestId('base-label')];
      expect(chrome().slice(0, 2).every(Boolean)).toBe(true);
      await user.click(screen.getByTestId('status-review-toggle'));
      await settle();
      expect(screen.getByTestId('status-review-toggle').getAttribute('aria-pressed')).toBe('true');
      expect(chrome()).toEqual([null, null, null]);
      for (const gone of ['filter-bar', 'tree-panel', 'details-panel']) expect(document.querySelector(`[data-testid="${gone}"]`)).toBeNull();
      expect(screen.queryByRole('navigation', { name: 'Side panels' })).toBeNull();
      expect(screen.getByTestId('signoff-bar')).toBeTruthy();
      const node = f.data.graphs[0].model.nodes.find((n) => n.id === 'n-signed')!;
      expect(setLine()).toBe(`${node.title} · Kind: ${f.data.graphs[0].model.profile.kinds.find((k) => k.id === kind)!.label} · Lifecycle: ${STATES[v.label][1]} · ${cards().length} ${cards().length === 1 ? 'node' : 'nodes'}`);
      expect(screen.getByTestId('status-review').firstElementChild!.className).toContain('max-w-[720px]');
      await user.click(screen.getByRole('button', { name: 'Close the status review' }));
      await settle();
      expect(screen.queryByTestId('status-review')).toBeNull();
      const g = useAppStore.getState().graphs.main;
      expect(g.statusReview).toBe(false);
      expect(g.scope).toEqual({ type: 'node', id: 'n-signed' });
      expect(g.filters.kinds).toEqual([kind]);
      expect(g.filters.lifecycles).toEqual([STATES[v.label][1]]);
      expect(document.querySelector('[data-testid="filter-bar"]')).toBeTruthy();
      expect(chrome().slice(0, 2).every(Boolean)).toBe(true);
      // The phone header hides the same controls, and the tree and details buttons, while the review is on.
      act(() => setPhone(true));
      await settle();
      expect(screen.getByRole('button', { name: 'Open the tree' })).toBeTruthy();
      act(() => patchGraph('main', { statusReview: true }));
      await settle();
      expect(screen.getByTestId('review-page')).toBeTruthy();
      expect(chrome()).toEqual([null, null, null]);
      expect(screen.queryByRole('button', { name: 'Open the tree' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Open the details' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Close the status review' }));
      await settle();
      expect(screen.getByRole('tablist', { name: 'View' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Open the tree' })).toBeTruthy();
      act(() => setPhone(false));
      cleanup();
    }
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

describe('req-signoff-commit: bar-narrow', () => {
  it('bar-narrow: on a page narrower than 1280 px the bar has 1 button with the number of pending decisions that lists them, and the Patch and Commit buttons, and a wide page keeps the 4 lists', async () => {
    const [v] = statusVariants();
    const f = fixtureOf(v);
    server.payload.graphs[0].pending = [pending('n-new', 'state', { state: STATES[v.label][1], from: STATES[v.label][0] }), pending('n-signed', 'signoff')];
    server.payload.graphs[0].changed = ['n-plain'];
    const user = await open(f);
    for (const id of ['bar-signoffs', 'bar-returns', 'bar-states', 'bar-others']) expect(screen.getByTestId(id)).toBeTruthy();
    expect(screen.queryByTestId('bar-pending')).toBeNull();
    // 800 px is a compact page and 375 px is a phone. Both get the same bar.
    for (const narrow of [() => setLayout('medium'), () => setPhone(true)]) {
      act(narrow);
      await settle();
      const bar = screen.getByTestId('signoff-bar');
      for (const id of ['bar-signoffs', 'bar-returns', 'bar-states', 'bar-others']) expect(screen.queryByTestId(id)).toBeNull();
      expect(within(bar).getAllByRole('button').map((b) => b.textContent!.trim())).toEqual(['2 pending', 'Patch', 'Commit']);
      await user.click(screen.getByTestId('bar-pending'));
      const lists = screen.getByTestId('bar-pending-lists');
      expect(within(lists).getByTestId('pending-signoffs').textContent).toContain('1 sign-off pending');
      expect(within(lists).getByTestId('pending-states').textContent).toContain('1 state change pending');
      expect(within(lists).getByTestId('pending-returns').textContent).toContain('0 returned for revision');
      expect(within(lists).getByTestId('pending-others').textContent).toContain('1 other changed node');
      expect(within(lists).getAllByTestId('bar-item').length).toBe(3);
      await user.keyboard('{Escape}');
      act(() => setPhone(false));
      await settle();
      expect(screen.getByTestId('bar-signoffs')).toBeTruthy();
    }
    cleanup();
  });
});

describe('req-status-review: focus', () => {
  it('focus: in the medium and the phone layout the header menu turns the review on, and the header then holds only the graph label and the menu', async () => {
    for (const v of statusVariants()) {
      for (const layout of ['medium', 'phone'] as const) {
        const user = await open(fixtureOf(v), { on: false });
        act(() => setLayout(layout));
        await settle();
        screen.getByRole('button', { name: 'Menu' }).focus();
        await user.keyboard('{Enter}');
        await user.click(await screen.findByTestId('status-review-menu-item'));
        await settle();
        expect(screen.getByTestId('review-page')).toBeTruthy();
        const header = screen.getByTestId('graph-label').closest('header')!;
        expect(within(header).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Menu']);
        expect(within(header).queryByRole('tablist')).toBeNull();
        expect(header.textContent).not.toMatch(/\d+ nodes?|\d+ edges?/);
        await user.click(screen.getByRole('button', { name: 'Close the status review' }));
        await settle();
        expect(screen.queryByTestId('review-page')).toBeNull();
        cleanup();
        act(() => setLayout('wide'));
      }
    }
  });
});
