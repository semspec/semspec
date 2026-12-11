// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the sign-off on the page: the badge, the filter and the details (req-signoff-check), the review with its queue,
// cards and decisions (req-signoff-review) and the bar (req-signoff-commit). The fetch of the page is a mock of serve.
// Each group runs with the 2 invented profiles of the sign-off helper.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import { setDecisionsToken } from '@/lib/decisions-source';
import { resetLiveError, startLive } from '@/lib/live';
import { resetSignoff, setPageReader, useSignoffStore } from '@/lib/signoff-store';
import { patchGraph, useAppStore } from '@/lib/store';
import { setSourceHost } from '@/lib/source';
import { NEW_TEXT, OLD_TEXT, freshServer, mockSignoff, pending, reviewFixture, reviewVariants, type MockServer, type ReviewFixture } from '../helpers/review-app';
import { flowNode, installStorage, settle, storedState } from './harness';
import { setPhone } from './setup';

let server: MockServer;
let store: Map<string, string>;

beforeEach(() => {
  store = installStorage();
  try {
    window.sessionStorage.clear();
  } catch {
    // No session storage in this runtime.
  }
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
  resetLiveError();
  setSourceHost({ live: false });
});

async function open(f: ReviewFixture, options: { phone?: boolean; review?: boolean; noDiff?: boolean } = {}) {
  setPhone(!!options.phone);
  const view = render(<App data={f.data} diff={options.noDiff ? undefined : f.diff} />);
  await settle();
  const user = userEvent.setup();
  if (options.review) {
    await user.click(options.phone ? await openMenuItem('review-menu-item') : screen.getByTestId('review-toggle'));
    await settle();
  }
  return { user, view };
}

// Opens the menu of the phone header and returns an item.
async function openMenuItem(testId: string): Promise<HTMLElement> {
  await userEvent.setup().click(screen.getByRole('button', { name: 'Menu' }));
  return screen.findByTestId(testId);
}

// Shows all nodes as cards on the canvas.
async function showCards() {
  act(() => patchGraph('main', { scope: { type: 'all' }, view: 'cards' }));
  await settle();
}

// The fingerprint of a node as the card shows it.
const shown = (f: ReviewFixture, id: string): string => f.data.graphs[0].model.nodes.find((n) => n.id === id)!.signoff!.fingerprint;
const cards = () => screen.queryAllByTestId('review-card');
const card = (id: string) => cards().find((c) => c.getAttribute('data-node') === id)!;
const tab = (name: RegExp) => screen.getByRole('tab', { name });
const option = (label: string) => [...document.querySelectorAll('[cmdk-item]')].find((i) => i.textContent!.replace(/\d+$/, '') === label)!;

