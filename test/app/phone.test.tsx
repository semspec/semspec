// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the phone layout. A mock of matchMedia sets the breakpoint. jsdom computes no CSS,
// so a test of a style reads the classes of the component.
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flowNode, pickInTree, renderApp, settle } from './harness';

const treeSheet = () => screen.queryByTestId('tree-sheet');
const detailsSheet = () => screen.queryByTestId('details-sheet');

// Starts the app on a phone with a scope, so the canvas and the table have nodes.
async function phoneWithScope() {
  renderApp('product', { phone: true });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Open the tree' }));
  await pickInTree('epic-checkout');
  await waitFor(() => expect(treeSheet()).toBeNull());
  await settle();
  return user;
}

describe('the sheets on a phone', () => {
  it('opens the tree in a sheet with a toolbar button', async () => {
    renderApp('product', { phone: true });
    expect(screen.getByTestId('phone-header')).toBeTruthy();
    expect(screen.queryByTestId('tree-panel')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the tree' }));
    const sheet = await screen.findByTestId('tree-sheet');
    expect(within(sheet).getByTestId('tree-panel')).toBeTruthy();
  });

  it('opens the details panel in a sheet with a toolbar button', async () => {
    renderApp('product', { phone: true });
    expect(detailsSheet()).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the details' }));
    const sheet = await screen.findByTestId('details-sheet');
    expect(within(sheet).getByText('Nothing selected')).toBeTruthy();
  });

  it('opens the details sheet when a node is picked', async () => {
    await phoneWithScope();
    expect(detailsSheet()).toBeNull();
    fireEvent.click(flowNode('story-pay-by-card'));
    const sheet = await screen.findByTestId('details-sheet');
    expect(sheet.textContent).toContain('story-pay-by-card');
  });

  it('closes a sheet with its close button', async () => {
    renderApp('product', { phone: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open the tree' }));
    const sheet = await screen.findByTestId('tree-sheet');
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(treeSheet()).toBeNull());
  });

  it('closes a sheet with the Escape key', async () => {
    renderApp('product', { phone: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open the details' }));
    await screen.findByTestId('details-sheet');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(detailsSheet()).toBeNull());
  });

  it('closes a sheet with a tap outside it', async () => {
    renderApp('product', { phone: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open the tree' }));
    await screen.findByTestId('tree-sheet');
    const overlay = document.querySelector('[data-slot="sheet-overlay"]') as HTMLElement;
    expect(overlay).toBeTruthy();
    await user.click(overlay);
    await waitFor(() => expect(treeSheet()).toBeNull());
  });

  it('closes an open sheet when the viewport grows to the desktop layout', async () => {
    const { setPhone } = await import('./setup');
    renderApp('product', { phone: true });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the tree' }));
    await screen.findByTestId('tree-sheet');
    const { act } = await import('@testing-library/react');
    act(() => setPhone(false));
    await waitFor(() => expect(treeSheet()).toBeNull());
    expect(screen.queryByTestId('phone-header')).toBeNull();
  });
});

describe('the layout from 1280 px', () => {
  it('keeps the tree and the details panel in their side panels and shows no sheet button', async () => {
    renderApp('product', { phone: false });
    expect(screen.queryByTestId('phone-header')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open the tree' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open the details' })).toBeNull();
    expect(screen.getByTestId('tree-panel')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Side panels' })).toBeTruthy();
    expect(screen.getByText('Nothing selected')).toBeTruthy();
    expect(treeSheet()).toBeNull();
    expect(detailsSheet()).toBeNull();
  });
});

describe('the toolbar, the filters and the tabs on a phone', () => {
  it('keeps each control of the header reachable', async () => {
    renderApp('product', { phone: true });
    const header = screen.getByTestId('phone-header');
    ['Open the tree', 'Open the details', 'Menu'].forEach((name) => {
      const button = within(header).getByRole('button', { name });
      expect(button.className, name).toMatch(/\bsize-10\b/);
    });
    // The graph switch, the status colour and the theme are in the menu.
    await userEvent.setup().click(within(header).getByRole('button', { name: 'Menu' }));
    expect(await screen.findByText(/Colour by result/)).toBeTruthy();
    expect(screen.getByText('Theme')).toBeTruthy();
  });

  it('puts the view tabs, the scope and the base in 1 wrapping row below the title row', async () => {
    renderApp('product', { phone: true });
    const tabs = within(screen.getByTestId('phone-header')).getByRole('tablist', { name: 'View' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Graph', 'Cards', 'Table']);
    expect(tabs.className).toMatch(/\bw-fit\b/);
    expect(tabs.className).not.toMatch(/\bw-full\b/);
    const header = screen.getByTestId('phone-header');
    expect(header.children).toHaveLength(2);
    const row2 = within(header).getByTestId('phone-header-row2');
    expect(row2.className).toMatch(/\bflex-wrap\b/);
    expect(row2.contains(tabs)).toBe(true);
  });

  it('wraps the filters and replaces the facet buttons with 1 Filters button', async () => {
    const user = await phoneWithScope();
    const bar = screen.getByTestId('filter-bar');
    expect(bar.firstElementChild!.className).toMatch(/\bflex-wrap\b/);
    expect(screen.queryByRole('button', { name: 'Filter by kind' })).toBeNull();
    const button = screen.getByRole('button', { name: 'Open the filters' });
    expect(button.className).toMatch(/pointer-coarse:h-10/);
    await user.click(button);
    expect(await screen.findByRole('button', { name: 'Show the values of kind' })).toBeTruthy();
  });

  it('wraps the tools of the canvas and hides the mini map and the legend', async () => {
    await phoneWithScope();
    expect(document.querySelector('.react-flow__minimap')).toBeNull();
    const tool = screen.getByRole('button', { name: 'Re-layout the canvas' });
    expect(tool.className).toMatch(/pointer-coarse:size-10/);
    expect(tool.closest('.react-flow__panel')!.className).toMatch(/@max-xl:flex-wrap/);
    expect(screen.getByText('Scenario', { selector: 'span' }).closest('div')!.className).toMatch(/@max-xl:hidden/);
  });

  it('shows the mini map on the desktop layout', async () => {
    renderApp('product', { phone: false });
    await pickInTree('epic-checkout');
    await settle();
    expect(document.querySelector('.react-flow__minimap')).toBeTruthy();
  });

  it('scrolls the Table in its own box and keeps the page from scrolling', async () => {
    const user = await phoneWithScope();
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    const view = screen.getByTestId('table-view');
    const box = within(view).getByRole('table').parentElement!;
    expect(box.className).toMatch(/\boverflow-auto\b/);
    expect(box.className).toMatch(/\bmin-h-0\b/);
    // The table is wider than the box, and the root of the page clips what is left.
    expect(Number.parseInt(within(view).getByRole('table').style.minWidth)).toBeGreaterThan(375);
    expect(screen.getByTestId('phone-header').parentElement!.className).toMatch(/\boverflow-hidden\b/);
  });

  it('shows the touch size of a control and a tab list on a coarse pointer only', async () => {
    const user = await phoneWithScope();
    const header = screen.getByTestId('phone-header');
    ['Open the tree', 'Open the details', 'Menu'].forEach((name) => {
      const cls = within(header).getByRole('button', { name }).className;
      expect(cls, name).toMatch(/pointer-coarse:size-10/);
      expect(cls, name).not.toMatch(/(^|\s)size-10/);
      expect(cls, name).not.toMatch(/max-md:size-10/);
    });
    const open = screen.getByRole('button', { name: 'Open the filters' });
    expect(open.className).toMatch(/pointer-coarse:h-10/);
    expect(open.className).not.toMatch(/max-md:h-10/);
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    expect(screen.getByRole('button', { name: /Column filters/ }).className).toMatch(/pointer-coarse:h-10/);
    const view = screen.getByRole('tablist', { name: 'View' }).className;
    expect(view).toMatch(/pointer-coarse:group-data-horizontal\/tabs:h-10/);
    expect(view).not.toMatch(/tabs:h-12/);
    await user.click(within(header).getByRole('button', { name: 'Open the details' }));
    const side = (await screen.findByRole('tablist', { name: 'Side panels' })).className;
    expect(side).toMatch(/pointer-coarse:group-data-horizontal\/tabs:h-10/);
    expect(side).not.toMatch(/(^|\s)group-data-horizontal\/tabs:h-1[02]/);
  });

  it('puts the search and the Filters button in 1 row on a phone', async () => {
    renderApp('product', { phone: true });
    const search = screen.getByRole('textbox', { name: 'Search id, title and statement' }).closest('[data-slot="input-group"]')!;
    expect(search.className).toMatch(/max-md:flex-1/);
    expect(search.className).toMatch(/max-md:min-w-0/);
    expect(search.className).not.toMatch(/max-md:w-full/);
    expect(screen.getByRole('button', { name: 'Open the filters' }).className).toMatch(/\bshrink-0\b/);
  });

  it('keeps the table footer on 1 row and shows Previous and Next as icon buttons', async () => {
    const user = await phoneWithScope();
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    const view = screen.getByTestId('table-view');
    const rows = within(view).getByRole('group', { name: 'Rows per page' }).parentElement!;
    expect(rows.className).toMatch(/\bflex-wrap\b/);
    expect(rows.className).not.toMatch(/max-md:w-full/);
    expect(within(view).getByText('Rows').className).toMatch(/max-md:sr-only/);
    const prev = within(view).getByRole('button', { name: 'Previous page' });
    const next = within(view).getByRole('button', { name: 'Next page' });
    expect(prev.querySelector('span')!.className).toMatch(/max-md:hidden/);
    expect(prev.querySelector('svg')!.getAttribute('class')).toMatch(/md:hidden/);
    expect(next.querySelector('svg')!.getAttribute('class')).toMatch(/md:hidden/);
  });
});
