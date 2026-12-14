// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the decision dashboard (req-decision-dashboard). The fetch of the page is a mock of the server.
// The workspace has 2 graphs with the 2 invented profiles of the decision helper.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Decision, DecisionsPayload, WorkspaceData } from '@semspec/core';
import { App } from '@/App';
import { setDecisionsToken } from '@/lib/decisions-source';
import { resetDecisions, useDecisionsStore } from '@/lib/decisions-store';
import { startLive, resetLiveError } from '@/lib/live';
import { setSourceHost } from '@/lib/source';
import { useAppStore } from '@/lib/store';
import { T3 } from '../helpers/decisions';

// A time after the fixed times of the helper.
const T4 = '2026-03-04T08:00:00.000Z';
import { decision, payload as basePayload, workspaceData } from '../helpers/decisions-app';
import { installStorage, settle } from './harness';
import { setPhone } from './setup';

// The state of the mock server.
let server: DecisionsPayload;
let posts: { headers: Record<string, string>; body: Record<string, unknown> }[];
let fail: { status: number; error: string } | null;

function mockServer() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      if (url === '/api/decisions') return { ok: true, status: 200, json: async () => server };
      if (url === '/api/decisions/answer') {
        const body = JSON.parse(init!.body!) as Record<string, unknown>;
        posts.push({ headers: init!.headers!, body });
        if (fail) return { ok: false, status: fail.status, json: async () => ({ error: fail!.error }) };
        const graph = server.graphs.find((g) => g.id === body.graph)!;
        const old = graph.decisions!.find((d) => d.id === body.id)!;
        const next: Decision = {
          ...old,
          status: 'answered',
          answer: { by: { type: 'person', name: server.person }, ...(body.choice ? { choice: String(body.choice) } : { other: String(body.other) }), reason: String(body.reason ?? ''), time: T4 },
          history: old.answer ? [...old.history, old.answer] : old.history,
        };
        graph.decisions = graph.decisions!.map((d) => (d.id === old.id ? next : d));
        return { ok: true, status: 200, json: async () => ({ graph: body.graph, decision: next }) };
      }
      throw new Error(`Unexpected request ${url}`);
    }),
  );
}

beforeEach(() => {
  installStorage();
  try {
    window.sessionStorage.clear();
  } catch {
    // No session storage in this runtime.
  }
  server = basePayload();
  posts = [];
  fail = null;
  resetDecisions();
  setDecisionsToken('tok');
  useAppStore.setState({ dashboard: false });
  mockServer();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setDecisionsToken(undefined);
  resetDecisions();
  resetLiveError();
  setSourceHost({ live: false });
});

async function open(phone = false, data: WorkspaceData = workspaceData()) {
  setPhone(phone);
  const view = render(<App data={data} />);
  await settle();
  const user = userEvent.setup();
  await user.click(await screen.findByTestId('decisions-entry'));
  await settle();
  return { user, view };
}

const cards = () => screen.queryAllByTestId('decision-card');
const questions = () => cards().map((c) => c.getAttribute('data-decision'));
const card = (id: string) => cards().find((c) => c.getAttribute('data-decision') === id)!;

