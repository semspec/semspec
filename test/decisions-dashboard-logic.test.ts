// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Unit tests of the pure logic of the decision dashboard (req-decision-dashboard): the sort, the filters,
// the join with the nodes of a graph and the check of an answer. The tests run on the 2 invented profiles.
import { describe, expect, it } from 'vitest';
import {
  EMPTY_DRAFT,
  NO_FILTERS,
  answerBody,
  answerProblem,
  answerText,
  chooseOption,
  cleanFilters,
  contextOf,
  countOpen,
  facetsOf,
  filtered,
  itemsOf,
  routeText,
  sortHistory,
  sortOpen,
  timeText,
  withDecision,
  writeOther,
} from '../packages/app/src/lib/decisions';
import { T1, T2, T3, VARIANTS } from './helpers/decisions';
import { answered, decision, payload, variantOf, withContext } from './helpers/decisions-app';

describe('the lists of the dashboard', () => {
  it('lists the open decisions with the blocking ones first and then the newest first', () => {
    const open = sortOpen(itemsOf(payload(), 'open'));
    expect(open.map((i) => i.decision.id)).toEqual(['dec-blocking', 'dec-newest', 'dec-lib', 'dec-gone']);
    // Equal times keep a fixed order, so the list does not jump on a new read.
    const reversed = sortOpen([...itemsOf(payload(), 'open')].reverse());
    expect(reversed.map((i) => i.decision.id)).toEqual(open.map((i) => i.decision.id));
  });

  it('lists the answered decisions with the newest answer first', () => {
    expect(sortHistory(itemsOf(payload(), 'answered')).map((i) => i.decision.id)).toEqual(['dec-person', 'dec-agent']);
  });

  it('leaves out a graph with an error and counts the open and the blocking decisions', () => {
    const p = payload();
    p.graphs[0] = { id: 'shop', label: 'Project shop', error: 'The log is not valid.' };
    expect(itemsOf(p, 'open').map((i) => i.decision.id)).toEqual(['dec-lib']);
    expect(countOpen(payload())).toEqual({ open: 4, blocking: 1 });
    expect(countOpen(null)).toEqual({ open: 0, blocking: 0 });
  });
});

describe('the filters of the dashboard', () => {
  const open = itemsOf(payload(), 'open');
  it('filters by project, by kind and by agent, and the filters combine', () => {
    const ids = (f: Partial<typeof NO_FILTERS>) => filtered(open, { ...NO_FILTERS, ...f }).map((i) => i.decision.id);
    expect(ids({})).toHaveLength(4);
    expect(ids({ graph: 'library' })).toEqual(['dec-lib']);
    expect(ids({ kind: 'style' })).toEqual(['dec-blocking']);
    expect(ids({ agent: 'agent-4' })).toEqual(['dec-lib']);
    expect(ids({ graph: 'shop', agent: 'agent-1' })).toEqual(['dec-blocking', 'dec-gone']);
    expect(ids({ graph: 'library', kind: 'style' })).toEqual([]);
  });

  it('offers the values that the open decisions have, and drops a filter value that no decision has', () => {
    const facets = facetsOf(open);
    expect(facets.graphs).toEqual([{ id: 'shop', label: 'Project shop' }, { id: 'library', label: 'Project library' }]);
    expect(facets.kinds).toEqual(['naming', 'style', 'wording']);
    expect(facets.agents).toEqual(['agent-1', 'agent-2', 'agent-3', 'agent-4']);
    expect(cleanFilters({ graph: 'shop', kind: 'naming', agent: 'nobody' }, facets)).toEqual({ graph: 'shop', kind: 'naming', agent: null });
    expect(cleanFilters({ graph: 'gone', kind: null, agent: null }, facets)).toEqual(NO_FILTERS);
  });
});

describe('the text of the dashboard', () => {
  it('writes the route, the time and the answer in plain words', () => {
    expect(routeText(undefined)).toBe('Goes to a person');
    expect(routeText({ to: 'person' })).toBe('Goes to a person');
    expect(routeText({ to: 'person', name: 'Dana' })).toBe('Goes to Dana');
    expect(routeText({ to: 'role', name: 'editor' })).toBe('Goes to the role editor');
    expect(routeText({ to: 'agent' })).toBe('Goes to the agent');
    expect(timeText(T3)).toBe('2026-03-03 09:15 UTC');
    expect(timeText('soon')).toBe('soon');
    const d = decision({ id: 'x' });
    expect(answerText(d, { choice: 'long' })).toBe('Long labels');
    expect(answerText(d, { choice: 'gone' })).toBe('gone');
    expect(answerText(d, { other: 'Neither' })).toBe('Neither');
  });
});

