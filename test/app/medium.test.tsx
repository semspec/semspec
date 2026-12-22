// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the medium layout, from 768 px to 1279 px. A mock of matchMedia sets the layout. jsdom computes
// no CSS, so a test of a style reads the classes of the component. A check in a browser measures the widths.
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/App';
import { flowEdge, flowNode, pickInTree, renderApp, renderWorkspace, settle, twoGraphs, wait, workspaceOf } from './harness';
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

  it('subtitle: shows no subtitle in the medium layout when the view button shows the label', () => {
    const data = twoGraphs();
    renderWorkspace(data, false, 'medium');
    expect(screen.queryByTestId('graph-label')).toBeNull();
    expect(screen.getByTestId('header-title').children).toHaveLength(1);
    expect(screen.getByTestId('header').textContent).not.toMatch(/\d+ nodes?|\d+ edges?/);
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

describe('the state across the 1280 px breakpoint', () => {
  it('keeps the search of the tree and the tree panel when the viewport grows to the wide layout and shrinks again', async () => {
    renderApp('product', { layout: 'medium' });
    const search = () => screen.getByRole('textbox', { name: 'Find in the tree' }) as HTMLInputElement;
    fireEvent.change(search(), { target: { value: 'Check' } });
    expect(search().value).toBe('Check');
    const panel = screen.getByTestId('tree-panel');
    act(() => setLayout('wide'));
    await settle();
    expect(screen.getByTestId('tree-panel')).toBe(panel);
    expect(search().value).toBe('Check');
    act(() => setLayout('medium'));
    await settle();
    expect(screen.getByTestId('tree-panel')).toBe(panel);
    expect(search().value).toBe('Check');
  });

  it('keeps the sort and the column filter of the table when the viewport grows to the wide layout', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Table' }));
    const table = screen.getByTestId('table-view');
    act(() => setLayout('wide'));
    await settle();
    expect(screen.getByTestId('table-view')).toBe(table);
  });
});

describe('the sheet and the clicks in the medium layout', () => {
  async function withEdge() {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    await settle();
    await waitFor(() => expect(flowEdge('dec-use-psp', 'epic-checkout')).toBeTruthy());
  }

  it('opens the details sheet again when the same edge is picked again after the sheet closes', async () => {
    await withEdge();
    fireEvent.click(flowEdge('dec-use-psp', 'epic-checkout'));
    expect(await screen.findByTestId('edge-details')).toBeTruthy();
    await userEvent.setup().keyboard('{Escape}');
    await waitFor(() => expect(detailsSheet()).toBeNull());
    fireEvent.click(flowEdge('dec-use-psp', 'epic-checkout'));
    expect(await screen.findByTestId('edge-details')).toBeTruthy();
    expect(detailsSheet()).toBeTruthy();
  });

  it('opens no sheet on a double click of a node and still expands the node', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    await settle();
    const node = flowNode('story-pay-by-card');
    fireEvent.click(node);
    fireEvent.click(node);
    fireEvent.doubleClick(node);
    await wait(1000);
    expect(detailsSheet()).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('walk');
  });

  it('opens the sheet after a single click once the double-click interval has passed', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    await settle();
    fireEvent.click(flowNode('story-pay-by-card'));
    expect(detailsSheet()).toBeNull();
    await wait(400);
    expect(detailsSheet()).toBeTruthy();
  });
});

describe('the widths in the medium layout', () => {
  it('limits the filters popover to the available height and scrolls it', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the filters' }));
    const popover = await screen.findByTestId('filters-popover');
    expect(popover.className).toMatch(/max-h-\(--available-height\)/);
    expect(popover.className).toMatch(/\boverflow-y-auto\b/);
  });

  it('puts the depth control in its own row below the search row', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    const depth = screen.getByTestId('depth-control');
    expect(screen.getByTestId('filter-row').contains(depth)).toBe(false);
    expect(within(depth).getByRole('group', { name: 'Depth below the scope node' })).toBeTruthy();
    act(() => setLayout('wide'));
    await settle();
    expect(screen.getByTestId('filter-row').contains(screen.getByTestId('depth-control'))).toBe(true);
  });

  it('truncates the name of the base and shows it on hover', () => {
    setLayout('medium');
    const base = 'release/a-very-long-name-of-a-branch-that-does-not-fit-the-header';
    render(<App data={workspaceOf('product')} diff={{ base, choose: false, graphs: {} }} />);
    const label = screen.getByTestId('base-label');
    expect(label.getAttribute('title')).toBe(`The page compares with ${base}`);
    expect(label.className).toMatch(/\bmax-w-56\b/);
    expect(label.className).toMatch(/\bmin-w-0\b/);
    expect(within(label).getByTestId('base-name').className).toMatch(/\btruncate\b/);
  });

  it('wraps the canvas tools and hides the legend by the width of the canvas', async () => {
    renderApp('product', { layout: 'medium' });
    await pickInTree('epic-checkout');
    await settle();
    const panel = screen.getByRole('button', { name: 'Re-layout the canvas' }).closest('.react-flow__panel')!;
    expect(panel.className).toMatch(/@max-xl:flex-wrap/);
    expect(panel.className).not.toMatch(/max-md:/);
    expect(document.querySelector('.react-flow')!.className).toMatch(/@container/);
  });
});