describe('req-decision-dashboard: the entry', () => {
  it('gives the entry of the phone header the touch size on a coarse pointer only', async () => {
    setPhone(true);
    render(<App data={workspaceData()} />);
    await settle();
    const cls = screen.getByTestId('decisions-entry').className;
    expect(cls).toMatch(/pointer-coarse:size-10/);
    expect(cls).not.toMatch(/(^|\s)size-10/);
  });

  it('shows the entry with the count of the open decisions and marks the blocking ones', async () => {
    setPhone(false);
    render(<App data={workspaceData()} />);
    await settle();
    const entry = screen.getByTestId('decisions-entry');
    expect(entry.getAttribute('aria-label')).toBe('Decisions: 4 open, 1 blocking');
    expect(entry.textContent).toContain('4');
    expect(entry.textContent).toContain('1 blocking');
  });

  it('shows no entry and makes no request on a page without the token of the server', async () => {
    setDecisionsToken(undefined);
    resetDecisions();
    render(<App data={workspaceData()} />);
    await settle();
    expect(screen.queryByTestId('decisions-entry')).toBeNull();
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
  });

  it('shows no entry when the server lists no graph with decisions', async () => {
    server = { person: 'Dana', graphs: [] };
    render(<App data={workspaceData()} />);
    await settle();
    expect(screen.queryByTestId('decisions-entry')).toBeNull();
  });

  it('shows no entry when the server has no endpoint of decisions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
    render(<App data={workspaceData()} />);
    await settle();
    expect(screen.queryByTestId('decisions-entry')).toBeNull();
  });

  it('opens the dashboard as a full view with a way back to the explorer, and shows the person', async () => {
    const { user } = await open();
    expect(screen.getByTestId('decision-dashboard')).toBeTruthy();
    expect(screen.queryByTestId('tree-panel')).toBeNull();
    expect(screen.getByTestId('decision-person').textContent).toBe('Answers are recorded as Dana');
    await user.click(screen.getByRole('button', { name: 'Back to the explorer' }));
    await settle();
    expect(screen.queryByTestId('decision-dashboard')).toBeNull();
    expect(screen.getByTestId('tree-panel')).toBeTruthy();
  });
});

describe('req-decision-dashboard: across', () => {
  it('lists the open decisions of all graphs, the blocking one first and then the newest first', async () => {
    await open();
    expect(questions()).toEqual(['dec-blocking', 'dec-newest', 'dec-lib', 'dec-gone']);
    expect(screen.getByRole('tab', { name: /Open \(4\)/ })).toBeTruthy();
    expect(within(card('dec-lib')).getByText('Project library')).toBeTruthy();
    expect(within(card('dec-blocking')).getByText('Project shop')).toBeTruthy();
  });

  it('shows on each card the question, the kind, the agents, the time, the blocking badge with its meanwhile text and the route', async () => {
    await open();
    const blocking = card('dec-blocking');
    expect(blocking.textContent).toContain('Which colour has the badge?');
    expect(within(blocking).getByText('style')).toBeTruthy();
    expect(within(blocking).getByText('Blocking')).toBeTruthy();
    expect(within(blocking).getByTestId('decision-meanwhile').textContent).toBe('Meanwhile: Build the table first.');
    expect(within(blocking).getByTestId('decision-route').textContent).toBe('Goes to Dana');
    expect(blocking.textContent).toContain('by agent-1');
    expect(blocking.textContent).toContain('Asked 2026-03-02 10:00 UTC');
    expect(within(card('dec-lib')).queryByText('Blocking')).toBeNull();
    expect(card('dec-lib').textContent).toContain('by agent-3, agent-4');
    expect(within(card('dec-gone')).getByTestId('decision-route').textContent).toBe('Goes to the role design-lead');
  });

  it('filters the open decisions by project, kind and agent', async () => {
    const { user } = await open();
    const pick = async (filter: string, option: string) => {
      await user.click(screen.getByTestId(`filter-${filter}`));
      await settle();
      await user.click(await screen.findByRole('option', { name: option }));
      await settle();
    };
    await pick('project', 'Project shop');
    expect(questions()).toEqual(['dec-blocking', 'dec-newest', 'dec-gone']);
    await pick('kind', 'wording');
    expect(questions()).toEqual(['dec-newest']);
    await pick('kind', 'All kinds');
    await pick('agent', 'agent-1');
    expect(questions()).toEqual(['dec-blocking', 'dec-gone']);
    await pick('project', 'All projects');
    await pick('agent', 'All agents');
    await pick('agent', 'agent-4');
    expect(questions()).toEqual(['dec-lib']);
    await pick('agent', 'All agents');
    await pick('project', 'Project library');
    await pick('kind', 'naming');
    expect(questions()).toEqual(['dec-lib']);
  });

  it('says so when the filters match no open decision', async () => {
    const { user } = await open();
    await user.click(screen.getByTestId('filter-kind'));
    await settle();
    await user.click(await screen.findByRole('option', { name: 'wording' }));
    await settle();
    await user.click(screen.getByTestId('filter-project'));
    await settle();
    await user.click(await screen.findByRole('option', { name: 'Project library' }));
    await settle();
    expect(screen.getByText('No open decision matches the filters.')).toBeTruthy();
  });

  it('reports the error of 1 graph and still lists the decisions of the other graph', async () => {
    server.graphs[0] = { id: 'shop', label: 'Project shop', error: 'Line 3 of the decision log is not valid JSON.' };
    await open();
    expect(questions()).toEqual(['dec-lib']);
    expect(screen.getByTestId('graph-error').textContent).toContain('Line 3 of the decision log is not valid JSON.');
  });
});