describe.each(reviewVariants())('req-signoff-check: the explorer ($label)', (v) => {
  it('the badge shows Signed off by a person on a date, Out of date or No sign-off on a node of a sign-off kind, and none on another kind', async () => {
    const f = reviewFixture(v);
    await open(f);
    await showCards();
    const badge = (id: string) => within(flowNode(id)).queryByTestId('signoff-badge');
    expect(badge('n-signed')!.textContent).toBe('Signed off by Alice Example on 2026-01-31');
    expect(badge('n-outdated')!.textContent).toBe('Out of date');
    expect(badge('n-new')!.textContent).toBe('No sign-off');
    expect(badge('n-signed')!.getAttribute('data-signoff')).toBe('signed');
    expect(badge('n-plain')).toBeNull();
  });

  it('the filter by sign-off state counts each state, keeps the nodes of the chosen state and clears with its chip', async () => {
    const f = reviewFixture(v);
    const { user } = await open(f);
    await showCards();
    await user.click(screen.getByRole('button', { name: 'Filter by sign-off' }));
    const counts = Object.fromEntries([...document.querySelectorAll('[cmdk-item]')].map((i) => [i.textContent!.replace(/\d+$/, ''), Number(/\d+$/.exec(i.textContent!)![0])]));
    expect(counts).toEqual({ 'Signed off': 1, 'Out of date': 1, 'No sign-off': 2 });
    await user.click(option('Out of date'));
    await settle();
    expect(useAppStore.getState().graphs.main.filters.signoffs).toEqual(['outdated']);
    expect(flowNode('n-outdated')).toBeTruthy();
    expect(flowNode('n-signed')).toBeNull();
    expect(flowNode('n-plain')).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /Remove the filter Sign-off: Out of date/ }));
    await settle();
    expect(flowNode('n-signed')).toBeTruthy();
    expect(flowNode('n-plain')).toBeTruthy();
  });

  it('the details panel lists the sign-offs and the returns of the node with their state, and says when a node has none', async () => {
    const f = reviewFixture(v);
    await open(f);
    const select = async (id: string) => {
      act(() => patchGraph('main', { selected: id }));
      await settle();
      return screen.getByTestId('details-panel');
    };
    const signed = within(await select('n-signed')).getByTestId('signoff-details');
    expect(signed.querySelector('[data-signoff-entry="current"]')!.textContent).toContain('Alice Example <alice@example.org>');
    expect(signed.textContent).toContain('Signed off on 2026-01-31');
    expect(within(await select('n-signed')).getByTestId('signoff-badge').textContent).toContain('Signed off by Alice Example');
    expect((await select('n-outdated')).querySelector('[data-signoff-entry="outdated"]')!.textContent).toContain('Out of date');
    const returned = (await select('n-return')).querySelector('[data-signoff-return="open"]')!;
    expect(returned.textContent).toContain('Returned for revision');
    expect(returned.textContent).toContain('Bob Example <bob@example.org>');
    expect(returned.textContent).toContain('The second condition is vague.');
    expect(within(await select('n-new')).getByTestId('signoff-details').textContent).toContain('No sign-off.');
    expect(within(await select('n-plain')).queryByTestId('signoff-details')).toBeNull();
  });
});

describe('req-signoff-check: a profile with no sign-off', () => {
  it('shows no badge, no filter and no section, and makes no request for a profile with no key signoff', async () => {
    const f = reviewFixture(reviewVariants()[0]);
    const model = f.data.graphs[0].model;
    const plain = { ...model, profile: { ...model.profile, signoff: undefined }, nodes: model.nodes.map(({ signoff: _s, ...n }) => n) };
    setPhone(false);
    render(<App data={{ ...f.data, graphs: [{ ...f.data.graphs[0], model: plain }] }} />);
    await settle();
    await showCards();
    expect(screen.queryByRole('button', { name: 'Filter by sign-off' })).toBeNull();
    expect(screen.queryByTestId('signoff-badge')).toBeNull();
    expect(screen.queryByTestId('review-toggle')).toBeNull();
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => String(url).startsWith('/api/signoff'))).toHaveLength(0);
  });
});

describe.each(reviewVariants())('req-signoff-review: the queue ($label)', (v) => {
  it('lists the changed nodes, the out-of-date nodes and the inferred nodes with a count of each', async () => {
    const f = reviewFixture(v);
    await open(f, { review: true });
    expect(screen.getByTestId('review-panel')).toBeTruthy();
    expect(screen.queryByTestId('welcome')).toBeNull();
    expect(tab(/^Changed \(2\)/)).toBeTruthy();
    expect(tab(/^Out of date \(1\)/)).toBeTruthy();
    // The label of the third group is the label of the code in the vocabulary of the profile.
    expect(tab(new RegExp(`^${v.label === 'alpha' ? 'Worked out' : 'A guess'} \\(2\\)`))).toBeTruthy();
    const user = userEvent.setup();
    expect(cards().map((c) => c.getAttribute('data-node'))).toEqual(['n-outdated', 'n-new']);
    await user.click(tab(/^Out of date/));
    expect(cards().map((c) => c.getAttribute('data-node'))).toEqual(['n-outdated']);
    await user.click(tab(/Worked out|A guess/));
    expect(cards().map((c) => c.getAttribute('data-node'))).toEqual(['n-new', 'n-return']);
  });

  it('opens on the first group that has a node, and says that the changed group needs a base when the page has none', async () => {
    const f = reviewFixture(v);
    await open(f, { review: true, noDiff: true });
    expect(tab(/^Changed \(0\)/)).toBeTruthy();
    expect(screen.getByTestId('review-list').getAttribute('data-group')).toBe('outdated');
    await userEvent.setup().click(tab(/^Changed/));
    expect(screen.getByText('Pick a base to list the nodes that changed against it.')).toBeTruthy();
    expect(cards()).toHaveLength(0);
  });

  it('keeps the review in the stored state of the view, and shows no review after the page loses the server', async () => {
    const f = reviewFixture(v);
    await open(f, { review: true });
    await settle();
    expect(storedState(store).graphs.main.review).toBe(true);
    expect(useAppStore.getState().graphs.main.review).toBe(true);
    // Another page of the same files, with no token: the stored review does nothing.
    document.body.innerHTML = '';
    setDecisionsToken(undefined);
    resetSignoff();
    vi.stubGlobal('fetch', vi.fn());
    render(<App data={f.data} diff={f.diff} />);
    await settle();
    expect(screen.queryByTestId('review-panel')).toBeNull();
    expect(screen.queryByTestId('review-toggle')).toBeNull();
  });
});

