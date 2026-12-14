// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the empty state and the error of a diagram in the canvas of the Graph view. Both stay in the fixed part of the canvas.
// The test replaces the render function of pele for the error, because the core writes text that pele can draw.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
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
const withoutPhases = (_profile: unknown, graph: any) => {
  graph.items = graph.items.filter((n: any) => n.type !== 'phase');
};

const canvas = () => screen.getByTestId('diagram-canvas');
const viewport = () => screen.getByTestId('diagram-viewport');
const transformNode = () => screen.getByTestId('diagram-transform');

async function open(edit: (p: unknown, g: any) => void) {
  renderApp('diagrams/orders', { edit });
  await pickInTree('proc-order');
  await userEvent.setup().click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Order states' }));
  await settle();
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) as DOMRect);
});

describe('req-mermaid-views: fallback states of the diagram canvas', () => {
  it('shows the error of pele outside the moved part of the canvas and fits nothing', async () => {
    await open(withAlien);
    const error = within(canvas()).getByTestId('diagram-error');
    expect(viewport().contains(error)).toBe(true);
    expect(transformNode().contains(error)).toBe(false);
    const before = transformNode().style.transform;
    await userEvent.setup().click(within(canvas()).getByRole('button', { name: 'Fit the diagram' }));
    // The icon of the error is an SVG. The fit ignores it.
    expect(transformNode().style.transform).toBe(before);
    expect(before).toBe('translate(0px, 0px) scale(1)');
  });

  it('shows the empty state outside the moved part of the canvas, and a pan does not move it away', async () => {
    await open(withoutPhases);
    const empty = within(canvas()).getByTestId('diagram-empty');
    expect(transformNode().contains(empty)).toBe(false);
    fireEvent.pointerDown(viewport(), { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 300, clientY: 250 });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 300, clientY: 250 });
    expect(within(canvas()).getByTestId('diagram-empty')).toBe(empty);
    expect(transformNode().contains(empty)).toBe(false);
    // The fit of a diagram with no SVG brings the view back to the start.
    await userEvent.setup().click(within(canvas()).getByRole('button', { name: 'Fit the diagram' }));
    expect(transformNode().style.transform).toBe('translate(0px, 0px) scale(1)');
  });
});
