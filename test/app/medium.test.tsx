// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the medium layout, from 768 px to 1279 px. A mock of matchMedia sets the layout. jsdom computes
// no CSS, so a test of a style reads the classes of the component. A check in a browser measures the widths.
import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flowNode, pickInTree, renderApp, renderWorkspace, settle, twoGraphs } from './harness';
import { setLayout } from './setup';

const detailsSheet = () => screen.queryByTestId('details-sheet');

describe('the panels in the medium layout', () => {
  it('opens the details panel in a sheet with a header button and shows no details column', async () => {
    renderApp('product', { layout: 'medium' });
    expect(screen.queryByTestId('phone-header')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Side panels' })).toBeNull();
    expect(screen.queryByText('Nothing selected')).toBeNull();
    await userEvent.setup().click(within(screen.getByTestId('header')).getByRole('button', { name: 'Open the details' }));
    const sheet = await screen.findByTestId('details-sheet');
    expect(within(sheet).getByText('Nothing selected')).toBeTruthy();
  });

  it('opens the details sheet when a node on the canvas is picked', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    expect(detailsSheet()).toBeNull();
    fireEvent.click(flowNode('story-pay-by-card'));
    const sheet = await screen.findByTestId('details-sheet');
    expect(sheet.textContent).toContain('story-pay-by-card');
  });

  it('opens no sheet when a node in the tree is picked', async () => {
    renderApp('safety', { layout: 'medium' });
    await pickInTree('g-safe-operation');
    await settle();
    expect(screen.getByTestId('scope-chip')).toBeTruthy();
    expect(detailsSheet()).toBeNull();
  });

  it('keeps the tree in its side panel and shows no tree button', () => {
    renderApp('safety', { layout: 'medium' });
    expect(within(screen.getByTestId('tree-column')).getByTestId('tree-panel')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open the tree' })).toBeNull();
    expect(screen.queryByTestId('tree-sheet')).toBeNull();
  });

  it('shows the full text of a tree label on hover', () => {
    renderApp('product', { layout: 'medium' });
    const label = within(screen.getByTestId('tree-panel')).getByText('Product tree');
    expect(label.className).toMatch(/\btruncate\b/);
    expect(label.getAttribute('title')).toBe('Product tree');
  });

  it('closes the details sheet when the viewport grows to the wide layout', async () => {
    renderApp('product', { layout: 'medium' });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the details' }));
    await screen.findByTestId('details-sheet');
    act(() => setLayout('wide'));
    await waitFor(() => expect(detailsSheet()).toBeNull());
    expect(screen.getByRole('navigation', { name: 'Side panels' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open the details' })).toBeNull();
  });
});

describe('the header in the medium layout', () => {
  it('keeps the title and the subtitle of the header on 1 line each', () => {
    renderApp('safety', { layout: 'medium' });
    const title = screen.getByTestId('header-title');
    expect(title.className).toMatch(/\bmin-w-0\b/);
    const [name, subtitle] = [...title.children] as HTMLElement[];
    expect(name.className).toMatch(/\btruncate\b/);
    expect(subtitle.className).toMatch(/\btruncate\b/);
    expect(subtitle.getAttribute('title')).toBe(subtitle.textContent);
    expect(screen.getByTestId('header').className).toMatch(/\bh-12\b/);
  });

  it('moves the status colour and the theme into the menu', async () => {
    renderApp('safety', { layout: 'medium' });
    const header = screen.getByTestId('header');
    expect(within(header).queryByRole('button', { name: /^Colour the nodes by/ })).toBeNull();
    expect(within(header).queryByRole('group', { name: 'Theme' })).toBeNull();
    // A click outside the phone layout does not open the menu in jsdom. The keyboard opens it.
    within(header).getByRole('button', { name: 'Menu' }).focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(await screen.findByText(/Colour by assurance/)).toBeTruthy();
    expect(screen.getByText('Theme')).toBeTruthy();
    expect(screen.getByText('Reset the view')).toBeTruthy();
  });

  it('shows only the counts in the subtitle when the view button shows the label', () => {
    const data = twoGraphs();
    renderWorkspace(data, false, 'medium');
    const subtitle = screen.getByTestId('header-title').children[1] as HTMLElement;
    expect(subtitle.textContent).toMatch(/^\d+ nodes · \d+ edges$/);
    expect(screen.getByRole('button', { name: 'Views' }).textContent).toContain(data.graphs[0].label);
  });

  it('keeps the text of the header on 1 line', () => {
    renderApp('safety', { layout: 'medium' });
    const header = screen.getByTestId('header');
    expect(header.className).toMatch(/\bwhitespace-nowrap\b/);
    expect(screen.getByTestId('header-title').children[1].className).toMatch(/\btruncate\b/);
    expect(within(header).getByRole('button', { name: 'Menu' })).toBeTruthy();
    expect(within(header).getByRole('button', { name: 'Open the details' })).toBeTruthy();
    expect(within(header).getByRole('tablist', { name: 'View' })).toBeTruthy();
  });

  it('truncates the name of the scope chip and shows it on hover', async () => {
    renderApp('safety', { layout: 'medium' });
    const whole = within(screen.getByTestId('header')).getByRole('button', { name: 'Whole graph' });
    expect(whole.className).toMatch(/\bwhitespace-nowrap\b/);
    await userEvent.setup().click(whole);
    const chip = screen.getByTestId('scope-chip');
    expect(chip.className).toMatch(/\bmin-w-0\b/);
    expect(chip.className).toMatch(/\bwhitespace-nowrap\b/);
    const name = within(chip).getByText('Whole graph');
    expect(name.className).toMatch(/\btruncate\b/);
    expect(name.getAttribute('title')).toBe('Whole graph');
    await pickInTree('g-safe-operation');
    await settle();
    const node = within(screen.getByTestId('scope-chip')).getByTitle('g-safe-operation');
    expect(node.className).toMatch(/\btruncate\b/);
  });

  it('moves the Changes mode and the review into the menu', async () => {
    renderApp('safety', { layout: 'medium' });
    const header = screen.getByTestId('header');
    expect(within(header).queryByRole('button', { name: 'Colour the nodes by change' })).toBeNull();
    expect(within(header).queryByTestId('review-toggle')).toBeNull();
    within(header).getByRole('button', { name: 'Menu' }).focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(await screen.findByText(/Colour by change/)).toBeTruthy();
  });

  it('lets the view button and the scope chip shrink', async () => {
    renderWorkspace(twoGraphs(), false, 'medium');
    const views = screen.getByRole('button', { name: 'Views' });
    expect(views.className).toMatch(/\bmin-w-0\b/);
    expect(views.className).toMatch(/(^|\s)shrink(\s|$)/);
    await pickInTree('epic-checkout');
    expect(screen.getByTestId('scope-chip').className).toMatch(/\bmin-w-0\b/);
  });
});

describe('the filters in the medium layout', () => {
  const filtersButton = () => screen.getByRole('button', { name: 'Open the filters' });

  it('shows the search and 1 Filters button with the count of the active facets', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    const row = screen.getByTestId('filter-row');
    expect(within(row).getByRole('button', { name: 'Open the filters' })).toBeTruthy();
    expect(within(row).queryAllByRole('button', { name: /^Filter by/ })).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Filter by kind' })).toBeNull();
    expect(filtersButton().textContent).toBe('Filters');
    const user = userEvent.setup();
    await user.click(filtersButton());
    await user.click(await screen.findByRole('button', { name: 'Show the values of kind' }));
    await user.click(await screen.findByRole('option', { name: /Epic/ }));
    await settle();
    expect(filtersButton().textContent).toBe('Filters1');
  });

  it('lists the facets with their selected counts and shows the values of a pick with a back button', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    const user = userEvent.setup();
    await user.click(filtersButton());
    const popover = await screen.findByTestId('filters-popover');
    const rows = within(popover).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(rows).toContain('Show the values of kind');
    expect(rows.length).toBeGreaterThan(1);
    await user.click(within(popover).getByRole('button', { name: 'Show the values of kind' }));
    expect(await within(popover).findByRole('option', { name: /Epic/ })).toBeTruthy();
    expect(within(popover).queryByRole('button', { name: 'Show the values of status' })).toBeNull();
    await user.click(within(popover).getByRole('button', { name: 'Back to the facets' }));
    expect(within(popover).getByRole('button', { name: 'Show the values of kind' })).toBeTruthy();
    await user.click(within(popover).getByRole('button', { name: 'Show the values of kind' }));
    await user.click(await within(popover).findByRole('option', { name: /Epic/ }));
    await user.click(within(popover).getByRole('button', { name: 'Back to the facets' }));
    expect(within(within(popover).getByRole('button', { name: 'Show the values of kind' })).getByText('1')).toBeTruthy();
  });

  it('sets the same filter as a facet button and shows it as a chip', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    const user = userEvent.setup();
    await user.click(filtersButton());
    await user.click(await screen.findByRole('button', { name: 'Show the values of kind' }));
    await user.click(await screen.findByRole('option', { name: /Epic/ }));
    await settle();
    await user.keyboard('{Escape}');
    await settle();
    const viaPopover = screen.getAllByRole('button', { name: /^Remove the filter / }).map((b) => b.getAttribute('aria-label'));
    expect(viaPopover).toEqual(['Remove the filter Kind: Epic']);
    // The wide layout shows the same filter on its facet button.
    act(() => setLayout('wide'));
    await settle();
    expect(within(screen.getByRole('button', { name: 'Filter by kind' })).getByText('1')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Remove the filter / }).map((b) => b.getAttribute('aria-label'))).toEqual(viaPopover);
  });

  it('shows the facet buttons from 1280 px up', () => {
    renderApp('product', { layout: 'wide' });
    expect(screen.queryByRole('button', { name: 'Open the filters' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filter by kind' })).toBeTruthy();
  });
});