describe.each(VARIANTS.map((v) => [v.label, v] as const))('the context of a decision with the %s profile', (_label, v) => {
  const { model } = withContext(v);
  it('joins each concerned node with its kind, statement and status, in the words of its own profile', () => {
    const nodes = contextOf(decision({ id: 'x', concerns: ['low1', 'top1', 'low2', 'low3'] }), model);
    expect(nodes.map((n) => n.id)).toEqual(['low1', 'top1', 'low2', 'low3']);
    expect(nodes[0]).toMatchObject({ missing: false, kind: v.profile.kinds[1].id, kindLabel: v.profile.kinds[1].label, title: 'Node low1', statement: 'Statement of low1.', status: { label: 'Partial', tone: 'warn', share: '1/2 pass' } });
    // A node above the conditions shows the status that rolls up from them.
    expect(nodes[1].status).toEqual({ label: 'Partial', tone: 'warn', share: '1/2 pass' });
    expect(nodes[1].kindLabel).toBe(v.profile.kinds[0].label);
    // A node with no condition below it has no status.
    expect(nodes[3].status).toBeUndefined();
    // A node with 1 condition shows the status of the condition and no share.
    expect(nodes[2].status).toEqual({ label: 'Pass', tone: 'good' });
  });

  it('marks a node that the graph no longer has as missing, and every node when the graph is unknown', () => {
    expect(contextOf(decision({ id: 'x', concerns: ['low1', 'gone'] }), model).map((n) => n.missing)).toEqual([false, true]);
    expect(contextOf(decision({ id: 'x', concerns: ['low1'] }), undefined)).toEqual([{ id: 'low1', missing: true }]);
  });
});

describe('the kind labels of 2 graphs', () => {
  it('differ, so a card never uses the words of the other graph', () => {
    const shop = contextOf(decision({ id: 'x', concerns: ['low1'] }), withContext(variantOf('shop')).model)[0];
    const library = contextOf(decision({ id: 'x', concerns: ['low1'] }), withContext(variantOf('library')).model)[0];
    expect([shop.kindLabel, library.kindLabel]).toEqual(['story', 'task']);
  });
});

describe('the answer of a person', () => {
  const d = decision({ id: 'x' });
  it('accepts an option, and another answer only with a reason', () => {
    expect(answerProblem(EMPTY_DRAFT, d)).toMatch(/Pick an option/);
    expect(answerProblem(chooseOption(EMPTY_DRAFT, 'short'), d)).toBeNull();
    expect(answerProblem(chooseOption(EMPTY_DRAFT, 'nope'), d)).toMatch(/not one of the options/);
    expect(answerProblem(writeOther(EMPTY_DRAFT, 'Neither'), d)).toBe('An answer in other words needs a reason.');
    expect(answerProblem({ ...writeOther(EMPTY_DRAFT, 'Neither'), reason: '   ' }, d)).toBe('An answer in other words needs a reason.');
    expect(answerProblem({ ...writeOther(EMPTY_DRAFT, 'Neither'), reason: 'Both are too long.' }, d)).toBeNull();
  });

  it('lets an option and another answer exclude each other', () => {
    const picked = chooseOption({ ...EMPTY_DRAFT, other: 'Text', reason: 'Why' }, 'long');
    expect(picked).toEqual({ choice: 'long', other: '', reason: 'Why' });
    expect(writeOther(picked, 'Other').choice).toBe('');
    // Clearing the text keeps the option that was chosen before.
    expect(writeOther(chooseOption(EMPTY_DRAFT, 'long'), '  ').choice).toBe('long');
  });

  it('builds the body with no name and no empty reason', () => {
    expect(answerBody('shop', d, chooseOption(EMPTY_DRAFT, 'short'))).toEqual({ graph: 'shop', id: 'x', choice: 'short' });
    expect(answerBody('shop', d, { ...chooseOption(EMPTY_DRAFT, 'short'), reason: ' Fits. ' })).toEqual({ graph: 'shop', id: 'x', choice: 'short', reason: 'Fits.' });
    expect(answerBody('shop', d, { choice: '', other: ' Rack ', reason: ' Why ' })).toEqual({ graph: 'shop', id: 'x', other: 'Rack', reason: 'Why' });
  });

  it('replaces 1 decision in the list with the decision that the server returned', () => {
    const p = payload();
    const next = answered({ id: 'dec-newest', question: 'How long is the title?' }, { type: 'person', name: 'Dana' }, 'long', T2);
    const out = withDecision(p, 'shop', next);
    expect(out.graphs[0].decisions!.find((x) => x.id === 'dec-newest')!.status).toBe('answered');
    expect(out.graphs[1]).toBe(p.graphs[1]);
    expect(p.graphs[0].decisions!.find((x) => x.id === 'dec-newest')!.status).toBe('open');
    expect(T1 < T2).toBe(true);
  });
});