describe('req-decision-dashboard: context', () => {
  it('shows the nodes that each decision concerns with the kind, the statement and the status of their own graph', async () => {
    await open();
    const shop = within(card('dec-blocking')).getAllByTestId('context-node');
    expect(shop.map((n) => n.getAttribute('data-node'))).toEqual(['low1', 'top2']);
    expect(shop[0].textContent).toContain('story');
    expect(shop[0].textContent).toContain('Node low1');
    expect(shop[0].textContent).toContain('Statement of low1.');
    // low1 has 1 passing and 1 failing condition: a mix.
    expect(within(shop[0]).getByTestId('context-status').textContent).toBe('Partial · 1/2 pass');
    // The library profile names its kinds with other words, and the card shows them.
    const library = within(card('dec-lib')).getByTestId('context-node');
    expect(library.textContent).toContain('task');
    expect(library.textContent).toContain('Statement of low1.');
    const kinds = (n: HTMLElement) => within(n).getByText(/^(story|task|epic|theme)$/).textContent;
    expect(kinds(shop[0])).toBe('story');
    expect(kinds(shop[1])).toBe('epic');
    expect(kinds(library)).toBe('task');
  });

  it('shows a node that the graph no longer has as missing', async () => {
    await open();
    const node = within(card('dec-gone')).getByTestId('context-node');
    expect(node.textContent).toContain('Missing');
    expect(node.textContent).toContain('gone-node');
  });

  it('opens a concerned node in the explorer', async () => {
    const { user } = await open();
    await user.click(within(card('dec-lib')).getByRole('button', { name: 'Open Node low1 in the explorer' }));
    await settle();
    expect(screen.queryByTestId('decision-dashboard')).toBeNull();
    expect(useAppStore.getState().active).toBe('library');
    expect(useAppStore.getState().graphs.library.selected).toBe('low1');
    expect(useAppStore.getState().graphs.library.scope).toEqual({ type: 'node', id: 'low1' });
    expect(useAppStore.getState().dashboard).toBe(false);
  });
});

describe('req-decision-dashboard: reach', () => {
  it('opens a concerned node in a view of its own graph, and offers no link when the workspace has no view of the graph', async () => {
    // The only view has the id of the graph "library" and shows the graph "shop". The graph "library" has no view.
    const data = workspaceData();
    data.views = [{ id: 'library', label: 'Shop in a view', graph: 'shop' }];
    const { user } = await open(false, data);
    // The decisions of the graph "library" have no link, and the node says that it is not reachable.
    const lib = within(card('dec-lib'));
    expect(lib.queryByRole('button', { name: /in the explorer/ })).toBeNull();
    expect(lib.getByTestId('context-unreachable').textContent).toContain('Not reachable');
    expect(lib.getByTestId('context-node').textContent).toContain('Node low1');
    // The decisions of the graph "shop" open in the view of that graph, which has the id "library".
    await user.click(within(card('dec-newest')).getByRole('button', { name: 'Open Node low2 in the explorer' }));
    await settle();
    expect(screen.queryByTestId('decision-dashboard')).toBeNull();
    expect(useAppStore.getState().active).toBe('library');
    expect(useAppStore.getState().graphs.library.selected).toBe('low2');
  });
});

