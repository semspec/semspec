// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the diagrams in the page: the section of the details panel, the switch of the Graph view and its kept state,
// and the click on a box or a label. Pele draws the SVG. The tests run with 2 profiles that use different names.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanup, act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import { buildIndex, nodeDiagrams } from '@semspec/core';
import { fixtureModel, installStorage, pickInTree, renderApp, settle, storedState, wait, workspaceOf } from './harness';

const CASES = [
  { fixture: 'diagrams/orders', owner: 'proc-order', label: 'Order states', box: 'ph-new', boxTitle: 'New', labelNode: 'sig-pay-ok', labelTitle: 'Payment confirmed', plain: 'ph-new', flow: 'flow-checkout', flowLabel: 'Checkout event model', flowBox: 'act-place', flowTitle: 'Place order' },
  { fixture: 'diagrams/reviews', owner: 'wf-review', label: 'Review stages', box: 'st-review', boxTitle: 'In review', labelNode: 'ev-submitted', labelTitle: 'Paper submitted', plain: 'st-draft', flow: 'sc-submit', flowLabel: 'Review story', flowBox: 'rq-submit', flowTitle: 'Submit paper' },
] as const;

// jsdom has no canvas. Pele then measures text with its own estimate. This stub keeps the log quiet.
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const panel = () => screen.getByTestId('details-panel');
const sections = () => within(panel()).queryAllByTestId('diagram-section');
const dataNode = (root: HTMLElement, id: string) => root.querySelector(`[data-node="${id}"]`) as SVGElement | null;
const detailsTitle = () => panel().querySelector('h2')!.textContent;