describe.each(reviewVariants())('req-signoff-review: the card ($label)', (v) => {
  it('shows the statement, the conditions and the evidence of each condition: the test titles, the source of each test and the last result', async () => {
    const f = reviewFixture(v);
    await open(f, { review: true });
    const c = card('n-outdated');
    expect(c.textContent).toContain(NEW_TEXT);
    expect(within(c).getAllByTestId('review-condition')).toHaveLength(2);
    const second = within(c).getAllByTestId('review-condition')[1];
    expect(second.textContent).toContain('A line cannot be removed.');
    expect(within(second).getByText('keeps the lines')).toBeTruthy();
    expect(second.textContent).toContain('tests/record.test.ts');
    expect(within(second).getByTestId('last-result').textContent).toBe('Last result: passed');
    const link = within(second).getByRole('link');
    expect(link.getAttribute('href')).toBe('https://tests.example.org/tests%2Frecord.test.ts');
    // A condition with no check says so.
    expect(within(within(c).getAllByTestId('review-condition')[0]).queryByRole('link')).toBeNull();
  });

  it('shows the open return of a node with its comment on the card', async () => {
    // The node n-return has an open return and the review marker, so it is in the inferred group.
    await open(reviewFixture(v), { review: true });
    await userEvent.setup().click(tab(/Worked out|A guess/));
    const returned = within(card('n-return')).getByTestId('open-return');
    expect(returned.textContent).toContain('Returned for revision by Bob Example on 2026-02-02');
    expect(returned.textContent).toContain('The second condition is vague.');
  });

  it('shows the changes against the base of a changed node, and no change for a new node or for a change of the sign-off entries alone', async () => {
    const f = reviewFixture(v);
    await open(f, { review: true });
    const changes = within(card('n-outdated')).getByTestId('review-changes');
    expect(changes.textContent).toContain('Changes against the base');
    expect(changes.querySelector(`[data-field-change="${v.names.statement}"]`)!.textContent).toContain(OLD_TEXT);
    expect(changes.querySelector(`[data-field-change="${v.names.statement}"]`)!.textContent).toContain(NEW_TEXT);
    // The change of the entries is not a field change.
    expect(changes.querySelector(`[data-field-change="${v.names.sign}"]`)).toBeNull();
    expect(within(card('n-new')).queryByTestId('review-changes')).toBeNull();
    expect(within(card('n-new')).getByText('New')).toBeTruthy();
  });

  it('shows the changes since the sign-off on request, with the commit, a problem of an entry and the error of a failed read', async () => {
    const f = reviewFixture(v);
    server.since['n-outdated'] = {
      graph: 'main',
      node: 'n-outdated',
      entries: [
        { name: 'Alice Example', email: 'alice@example.org', date: '2026-01-31T09:30:00Z', fingerprint: 'x', commit: 'abcdef0123456789', fields: [{ field: v.names.statement, base: OLD_TEXT, value: NEW_TEXT }], conditions: [] },
        { name: 'Bob Example', email: 'bob@example.org', date: '2026-01-30T09:30:00Z', fingerprint: 'y', fields: [], conditions: [], problem: 'No commit holds this sign-off yet, so the changes since it are not known.' },
      ],
    };
    await open(f, { review: true });
    const user = userEvent.setup();
    const c = card('n-outdated');
    // A node with no out-of-date sign-off has no button.
    expect(within(card('n-new')).queryByRole('button', { name: 'Show the changes since the sign-off' })).toBeNull();
    await user.click(within(c).getByRole('button', { name: 'Show the changes since the sign-off' }));
    await settle();
    const entries = within(c).getAllByTestId('since-entry');
    expect(entries[0].textContent).toContain('Since the sign-off of Alice Example on 2026-01-31 (commit abcdef0)');
    expect(entries[0].textContent).toContain('Changes since the sign-off');
    expect(entries[0].textContent).toContain(OLD_TEXT);
    expect(entries[1].textContent).toContain('No commit holds this sign-off yet');
    expect(server.gets).toContain('/api/signoff/since?graph=main&node=n-outdated');
    // A failed read shows its error.
    delete server.since['n-outdated'];
    useSignoffStore.setState({ since: {} });
    await settle();
    await user.click(within(card('n-outdated')).getByRole('button', { name: 'Show the changes since the sign-off' }));
    await settle();
    expect(within(card('n-outdated')).getByRole('alert').textContent).toBe('Unknown node "n-outdated".');
  });
});