describe('req-decision-dashboard: answer', () => {
  it('marks the recommended option with its reason and keeps the Answer button off until the answer is valid', async () => {
    const { user } = await open();
    const form = within(card('dec-blocking'));
    const answer = form.getByRole('button', { name: 'Answer' }) as HTMLButtonElement;
    expect(answer.disabled).toBe(true);
    expect(form.getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(form.getByText('Recommended')).toBeTruthy();
    expect(form.getByText('Why: Short labels fit the narrow table.')).toBeTruthy();
    // Another answer needs a reason.
    await user.type(form.getByRole('textbox', { name: 'Another answer' }), 'Neither');
    expect(answer.disabled).toBe(true);
    expect(form.getByText('An answer in other words needs a reason.')).toBeTruthy();
    await user.type(form.getByRole('textbox', { name: /Reason/ }), 'Both are too long.');
    expect(answer.disabled).toBe(false);
    // An option clears the other answer.
    await user.click(form.getByRole('radio', { name: 'Long labels' }));
    expect((form.getByRole('textbox', { name: 'Another answer' }) as HTMLInputElement).value).toBe('');
    expect(answer.disabled).toBe(false);
  });

  it('sends the chosen option with the token, and the card leaves the Open tab', async () => {
    const { user } = await open();
    await user.click(within(card('dec-newest')).getByRole('radio', { name: /Short labels/ }));
    await user.click(within(card('dec-newest')).getByRole('button', { name: 'Answer' }));
    await settle();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ graph: 'shop', id: 'dec-newest', choice: 'short' });
    expect(posts[0].headers['x-semspec-token']).toBe('tok');
    // The page never sends a name.
    expect(JSON.stringify(posts[0])).not.toContain('Dana');
    expect(questions()).toEqual(['dec-blocking', 'dec-lib', 'dec-gone']);
    expect(screen.getByRole('tab', { name: /Open \(3\)/ })).toBeTruthy();
  });

  it('sends another answer with its reason', async () => {
    const { user } = await open();
    const form = within(card('dec-lib'));
    await user.type(form.getByRole('textbox', { name: 'Another answer' }), '  Rack  ');
    await user.type(form.getByRole('textbox', { name: /Reason/ }), 'It is the word that people use.');
    await user.click(form.getByRole('button', { name: 'Answer' }));
    await settle();
    expect(posts[0].body).toEqual({ graph: 'library', id: 'dec-lib', other: 'Rack', reason: 'It is the word that people use.' });
    expect(questions()).not.toContain('dec-lib');
  });

  it('shows the error of the server on the card and keeps the input', async () => {
    const { user } = await open();
    fail = { status: 400, error: 'The decision "dec-lib" has the answer of a person.' };
    const form = within(card('dec-lib'));
    await user.type(form.getByRole('textbox', { name: 'Another answer' }), 'Rack');
    await user.type(form.getByRole('textbox', { name: /Reason/ }), 'A reason.');
    await user.click(form.getByRole('button', { name: 'Answer' }));
    await settle();
    expect(form.getByRole('alert').textContent).toContain('has the answer of a person');
    expect((form.getByRole('textbox', { name: 'Another answer' }) as HTMLInputElement).value).toBe('Rack');
    expect((form.getByRole('textbox', { name: /Reason/ }) as HTMLTextAreaElement).value).toBe('A reason.');
    expect(questions()).toContain('dec-lib');
    // The person tries again and the server takes the answer.
    fail = null;
    await user.click(form.getByRole('button', { name: 'Answer' }));
    await settle();
    expect(questions()).not.toContain('dec-lib');
  });
});