describe.each(CASES)('req-mermaid-views: page with $fixture', (c) => {
  it('draws the diagram of the selected node in a section of the details panel', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    expect(sections()).toHaveLength(1);
    const section = sections()[0];
    expect(within(section).getByRole('heading', { name: c.label })).toBeTruthy();
    const svg = section.querySelector('svg.pele')!;
    expect(svg).toBeTruthy();
    expect(svg.querySelectorAll('.pele-node').length).toBeGreaterThanOrEqual(3);
    expect(dataNode(section, c.box)).toBeTruthy();
    // The page draws the text of the core: each box and each label of a node in the text is marked in the SVG.
    const text = nodeDiagrams(buildIndex(fixtureModel(c.fixture)), c.owner)[0];
    expect(text.label).toBe(c.label);
    const marked = [...section.querySelectorAll('[data-node]')].map((el) => el.getAttribute('data-node')).sort();
    expect(marked).toEqual([...Object.values(text.boxes), ...Object.values(text.labels)].sort());
  });

  it('shows no diagram section for a node whose kind owns no diagram', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    await userEvent.setup().click(dataNode(panel(), c.box)!);
    await settle();
    expect(detailsTitle()).toBe(c.boxTitle);
    expect(sections()).toHaveLength(0);
  });

  it('opens the node of a box with a click on the box', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    expect(detailsTitle()).not.toBe(c.boxTitle);
    await userEvent.setup().click(dataNode(panel(), c.box)!);
    await settle();
    expect(detailsTitle()).toBe(c.boxTitle);
    expect(panel().textContent).toContain(c.box);
  });

  it('opens the node that a label names with a click on the label', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const label = dataNode(panel(), c.labelNode)!;
    expect(label.classList.contains('pele-edge-label')).toBe(true);
    expect(label.textContent).toBe(c.labelTitle);
    await userEvent.setup().click(label);
    await settle();
    expect(detailsTitle()).toBe(c.labelTitle);
  });

  it('opens the node of a box with the keyboard', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const box = dataNode(panel(), c.box)!;
    expect(box.getAttribute('role')).toBe('button');
    expect(box.getAttribute('aria-label')).toBe(`Open ${c.boxTitle}`);
    const user = userEvent.setup();
    act(() => box.focus());
    await user.keyboard('{Enter}');
    await settle();
    expect(detailsTitle()).toBe(c.boxTitle);
  });

  it('draws the event model of a flow and opens the node of a step', async () => {
    renderApp(c.fixture);
    await pickInTree(c.flow);
    expect(within(sections()[0]).getByRole('heading', { name: c.flowLabel })).toBeTruthy();
    expect(sections()[0].querySelectorAll('.pele-node')).toHaveLength(5);
    expect(sections()[0].querySelector('.pele-em-data')).toBeTruthy();
    await userEvent.setup().click(dataNode(panel(), c.flowBox)!);
    await settle();
    expect(detailsTitle()).toBe(c.flowTitle);
  });

  it('shows the row labels and the node titles of an event model in the drawing', async () => {
    renderApp(c.fixture, { edit: (p) => (p.diagrams.find((d: any) => d.type === 'eventmodeling').eventmodeling.rowLabels = { ui: 'Presentation', event: 'Domain' }) });
    await pickInTree(c.flow);
    const text = nodeDiagrams(buildIndex(fixtureModel(c.fixture)), c.flow)[0];
    const shown = [...sections()[0].querySelectorAll('tspan')].map((el) => el.textContent);
    expect(shown).toEqual(expect.arrayContaining(['Presentation', 'Command/Read Model', 'Domain', c.flowTitle]));
    expect(shown).not.toContain('UI/Automation');
    expect(shown).not.toContain('Events');
    for (const name of Object.keys(text.titles)) expect(shown).not.toContain(name);
    for (const title of Object.values(text.titles)) expect(shown).toContain(title);
    // A box still opens its node.
    expect(dataNode(sections()[0], c.flowBox)!.textContent).toContain(c.flowTitle);
  });

  it('takes its colours from the theme tokens with the class of the diagram, so a switch of the theme needs no new drawing', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const wrapper = sections()[0].querySelector('.semspec-diagram') as HTMLElement;
    const svg = wrapper.querySelector('svg')!;
    // The SVG reads the colours from the variables of pele.
    expect(svg.getAttribute('style')).toContain('var(--pele-bg');
    const css = readFileSync(`${process.cwd()}/packages/app/src/index.css`, 'utf8');
    const block = css.slice(css.indexOf('.semspec-diagram {'), css.indexOf('}', css.indexOf('.semspec-diagram {')));
    for (const [pele, token] of [['bg', 'card'], ['fg', 'foreground'], ['muted', 'muted-foreground'], ['surface', 'secondary'], ['border', 'ring'], ['accent', 'primary']]) expect(block).toContain(`--pele-${pele}: var(--${token});`);
    // The tokens change with the class dark, and the drawing stays.
    document.documentElement.classList.add('dark');
    await settle();
    document.documentElement.classList.remove('dark');
    expect(sections()[0].querySelector('svg')).toBe(svg);
  });

  it('shows the switch of the Graph view for a scope that owns a diagram, and draws the diagram in place of the graph', async () => {
    renderApp(c.fixture);
    expect(screen.queryByTestId('diagram-switch')).toBeNull();
    await pickInTree(c.owner);
    const sw = screen.getByTestId('diagram-switch');
    const items = within(sw).getAllByRole('button');
    expect(items.map((i) => i.textContent)).toEqual(['Graph', c.label]);
    expect(items[0].getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.react-flow')).toBeTruthy();
    expect(screen.queryByTestId('diagram-canvas')).toBeNull();
    const user = userEvent.setup();
    await user.click(items[1]);
    await settle();
    expect(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }).getAttribute('aria-pressed')).toBe('true');
    const canvas = screen.getByTestId('diagram-canvas');
    expect(canvas.querySelector('svg.pele')).toBeTruthy();
    expect(document.querySelector('.react-flow')).toBeNull();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Graph' }));
    await settle();
    expect(screen.queryByTestId('diagram-canvas')).toBeNull();
    expect(document.querySelector('.react-flow')).toBeTruthy();
  });

  it('opens a node with a click on a box of the diagram in the Graph view', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const user = userEvent.setup();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }));
    await settle();
    await user.click(dataNode(screen.getByTestId('diagram-canvas'), c.box)!);
    await settle();
    expect(detailsTitle()).toBe(c.boxTitle);
  });

  it('keeps the switch in the state of the view and in the stored state', async () => {
    const store = installStorage();
    const first = renderApp(c.fixture);
    await pickInTree(c.owner);
    await userEvent.setup().click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }));
    await settle();
    await wait(300);
    const id = c.owner === 'proc-order' ? 'order-states' : 'review-states';
    expect(Object.values(storedState(store).graphs as Record<string, { diagram: string }>)[0].diagram).toBe(id);
    first.unmount();
    renderApp(c.fixture);
    await settle();
    expect(screen.getByTestId('diagram-canvas').querySelector('svg.pele')).toBeTruthy();
    expect(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }).getAttribute('aria-pressed')).toBe('true');
  });

  it('drops a stored diagram that the profile does not have', async () => {
    const store = installStorage();
    renderApp(c.fixture);
    await pickInTree(c.owner);
    await userEvent.setup().click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }));
    await settle();
    await wait(300);
    const state = storedState(store);
    for (const g of Object.values(state.graphs as Record<string, { diagram: string }>)) g.diagram = 'nothing';
    store.set([...store.keys()].find((k) => k.startsWith('semspec:'))!, JSON.stringify(state));
    // The first page unmounts, so only 1 canvas asks the shared layout client.
    cleanup();
    render(<App data={workspaceOf(c.fixture)} />);
    await settle();
    expect(screen.queryByTestId('diagram-canvas')).toBeNull();
    expect(document.querySelector('.react-flow')).toBeTruthy();
  });

  it('shows the graph for a scope with no diagram, and no switch in the Cards view and in the Table', async () => {
    renderApp(c.fixture);
    await pickInTree(c.plain);
    expect(screen.queryByTestId('diagram-switch')).toBeNull();
    await pickInTree(c.owner);
    const user = userEvent.setup();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }));
    await settle();
    await user.click(screen.getByRole('tab', { name: 'Cards' }));
    await settle();
    expect(screen.queryByTestId('diagram-switch')).toBeNull();
    expect(screen.queryByTestId('diagram-canvas')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    await settle();
    expect(screen.queryByTestId('diagram-switch')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Graph' }));
    await settle();
    // The choice stays: the Graph view shows the diagram again.
    expect(screen.getByTestId('diagram-canvas')).toBeTruthy();
  });

  it('shows 1 section for each diagram that the kind owns', async () => {
    renderApp(c.fixture, {
      edit: (profile) => {
        const first = profile.diagrams[0];
        profile.diagrams.push({ ...first, id: 'second', label: 'Second view' });
      },
    });
    await pickInTree(c.owner);
    expect(sections()).toHaveLength(2);
    expect(sections().map((s) => within(s).getByRole('heading').textContent)).toEqual([c.label, 'Second view']);
    expect(within(screen.getByTestId('diagram-switch')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Graph', c.label, 'Second view']);
  });
});

describe('req-mermaid-views: page without diagrams', () => {
  it('shows no section and no switch for a profile without the key diagrams', async () => {
    renderApp('product');
    await pickInTree('epic-checkout');
    expect(screen.queryByTestId('diagram-section')).toBeNull();
    expect(screen.queryByTestId('diagram-switch')).toBeNull();
  });
});