describe.each(reviewVariants())('req-signoff-review: the decisions ($label)', (v) => {
  const sign = async (user: ReturnType<typeof userEvent.setup>, id: string) => {
    await user.click(within(card(id)).getByRole('button', { name: 'Sign off' }));
    await settle();
  };

  it('Sign off sends the decision with the token and no name, shows it as pending on the card, and reads the list again', async () => {
    const f = reviewFixture(v);
    const { user } = await open(f, { review: true });
    server.gets.length = 0;
    await sign(user, 'n-new');
    expect(server.posts).toHaveLength(1);
    expect(server.posts[0].path).toBe('/api/signoff/decide');
    expect(server.posts[0].headers['x-semspec-token']).toBe('tok');
    expect(server.posts[0].body).toEqual({ graph: 'main', node: 'n-new', action: 'signoff', fingerprint: shown(f, 'n-new') });
    expect(server.gets).toContain('/api/signoff');
    const decision = within(card('n-new')).getByTestId('pending-decision');
    expect(decision.textContent).toContain('Pending sign-off');
    expect(decision.textContent).toContain('by Alice Example');
    expect(within(card('n-new')).queryByRole('button', { name: 'Sign off' })).toBeNull();
    expect(screen.getByTestId('review-toggle').textContent).toContain('1');
  });

  it('Return for revision needs a comment, sends it, and keeps the comment when the server refuses', async () => {
    const f = reviewFixture(v);
    const { user } = await open(f, { review: true });
    const c = () => card('n-new');
    const ret = () => within(c()).getByRole('button', { name: 'Return for revision' }) as HTMLButtonElement;
    expect(ret().disabled).toBe(true);
    // The pointer of jsdom has no layout and lands on the resize handle of the panels, so the test changes the text with an event.
    const write = (text: string) => fireEvent.change(within(c()).getByRole('textbox'), { target: { value: text } });
    write('   ');
    expect(ret().disabled).toBe(true);
    write('The condition is vague.');
    expect(ret().disabled).toBe(false);
    server.fail['/api/signoff/decide'] = { status: 409, error: 'The file "graph/n-new.yaml" of the node "n-new" has changes that are not committed.' };
    await user.click(ret());
    await settle();
    expect(within(c()).getByTestId('decision-error').textContent).toContain('graph/n-new.yaml');
    expect((within(c()).getByRole('textbox') as HTMLTextAreaElement).value).toBe('The condition is vague.');
    expect(window.sessionStorage.getItem('semspec:signoff-drafts')).toContain('The condition is vague.');
    delete server.fail['/api/signoff/decide'];
    await user.click(ret());
    await settle();
    expect(server.posts.at(-1)!.body).toEqual({ graph: 'main', node: 'n-new', action: 'return', comment: 'The condition is vague.', fingerprint: shown(f, 'n-new') });
    expect(within(c()).getByTestId('pending-decision').textContent).toContain('Pending return for revision');
    expect(c().textContent).toContain('The condition is vague.');
  });

  it('Withdraw takes the pending decision away and gives the buttons back', async () => {
    const f = reviewFixture(v);
    server.payload.graphs[0].pending = [pending('n-new', 'signoff')];
    const { user } = await open(f, { review: true });
    expect(within(card('n-new')).getByTestId('pending-decision')).toBeTruthy();
    await user.click(within(card('n-new')).getByRole('button', { name: 'Withdraw' }));
    await settle();
    expect(server.posts.at(-1)).toMatchObject({ path: '/api/signoff/withdraw', body: { graph: 'main', node: 'n-new' } });
    expect(within(card('n-new')).queryByTestId('pending-decision')).toBeNull();
    expect(within(card('n-new')).getByRole('button', { name: 'Sign off' })).toBeTruthy();
  });

  it('offers no decision for a node whose file is not clean, names the file, and shows the error of the server', async () => {
    const f = reviewFixture(v);
    server.payload.graphs[0].changed = ['n-new'];
    await open(f, { review: true });
    const block = within(card('n-new')).getByTestId('decision-block');
    expect(block.textContent).toContain('The file "graph/n-new.yaml" of this node has changes that are not committed');
    expect(within(card('n-new')).queryByRole('button', { name: 'Sign off' })).toBeNull();
    // A node whose file the server finds not clean after the page read the list shows the error of the server.
    server.payload.graphs[0].changed = [];
    useSignoffStore.setState({ payload: JSON.parse(JSON.stringify(server.payload)) });
    await settle();
    server.fail['/api/signoff/decide'] = { status: 409, error: 'The file "graph/n-new.yaml" of the node "n-new" has changes that are not committed, so the node takes no decision.' };
    await userEvent.setup().click(within(card('n-new')).getByRole('button', { name: 'Sign off' }));
    await settle();
    expect(within(card('n-new')).getByTestId('decision-error').textContent).toContain('graph/n-new.yaml');
  });

  it('refuses a decision for a node that changed after the card showed it, and reads the page again so the card shows the node as it is', async () => {
    const f = reviewFixture(v);
    const reader = vi.fn();
    setPageReader(reader);
    const { user } = await open(f, { review: true });
    server.fail['/api/signoff/decide'] = { status: 409, error: 'The node changed after the page showed it. The decision is not saved. Read the node again, and then decide.' };
    await sign(user, 'n-new');
    expect(server.posts[0].body.fingerprint).toBe(shown(f, 'n-new'));
    expect(within(card('n-new')).getByTestId('decision-error').textContent).toContain('The node changed after the page showed it.');
    expect(reader).toHaveBeenCalledTimes(1);
    expect(within(card('n-new')).queryByTestId('pending-decision')).toBeNull();
    // Another error does not read the page again.
    server.fail['/api/signoff/decide'] = { status: 409, error: 'The file "graph/n-new.yaml" has changes.' };
    await sign(user, 'n-new');
    expect(reader).toHaveBeenCalledTimes(1);
    setPageReader(() => window.location.reload());
  });

  it('shows the identity of the graph of the view when the graph has its own, and no decision when that graph has none', async () => {
    const f = reviewFixture(v);
    server.payload.graphs[0] = { ...server.payload.graphs[0], person: { name: 'Bob Example', email: 'bob@example.org' } };
    await open(f, { review: true });
    expect(screen.getByTestId('review-person').textContent).toContain('You decide as Bob Example <bob@example.org>');
    expect(within(card('n-new')).getByRole('button', { name: 'Sign off' })).toBeTruthy();
    // The identity of the whole answer is fine, but this graph has an error of its own: its cards offer no decision.
    server.payload.graphs[0] = { id: 'main', label: 'Invented', pending: [], changed: [], personError: 'Git has no identity for this repository: user.email is not set.' };
    useSignoffStore.setState({ payload: JSON.parse(JSON.stringify(server.payload)) });
    await settle();
    expect(screen.getByTestId('review-person').textContent).toContain('user.email is not set');
    expect(screen.queryByRole('button', { name: 'Sign off' })).toBeNull();
  });

  it('says what to set in git and offers no decision when serve has no identity', async () => {
    const f = reviewFixture(v);
    server.payload = { personError: 'Git has no identity for this repository: user.email is not set. Run "git config user.name <your name>" and "git config user.email <your email>".', graphs: server.payload.graphs };
    await open(f, { review: true });
    expect(screen.getByTestId('review-person').textContent).toContain('Run "git config user.name <your name>"');
    expect(screen.queryByRole('button', { name: 'Sign off' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Return for revision' })).toBeNull();
    expect(within(card('n-new')).getByTestId('decision-block').textContent).toContain('git config user.email');
    expect(server.posts).toHaveLength(0);
  });
});

describe.each(reviewVariants())('req-signoff-commit: the bar ($label)', (v) => {
  const stateWith = (f: ReviewFixture) => {
    void f;
    server.payload.graphs[0].pending = [pending('n-new', 'signoff'), pending('n-outdated', 'signoff'), pending('n-return', 'return', { comment: 'Unclear.' })];
    server.payload.graphs[0].changed = ['n-new', 'n-signed'];
  };

  it('shows the counts of the pending sign-offs, of the nodes returned for revision and of the other changed nodes, and lists them on a click', async () => {
    const f = reviewFixture(v);
    stateWith(f);
    const { user } = await open(f, { review: true });
    const bar = screen.getByTestId('signoff-bar');
    expect(within(bar).getByTestId('bar-signoffs').textContent).toBe('2 sign-offs pending');
    expect(within(bar).getByTestId('bar-returns').textContent).toBe('1 returned for revision');
    expect(within(bar).getByTestId('bar-others').textContent).toBe('1 other changed node');
    await user.click(within(bar).getByTestId('bar-signoffs'));
    expect(screen.getAllByTestId('bar-item').map((i) => i.getAttribute('data-node'))).toEqual(['n-new', 'n-outdated']);
    await user.keyboard('{Escape}');
    await settle();
    await user.click(within(bar).getByTestId('bar-others'));
    const others = screen.getAllByTestId('bar-item');
    expect(others.map((i) => i.getAttribute('data-node'))).toEqual(['n-signed']);
    expect(others[0].textContent).toContain('graph/n-signed.yaml');
    await user.keyboard('{Escape}');
    await settle();
    await user.click(within(bar).getByTestId('bar-returns'));
    expect(screen.getAllByTestId('bar-item')[0].textContent).toContain('Unclear.');
  });

  it('shows the bar while the review is on or a decision is pending, and not on a page with nothing to commit', async () => {
    const f = reviewFixture(v);
    await open(f);
    expect(screen.queryByTestId('signoff-bar')).toBeNull();
    await userEvent.setup().click(screen.getByTestId('review-toggle'));
    await settle();
    expect(screen.getByTestId('signoff-bar')).toBeTruthy();
    expect((within(screen.getByTestId('signoff-bar')).getByRole('button', { name: /Commit/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(screen.getByTestId('signoff-bar')).getByRole('button', { name: /Patch/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Commit sends the commit with the token, shows the result and reads the list again', async () => {
    const f = reviewFixture(v);
    stateWith(f);
    const { user } = await open(f, { review: true });
    server.gets.length = 0;
    await user.click(within(screen.getByTestId('signoff-bar')).getByRole('button', { name: /Commit/ }));
    await settle();
    expect(server.posts.at(-1)).toMatchObject({ path: '/api/signoff/commit', body: {}, headers: { 'x-semspec-token': 'tok' } });
    expect(screen.getByTestId('commit-done').textContent).toBe('Committed abcdef0: 2 signed off, 1 returned.');
    expect(server.gets).toContain('/api/signoff');
    expect(within(screen.getByTestId('signoff-bar')).getByTestId('bar-signoffs').textContent).toBe('0 sign-offs pending');
  });

  it('shows the error of a failed commit and keeps the pending decisions', async () => {
    const f = reviewFixture(v);
    stateWith(f);
    server.fail['/api/signoff/commit'] = { status: 500, error: 'error: gpg failed to sign the data' };
    const { user } = await open(f, { review: true });
    await user.click(within(screen.getByTestId('signoff-bar')).getByRole('button', { name: /Commit/ }));
    await settle();
    expect(screen.getByTestId('commit-error').textContent).toContain('The commit failed: error: gpg failed to sign the data');
    expect(screen.getByTestId('commit-error').textContent).toContain('The pending decisions stay.');
    expect(within(screen.getByTestId('signoff-bar')).getByTestId('bar-signoffs').textContent).toBe('2 sign-offs pending');
    expect(within(card('n-new')).getByTestId('pending-decision')).toBeTruthy();
  });

  it('Patch opens a dialog with the text of the patch, a Copy button and a Download button', async () => {
    const f = reviewFixture(v);
    stateWith(f);
    const created: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => (created.push(b), 'blob:patch') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    // The anchor of the download gets a click that records itself, so the test does not navigate.
    const click = vi.fn();
    const make = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const el = make(tag, options);
      if (tag === 'a') (el as HTMLAnchorElement).click = click;
      return el;
    }) as typeof document.createElement);
    const { user } = await open(f, { review: true });
    // The page of the test installs its own clipboard after user-event has put its own.
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await user.click(within(screen.getByTestId('signoff-bar')).getByRole('button', { name: /Patch/ }));
    await settle();
    expect(screen.getByTestId('patch-text').textContent).toBe(server.patch);
    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
    await settle();
    expect(writeText).toHaveBeenCalledWith(server.patch);
    expect(screen.getByText('Copied.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Download/ }));
    expect(created).toHaveLength(1);
    expect(created[0].size).toBe(server.patch.length);
    expect(click).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    await user.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    await settle();
    expect(screen.queryByTestId('patch-dialog')).toBeNull();
  });

  it('reads the list again after each reload event of serve', async () => {
    const f = reviewFixture(v);
    const listeners: Record<string, () => void> = {};
    document.head.innerHTML = '<meta name="semspec-live" content="1">';
    const reload = vi.fn();
    startLive({ reload, open: () => ({ addEventListener: (name: string, fn: () => void) => (listeners[name] = fn) }) as unknown as EventSource });
    await open(f, { review: true });
    server.payload.graphs[0].pending = [pending('n-new', 'signoff')];
    server.gets.length = 0;
    act(() => listeners.reload());
    await settle();
    expect(reload).toHaveBeenCalled();
    expect(server.gets).toContain('/api/signoff');
    expect(within(card('n-new')).getByTestId('pending-decision')).toBeTruthy();
    document.head.innerHTML = '';
  });
});

describe('req-signoff-review: the built page and the phone', () => {
  it('shows the sign-off state of each node and has no review action on a page with no token, and makes no request', async () => {
    const [v] = reviewVariants();
    const f = reviewFixture(v);
    setDecisionsToken(undefined);
    vi.stubGlobal('fetch', vi.fn());
    setPhone(false);
    render(<App data={f.data} diff={f.diff} />);
    await settle();
    await showCards();
    expect(within(flowNode('n-signed')).getByTestId('signoff-badge').textContent).toContain('Signed off by Alice Example');
    expect(screen.getByRole('button', { name: 'Filter by sign-off' })).toBeTruthy();
    act(() => patchGraph('main', { selected: 'n-return' }));
    await settle();
    expect(screen.getByTestId('signoff-details').textContent).toContain('The second condition is vague.');
    expect(screen.queryByTestId('review-toggle')).toBeNull();
    expect(screen.queryByTestId('signoff-bar')).toBeNull();
    expect(screen.queryByRole('button', { name: /Sign off|Commit|Patch|Withdraw|Return for revision/ })).toBeNull();
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
  });

  it('works at a phone width: the review opens from the menu, the cards decide and the bar commits', async () => {
    const [v] = reviewVariants();
    const f = reviewFixture(v);
    server.payload.graphs[0].pending = [pending('n-outdated', 'signoff')];
    const { user } = await open(f, { phone: true, review: true });
    expect(screen.getByTestId('review-panel')).toBeTruthy();
    expect(screen.getByTestId('signoff-bar')).toBeTruthy();
    await user.click(within(card('n-new')).getByRole('button', { name: 'Sign off' }));
    await settle();
    expect(server.posts.at(-1)!.body.node).toBe('n-new');
    await user.click(within(screen.getByTestId('signoff-bar')).getByRole('button', { name: /Commit/ }));
    await settle();
    expect(screen.getByTestId('commit-done')).toBeTruthy();
    // The buttons are large enough to touch, and nothing is wider than the page.
    expect(within(screen.getByTestId('signoff-bar')).getByRole('button', { name: /Commit/ }).className).toContain('pointer-coarse:h-10');
    expect(screen.getByTestId('review-panel').className).toContain('overflow-x-hidden');
  });
});
