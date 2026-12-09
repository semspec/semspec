// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the option sections of the details panel, on 2 fixtures with different keys.
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAppStore } from '@/lib/store';
import { fixtureModel, installStorage, pickInTree, renderApp, renderWorkspace, wait } from './harness';

const panel = () => screen.getByTestId('details-panel');

function workspace() {
  const a = fixtureModel('product');
  const b = fixtureModel('safety');
  return { title: 'Option workspace', graphs: [{ id: 'product', label: 'Product', model: a }, { id: 'safety', label: 'Safety', model: b }] };
}

beforeEach(() => installStorage());

describe('req-details-panel: option-cards', () => {
  it('shows each object of the list field as a card with the primary value as the heading', async () => {
    renderApp('product');
    await pickInTree('story-pay-by-card');
    expect(within(panel()).getByText('Charge once')).toBeTruthy();
    expect(within(panel()).getByText('A card pays a basket one time.')).toBeTruthy();
    expect(within(panel()).getByText('Keep the basket')).toBeTruthy();
  });

  it('shows the secondary value with its prefix and no text line for an object with no secondary value', async () => {
    renderApp('glossary');
    await pickInTree('scale');
    expect(within(panel()).getByText('Warm up')).toBeTruthy();
    expect(within(panel()).getByText('Tip: Play it slowly.')).toBeTruthy();
    const bare = within(panel()).getByText('Bare use').parentElement!;
    expect(bare.textContent).toBe('Bare use');
  });
});

describe('req-details-panel: option-rows', () => {
  it('shows 1 line for each row with a value, in the order of the rows, and none for a row with no value', async () => {
    renderApp('product');
    await pickInTree('story-pay-by-card');
    const card = within(panel()).getByText('Charge once').parentElement!;
    const lines = [...card.querySelectorAll('span')].map((s) => s.textContent);
    expect(lines).toEqual(['Team: web', 'Active: Yes', 'Regions: EU, UK', 'Maximum: 3', 'Standard: Card Data Standard Clause 3(a)', 'Related: hz-fire', 'Limits: {"perDay":2,"currency":"EUR"}']);
    expect(card.textContent).not.toContain('Missing');
  });

  it('shows the rows of the other fixture with its own keys', async () => {
    renderApp('glossary');
    await pickInTree('scale');
    const card = within(panel()).getByText('Warm up').parentElement!;
    expect([...card.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['See also: Chord', 'Checked: Yes', 'Scores: [3,4]']);
  });
});

describe('req-details-panel: option-values', () => {
  it('shows a boolean as No and a list of texts joined with a comma', async () => {
    renderApp('product');
    await pickInTree('story-pay-by-card');
    const second = within(panel()).getByText('Keep the basket').parentElement!;
    expect(second.textContent).toContain('Active: No');
    expect(within(panel()).getByText('Regions: EU, UK')).toBeTruthy();
  });
});

describe('req-details-panel: option-node-link', () => {
  it('shows the title of a node of the same graph and selects the node', async () => {
    renderWorkspace(workspace());
    await pickInTree('story-pay-by-card');
    const link = within(panel()).getByRole('button', { name: 'Card Data Standard Clause 3(a)' });
    expect(link.getAttribute('title')).toBe('std-card-data');
    await userEvent.setup().click(link);
    await wait(300);
    expect(useAppStore.getState().active).toBe('product');
    expect(useAppStore.getState().graphs.product.selected).toBe('std-card-data');
  });

  it('shows the title of a node of another graph and jumps to the node', async () => {
    renderWorkspace(workspace());
    await pickInTree('story-pay-by-card');
    await userEvent.setup().click(within(panel()).getAllByTitle('hz-fire')[0]);
    await wait(700);
    expect(useAppStore.getState().active).toBe('safety');
    expect(useAppStore.getState().graphs.safety.selected).toBe('hz-fire');
  });

  it('shows the title of a node of the graph of the active view and selects it when the view id differs from the graph id', async () => {
    const data = { ...workspace(), views: [{ id: 'overview', label: 'Overview', graph: 'product' }, { id: 'hazards', label: 'Hazards', graph: 'safety' }] };
    renderWorkspace(data);
    await pickInTree('story-pay-by-card');
    const link = within(panel()).getByRole('button', { name: 'Card Data Standard Clause 3(a)' });
    await userEvent.setup().click(link);
    await wait(700);
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull();
    expect(useAppStore.getState().active).toBe('overview');
    expect(useAppStore.getState().graphs.overview.selected).toBe('std-card-data');
  });

  it('shows the text as it is when no node of the workspace has it as its id', async () => {
    renderWorkspace(workspace());
    await pickInTree('story-pay-by-card');
    expect(within(panel()).getByText('Standard: no-such-node')).toBeTruthy();
  });
});

describe('req-details-panel: option-kinds', () => {
  it('shows a section with no list of kinds for each node that has the list field', async () => {
    renderApp('product', { edit: (_p, g) => { g.nodes.find((n: any) => n.id === 'epic-checkout').rules = [{ name: 'Epic rule' }]; } });
    await pickInTree('epic-checkout');
    expect(within(panel()).getByText('Epic rule')).toBeTruthy();
    expect(within(panel()).getByText('Rules')).toBeTruthy();
  });

  it('shows a section with a list of kinds only for a node of these kinds', async () => {
    renderApp('glossary');
    await pickInTree('scale');
    expect(within(panel()).getByText('Practice')).toBeTruthy();
    cleanup();
    renderApp('glossary', { edit: (p) => { p.details.optionSections[0].kinds = ['group']; } });
    await pickInTree('scale');
    expect(within(panel()).queryByText('Practice')).toBeNull();
    expect(within(panel()).queryByText('Warm up')).toBeNull();
  });
});