describe('req-decision-dashboard: history', () => {
  it('lists the answered decisions in the History tab, the newest answer first, with who took each one', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('tab', { name: /History \(2\)/ }));
    await settle();
    const rows = screen.getAllByTestId('history-card');
    expect(rows.map((r) => r.getAttribute('data-decision'))).toEqual(['dec-person', 'dec-agent']);
    expect(rows[0].textContent).toContain('Person');
    expect(rows[0].textContent).toContain('Sam');
    expect(rows[0].textContent).toContain('2026-03-03 09:15 UTC');
    expect(rows[0].textContent).toContain('Choice: Long labels');
    expect(rows[0].textContent).toContain('Reason: Sam took it.');
    expect(rows[1].textContent).toContain('Agent');
    expect(rows[1].textContent).toContain('agent-1');
    expect(rows[1].textContent).toContain('Reason: The agent took the recommendation.');
    // The earlier answers of a decision show too.
    expect(within(rows[0]).getByTestId('decision-history').textContent).toContain('First answer.');
    // Only the answer of an agent has the action.
    expect(within(rows[0]).queryByRole('button', { name: 'Decide as a person' })).toBeNull();
    expect(within(rows[1]).getByRole('button', { name: 'Decide as a person' })).toBeTruthy();
  });

  it('replaces the answer of an agent with Decide as a person and keeps the old answer in the history', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('tab', { name: /History/ }));
    await settle();
    const row = () => screen.getAllByTestId('history-card').find((r) => r.getAttribute('data-decision') === 'dec-agent')!;
    await user.click(within(row()).getByRole('button', { name: 'Decide as a person' }));
    await user.click(within(row()).getByRole('radio', { name: 'Long labels' }));
    await user.type(within(row()).getByRole('textbox', { name: /Reason/ }), 'Long labels read better.');
    await user.click(within(row()).getByRole('button', { name: 'Answer' }));
    await settle();
    expect(posts[0].body).toEqual({ graph: 'shop', id: 'dec-agent', choice: 'long', reason: 'Long labels read better.' });
    expect(screen.getAllByTestId('history-card').map((r) => r.getAttribute('data-decision'))).toEqual(['dec-agent', 'dec-person']);
    const after = row();
    expect(after.textContent).toContain('Person');
    expect(after.textContent).toContain('Dana');
    expect(within(after).getByTestId('decision-history').textContent).toContain('The agent took the recommendation.');
    expect(within(after).queryByRole('button', { name: 'Decide as a person' })).toBeNull();
    // The decision stays out of the Open tab.
    await user.click(screen.getByRole('tab', { name: /Open/ }));
    expect(questions()).not.toContain('dec-agent');
  });

  it('shows an answered decision of the agent after an open one is answered', async () => {
    server.graphs[1].decisions = [decision({ id: 'dec-only' })];
    const { user } = await open();
    await user.click(within(card('dec-only')).getByRole('radio', { name: /Short labels/ }));
    await user.click(within(card('dec-only')).getByRole('button', { name: 'Answer' }));
    await settle();
    expect(screen.getByRole('tab', { name: /History \(2\)/ })).toBeTruthy();
  });
});

