// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM test of a diagram that pele cannot draw. The page shows the error of pele in the panel and stays usable.
// The test replaces the render function of pele, because the core writes text that pele can draw.
import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pickInTree, renderApp, settle } from './harness';

vi.mock('pele/core', async (original) => {
  const real = await original<typeof import('pele/core')>();
  return {
    ...real,
    render: (text: string, options?: Parameters<typeof real.render>[1]) => {
      if (text.includes('Alien')) throw new real.PeleError('Parse error on line 2: the text is not a diagram.', 'syntax', { line: 2 });
      return real.render(text, options);
    },
  };
});

HTMLCanvasElement.prototype.getContext = (() => null) as never;

const withAlien = (_profile: unknown, graph: any) => {
  graph.items.find((n: any) => n.key === 'ph-boxed').label = 'Alien';
};

describe('req-mermaid-views: page', () => {
  it('shows the error of pele in the panel when it cannot draw a diagram, and keeps the page', async () => {
    renderApp('diagrams/orders', { edit: withAlien });
    await pickInTree('proc-order');
    const panel = screen.getByTestId('details-panel');
    const section = within(panel).getByTestId('diagram-section');
    expect(within(section).getByTestId('diagram-error').textContent).toContain('Parse error on line 2: the text is not a diagram.');
    expect(within(section).getByRole('alert').textContent).toContain('The diagram cannot be drawn');
    expect(section.querySelector('svg.pele')).toBeNull();
    // The rest of the panel works. A click on the tree opens another node, and the other diagram still draws.
    expect(within(panel).getByText('Properties')).toBeTruthy();
    await pickInTree('flow-checkout');
    expect(screen.getByTestId('details-panel').querySelector('svg.pele')).toBeTruthy();
    expect(screen.queryByTestId('diagram-error')).toBeNull();
  });

  it('shows the error of pele in the Graph view when it cannot draw the diagram, and the switch still returns to the graph', async () => {
    renderApp('diagrams/orders', { edit: withAlien });
    await pickInTree('proc-order');
    const user = userEvent.setup();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Order states' }));
    await settle();
    expect(within(screen.getByTestId('diagram-canvas')).getByTestId('diagram-error').textContent).toContain('the text is not a diagram');
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Graph' }));
    await settle();
    expect(screen.queryByTestId('diagram-canvas')).toBeNull();
    expect(document.querySelector('.react-flow')).toBeTruthy();
  });
});
