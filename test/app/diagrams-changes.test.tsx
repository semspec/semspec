// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of a diagram in the Changes mode and of a diagram next to a walk. The diagram shows the current graph only,
// and an action that starts a walk returns the Graph view from the diagram to the graph.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildIndex, buildModel, graphDiff, nodeDiagrams, type Graph, type PageDiff, type ProfileInput } from '@semspec/core';
import { App } from '@/App';
import { useAppStore } from '@/lib/store';
import { flowNode, pickInTree, renderApp, settle } from './harness';
import { setPhone } from './setup';

HTMLCanvasElement.prototype.getContext = (() => null) as never;

const dir = `${process.cwd()}/fixtures/diagrams/orders/`;
const profile = JSON.parse(readFileSync(`${dir}profile.json`, 'utf8')) as ProfileInput;
const current = JSON.parse(readFileSync(`${dir}graph.json`, 'utf8')) as Graph;

// The base: the order process had a phase Lost, with a transition from New to it. The current graph has neither.
const base = (): Graph => ({
  items: [
    ...(current.items as Record<string, any>[]).map((n) => (n.key === 'ph-new' ? { ...n, 'moves-to': [...n['moves-to'], { to: 'ph-lost', on: 'customer vanishes' }] } : n)),
    { key: 'ph-lost', type: 'phase', label: 'Lost', process: ['proc-order'], final: true },
  ],
});

const model = buildModel(current, profile);
const workspace = { title: 'diagrams', graphs: [{ id: 'main', label: model.profile.project, model }] };
const diff: PageDiff = { base: 'main', choose: false, graphs: { main: graphDiff(base(), current, profile) } };

const panel = () => screen.getByTestId('details-panel');
const marked = (root: HTMLElement) => [...root.querySelectorAll('[data-node]')].map((el) => el.getAttribute('data-node')).sort();

describe('req-mermaid-views: one-text', () => {
  it('draws the diagram of the current graph in the Changes mode, with no removed state and no removed transition', async () => {
    setPhone(false);
    render(<App data={workspace} diff={diff} />);
    await pickInTree('proc-order');
    const expected = nodeDiagrams(buildIndex(model), 'proc-order')[0];
    const before = marked(panel());
    expect(before).toEqual([...Object.values(expected.boxes), ...Object.values(expected.labels)].sort());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Colour the nodes by change' }));
    await settle();
    // The canvas shows the removed node, and the diagram does not.
    expect(flowNode('ph-lost')).toBeTruthy();
    const section = within(panel()).getByTestId('diagram-section');
    expect(marked(section)).toEqual(before);
    expect(section.textContent).not.toContain('Lost');
    expect(section.textContent).not.toContain('customer vanishes');
    // The Graph view shows the same diagram.
    await userEvent.setup().click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Order states' }));
    await settle();
    expect(marked(screen.getByTestId('diagram-canvas'))).toEqual(before);
    expect(screen.getByTestId('diagram-canvas').textContent).not.toContain('Lost');
  });
});

describe('req-mermaid-views: view', () => {
  it('returns the Graph view from the diagram to the graph when an action starts a walk', async () => {
    renderApp('diagrams/orders');
    await pickInTree('proc-order');
    const user = userEvent.setup();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Order states' }));
    await settle();
    expect(screen.getByTestId('diagram-canvas')).toBeTruthy();
    // Hide starts a walk from the nodes of the scope, as an expand does.
    await user.click(screen.getByRole('button', { name: 'Neighbours and expand' }));
    await user.click(await screen.findByRole('button', { name: /Hide/ }));
    await settle();
    expect(screen.queryByTestId('diagram-canvas')).toBeNull();
    expect(document.querySelector('.react-flow')).toBeTruthy();
    expect(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Graph' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('drops the choice of the diagram when the Show the changes action starts a walk', async () => {
    setPhone(false);
    render(<App data={workspace} diff={diff} />);
    await pickInTree('proc-order');
    const user = userEvent.setup();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Order states' }));
    await settle();
    expect(screen.getByTestId('diagram-canvas')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Colour the nodes by change' }));
    await settle();
    expect(useAppStore.getState().graphs.main.diagram).toBe('order-states');
    await user.click(screen.getByRole('button', { name: 'Remove the scope' }));
    await user.click(await screen.findByRole('button', { name: 'Show the changes' }));
    await settle();
    expect(useAppStore.getState().graphs.main.diagram).toBeNull();
    expect(document.querySelector('.react-flow')).toBeTruthy();
  });
});