describe('req-decision-dashboard: live', () => {
  it('keeps the open dashboard and the typed draft after a reload, and reads the decisions again', async () => {
    const first = await open();
    await first.user.type(within(card('dec-lib')).getByRole('textbox', { name: 'Another answer' }), 'Rack');
    await settle();
    first.view.unmount();
    // A reload starts the page again. The memory is empty. The storage stays. A new request is in the log.
    useAppStore.setState({ active: '', graphs: {}, dashboard: false });
    resetDecisions();
    server.graphs[1].decisions!.push(decision({ id: 'dec-new', question: 'A new question?', askedAt: T3, blocking: true }));
    render(<App data={workspaceData()} />);
    await settle();
    expect(screen.getByTestId('decision-dashboard')).toBeTruthy();
    expect(questions()).toContain('dec-new');
    expect((within(card('dec-lib')).getByRole('textbox', { name: 'Another answer' }) as HTMLInputElement).value).toBe('Rack');
  });

  it('reloads the page on the event reload, so the dashboard reads the decisions again', async () => {
    const listeners = new Map<string, () => void>();
    const reload = vi.fn();
    const meta = document.createElement('meta');
    meta.name = 'semspec-live';
    document.head.append(meta);
    startLive({ reload, open: () => ({ addEventListener: (n: string, f: () => void) => listeners.set(n, f) }) as unknown as EventSource });
    act(() => listeners.get('reload')!());
    expect(reload).toHaveBeenCalledTimes(1);
    meta.remove();
  });

  it('shows the dashboard again after a reload only on a page that has the dashboard', async () => {
    const first = await open();
    first.view.unmount();
    // The stored state says the dashboard is open, but this page has no token.
    useAppStore.setState({ active: '', graphs: {}, dashboard: false });
    setDecisionsToken(undefined);
    resetDecisions();
    render(<App data={workspaceData()} />);
    await settle();
    expect(screen.queryByTestId('decision-dashboard')).toBeNull();
    expect(screen.getByTestId('tree-panel')).toBeTruthy();
  });
});

describe('req-decision-dashboard: any-device', () => {
  it('uses 1 column, wraps its text and gives every control a touch target on a phone', async () => {
    await open(true);
    const dashboard = screen.getByTestId('decision-dashboard');
    // The page does not scroll sideways: the scroll area hides the overflow and each text wraps.
    expect(dashboard.className).toContain('overflow-hidden');
    expect(dashboard.querySelector('.overflow-x-hidden')).toBeTruthy();
    expect(screen.getByTestId('decision-filters').className).toContain('max-md:grid-cols-1');
    expect(screen.getByRole('button', { name: 'Back to the explorer' }).className).toContain('pointer-coarse:h-10');
    expect(screen.getByRole('tablist', { name: 'Decisions' }).className).toContain('pointer-coarse:group-data-horizontal/tabs:h-12');
    const form = within(card('dec-blocking'));
    expect(form.getByRole('button', { name: 'Answer' }).className).toContain('pointer-coarse:h-10');
    expect(form.getByRole('textbox', { name: 'Another answer' }).className).toContain('pointer-coarse:h-10');
    for (const t of ['filter-project', 'filter-kind', 'filter-agent']) expect(screen.getByTestId(t).className).toContain('pointer-coarse:h-10');
    // Each option is a row with a minimum height of a touch target.
    for (const radio of form.getAllByRole('radio')) expect(radio.closest('label')!.className).toContain('min-h-11');
    // The theme switch moves out of the header on a phone, as in the explorer.
    expect(screen.getByRole('group', { name: 'Theme' }).parentElement!.className).toContain('max-md:hidden');
  });

  it('shows the entry as an icon with the count on a phone, and it opens the dashboard', async () => {
    setPhone(true);
    render(<App data={workspaceData()} />);
    await settle();
    const entry = screen.getByTestId('decisions-entry');
    expect(entry.className).toContain('size-10');
    expect(entry.getAttribute('aria-label')).toBe('Decisions: 4 open, 1 blocking');
    await userEvent.setup().click(entry);
    await settle();
    expect(screen.getByTestId('decision-dashboard')).toBeTruthy();
  });
});

describe('the store of the decisions', () => {
  it('keeps the list when a new read fails', async () => {
    await open();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'The log is busy.' }) })));
    const { loadDecisions } = await import('@/lib/decisions-store');
    await act(async () => loadDecisions());
    expect(useDecisionsStore.getState().status).toBe('ready');
    expect(useDecisionsStore.getState().error).toBe('The log is busy.');
    expect(questions()).toHaveLength(4);
  });
});
