// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the pan and zoom of the diagram in the Graph view. jsdom has no layout: the setup gives each element
// the size 800 x 600, and these tests give the viewport a position at the origin. The tests run with 2 profiles.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fit } from '../../packages/app/src/lib/pan-zoom';
import { pickInTree, renderApp, settle } from './harness';

const CASES = [
  { fixture: 'diagrams/orders', owner: 'proc-order', label: 'Order states', box: 'ph-new', boxTitle: 'New' },
  { fixture: 'diagrams/reviews', owner: 'wf-review', label: 'Review stages', box: 'st-review', boxTitle: 'In review' },
] as const;

// jsdom has no canvas. Pele then measures text with its own estimate. This stub keeps the log quiet.
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const panel = () => screen.getByTestId('details-panel');
const detailsTitle = () => panel().querySelector('h2')!.textContent;
const canvas = () => screen.getByTestId('diagram-canvas');
const viewport = () => screen.getByTestId('diagram-viewport');
const transform = () => {
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(screen.getByTestId('diagram-transform').style.transform);
  if (!m) throw new Error('no transform');
  return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]) };
};
const dataNode = (root: HTMLElement, id: string) => root.querySelector(`[data-node="${id}"]`) as SVGElement;
const naturalSize = () => {
  const svg = canvas().querySelector('svg')!;
  return { width: Number(svg.getAttribute('width')), height: Number(svg.getAttribute('height')) };
};

async function openDiagram(c: (typeof CASES)[number]) {
  renderApp(c.fixture);
  await pickInTree(c.owner);
  await userEvent.setup().click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }));
  await settle();
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) as DOMRect);
});

describe.each(CASES)('req-mermaid-views: pan and zoom of the diagram with $fixture', (c) => {
  it('opens the diagram fitted to the canvas with the natural size of the SVG', async () => {
    await openDiagram(c);
    const expected = fit(naturalSize(), { width: 800, height: 600 });
    expect(transform()).toEqual(expected);
    expect(canvas().querySelector('.semspec-diagram')!.className).toContain('semspec-diagram-free');
    expect(canvas().querySelector('.semspec-diagram')!.className).not.toContain('max-w-full');
  });

  it('shows the buttons Zoom in, Zoom out and Fit the diagram in the canvas', async () => {
    await openDiagram(c);
    for (const name of ['Zoom in', 'Zoom out', 'Fit the diagram']) expect(within(canvas()).getByRole('button', { name })).toBeTruthy();
  });

  it('zooms about the centre with the zoom buttons, and fits again with the fit button', async () => {
    await openDiagram(c);
    const start = transform();
    const user = userEvent.setup();
    await user.click(within(canvas()).getByRole('button', { name: 'Zoom in' }));
    const zoomedIn = transform();
    expect(zoomedIn.scale).toBeCloseTo(start.scale * 1.25, 10);
    // The point at the centre of the viewport stays still.
    expect((400 - zoomedIn.x) / zoomedIn.scale).toBeCloseTo((400 - start.x) / start.scale, 8);
    await user.click(within(canvas()).getByRole('button', { name: 'Zoom out' }));
    await user.click(within(canvas()).getByRole('button', { name: 'Zoom out' }));
    expect(transform().scale).toBeCloseTo(start.scale / 1.25, 10);
    await user.click(within(canvas()).getByRole('button', { name: 'Fit the diagram' }));
    expect(transform()).toEqual(start);
  });

  it('zooms with the wheel about the cursor and keeps the point under the cursor', async () => {
    await openDiagram(c);
    const start = transform();
    const at = { clientX: 300, clientY: 200 };
    const under = { x: (at.clientX - start.x) / start.scale, y: (at.clientY - start.y) / start.scale };
    const notPrevented = fireEvent.wheel(viewport(), { ...at, deltaY: -100 });
    expect(notPrevented).toBe(false);
    const next = transform();
    expect(next.scale).toBeGreaterThan(start.scale);
    expect(next.x + under.x * next.scale).toBeCloseTo(at.clientX, 8);
    expect(next.y + under.y * next.scale).toBeCloseTo(at.clientY, 8);
    fireEvent.wheel(viewport(), { ...at, deltaY: 100 });
    expect(transform().scale).toBeCloseTo(start.scale, 8);
  });

  it('zooms by a finer factor for a pinch of a trackpad, which is a wheel event with the key Control', async () => {
    await openDiagram(c);
    const start = transform();
    fireEvent.wheel(viewport(), { clientX: 400, clientY: 300, deltaY: -10 });
    const plain = transform().scale / start.scale;
    fireEvent.wheel(viewport(), { clientX: 400, clientY: 300, deltaY: 10 });
    expect(transform().scale).toBeCloseTo(start.scale, 8);
    fireEvent.wheel(viewport(), { clientX: 400, clientY: 300, deltaY: -10, ctrlKey: true });
    expect(transform().scale / start.scale).toBeGreaterThan(plain);
  });

  it('pans with a drag and opens no node with the click that ends the drag', async () => {
    await openDiagram(c);
    const start = transform();
    const box = dataNode(canvas(), c.box);
    fireEvent.pointerDown(box, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 140, clientY: 130 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 160, clientY: 150 });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 160, clientY: 150 });
    fireEvent.click(box, { clientX: 160, clientY: 150 });
    await settle();
    const next = transform();
    expect(next.scale).toBe(start.scale);
    expect(next.x).toBeCloseTo(start.x + 60, 8);
    expect(next.y).toBeCloseTo(start.y + 50, 8);
    expect(detailsTitle()).not.toBe(c.boxTitle);
  });

  it('opens the node of a box with a click that moves 4 pixels or less', async () => {
    await openDiagram(c);
    const start = transform();
    const box = dataNode(canvas(), c.box);
    fireEvent.pointerDown(box, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 102, clientY: 103 });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 102, clientY: 103 });
    fireEvent.click(box);
    await settle();
    expect(transform()).toEqual(start);
    expect(detailsTitle()).toBe(c.boxTitle);
  });

  it('opens the node of a box with a click after an earlier drag', async () => {
    await openDiagram(c);
    const box = dataNode(canvas(), c.box);
    fireEvent.pointerDown(box, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 200, clientY: 100 });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 200, clientY: 100 });
    // The browser sends no click for this drag. The next press starts a new gesture.
    await userEvent.setup().click(box);
    await settle();
    expect(detailsTitle()).toBe(c.boxTitle);
  });

  it('zooms in with + and =, zooms out with -, and fits with 0, when the viewport has the focus', async () => {
    await openDiagram(c);
    const start = transform();
    const user = userEvent.setup();
    act(() => viewport().focus());
    await user.keyboard('+');
    expect(transform().scale).toBeCloseTo(start.scale * 1.25, 10);
    await user.keyboard('=');
    expect(transform().scale).toBeCloseTo(start.scale * 1.25 * 1.25, 10);
    await user.keyboard('-');
    await user.keyboard('-');
    expect(transform().scale).toBeCloseTo(start.scale, 10);
    await user.keyboard('0');
    expect(transform()).toEqual(start);
  });

  it('zooms about the midpoint with a pinch of 2 fingers', async () => {
    await openDiagram(c);
    const start = transform();
    const box = dataNode(canvas(), c.box);
    fireEvent.pointerDown(box, { pointerId: 1, button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerDown(box, { pointerId: 2, button: 0, clientX: 400, clientY: 300 });
    const under = { x: (350 - start.x) / start.scale, y: (300 - start.y) / start.scale };
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 500, clientY: 300 });
    // The fingers are 200 apart now, 2 times as far. The midpoint is at 400.
    const next = transform();
    expect(next.scale).toBeCloseTo(start.scale * 2, 8);
    expect(next.x + under.x * next.scale).toBeCloseTo(400, 8);
    expect(next.y + under.y * next.scale).toBeCloseTo(300, 8);
    // A finger that lifts does not make the view jump. The finger that stays pans from where it is.
    fireEvent.pointerUp(viewport(), { pointerId: 2, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 310, clientY: 300 });
    expect(transform().scale).toBeCloseTo(next.scale, 8);
    expect(transform().x).toBeCloseTo(next.x + 10, 8);
  });

  it('opens no node with the click after a pinch of 2 fingers', async () => {
    await openDiagram(c);
    const box = dataNode(canvas(), c.box);
    fireEvent.pointerDown(box, { pointerId: 1, button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerDown(box, { pointerId: 2, button: 0, clientX: 400, clientY: 300 });
    fireEvent.pointerUp(viewport(), { pointerId: 2, clientX: 400, clientY: 300 });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.click(box);
    await settle();
    expect(detailsTitle()).not.toBe(c.boxTitle);
  });

  it('zooms about the midpoint of a pinch in canvas coordinates when the canvas is not at the page origin', async () => {
    await openDiagram(c);
    const start = transform();
    // The tree is 200 px wide and the header is 50 px high, so the canvas starts at (200, 50) on the page.
    vi.spyOn(viewport(), 'getBoundingClientRect').mockReturnValue({ x: 200, y: 50, left: 200, top: 50, right: 1000, bottom: 650, width: 800, height: 600, toJSON: () => ({}) } as DOMRect);
    const box = dataNode(canvas(), c.box);
    fireEvent.pointerDown(box, { pointerId: 1, button: 0, clientX: 500, clientY: 350 });
    fireEvent.pointerDown(box, { pointerId: 2, button: 0, clientX: 600, clientY: 350 });
    // In the canvas the fingers are at (300, 300) and (400, 300). The midpoint is (350, 300).
    const under = { x: (350 - start.x) / start.scale, y: (300 - start.y) / start.scale };
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 700, clientY: 350 });
    // The new midpoint in the canvas is (400, 300).
    const next = transform();
    expect(next.scale).toBeCloseTo(start.scale * 2, 8);
    expect(next.x + under.x * next.scale).toBeCloseTo(400, 8);
    expect(next.y + under.y * next.scale).toBeCloseTo(300, 8);
  });

  it('ends a pending mouse drag when the mouse returns with no button down', async () => {
    await openDiagram(c);
    const start = transform();
    fireEvent.pointerDown(viewport(), { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 102, clientY: 101 });
    // The reader released the button outside the canvas. The canvas got no pointerup.
    fireEvent.pointerMove(viewport(), { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 400, clientY: 400 });
    expect(transform()).toEqual(start);
  });

  it('ends a drag when the browser cancels the pointer or takes the capture away', async () => {
    await openDiagram(c);
    const start = transform();
    fireEvent.pointerDown(viewport(), { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 150, clientY: 100 });
    fireEvent.pointerCancel(viewport(), { pointerId: 1 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 300, clientY: 100 });
    expect(transform().x).toBeCloseTo(start.x + 50, 8);
    fireEvent.pointerDown(viewport(), { pointerId: 2, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 150, clientY: 100 });
    fireEvent.lostPointerCapture(viewport(), { pointerId: 2 });
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 300, clientY: 100 });
    expect(transform().x).toBeCloseTo(start.x + 100, 8);
  });

  it('keeps a drag going when the canvas takes the capture from a part of the diagram', async () => {
    await openDiagram(c);
    const start = transform();
    const box = dataNode(canvas(), c.box);
    fireEvent.pointerDown(box, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 140, clientY: 100 });
    // The canvas takes the capture. The part that had it loses it, and the event bubbles to the canvas.
    fireEvent.lostPointerCapture(box, { pointerId: 1 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 160, clientY: 100 });
    expect(transform().x).toBeCloseTo(start.x + 60, 8);
    // The same for a pinch: the second finger makes the canvas take the capture of both fingers.
    fireEvent.pointerUp(viewport(), { pointerId: 1 });
    fireEvent.pointerDown(box, { pointerId: 3, button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerDown(box, { pointerId: 4, button: 0, clientX: 400, clientY: 300 });
    fireEvent.lostPointerCapture(box, { pointerId: 3 });
    fireEvent.lostPointerCapture(box, { pointerId: 4 });
    const before = transform();
    fireEvent.pointerMove(viewport(), { pointerId: 4, clientX: 500, clientY: 300 });
    expect(transform().scale).toBeCloseTo(before.scale * 2, 8);
  });

  it('fits a very wide diagram below the minimum scale and zooms from that scale with no jump', async () => {
    await openDiagram(c);
    const svg = canvas().querySelector('.semspec-diagram > svg')!;
    svg.setAttribute('width', '10000');
    svg.setAttribute('height', '100');
    const user = userEvent.setup();
    await user.click(within(canvas()).getByRole('button', { name: 'Fit the diagram' }));
    const fitted = transform();
    expect(fitted.scale).toBeCloseTo(768 / 10000, 8);
    expect(fitted.scale).toBeLessThan(0.1);
    expect(fitted.x).toBeCloseTo(16, 8);
    // The zoom out stays at the fitted scale. The zoom in grows from it.
    await user.click(within(canvas()).getByRole('button', { name: 'Zoom out' }));
    expect(transform().scale).toBeCloseTo(fitted.scale, 10);
    fireEvent.wheel(viewport(), { clientX: 400, clientY: 300, deltaY: 500 });
    expect(transform().scale).toBeCloseTo(fitted.scale, 10);
    await user.click(within(canvas()).getByRole('button', { name: 'Zoom in' }));
    expect(transform().scale).toBeCloseTo(fitted.scale * 1.25, 10);
  });

  it('opens the node of a box with Enter on the box, as before', async () => {
    await openDiagram(c);
    const box = dataNode(canvas(), c.box);
    act(() => box.focus());
    await userEvent.setup().keyboard('{Enter}');
    await settle();
    expect(detailsTitle()).toBe(c.boxTitle);
  });

  it('keeps the selected state of the box in the canvas', async () => {
    await openDiagram(c);
    await userEvent.setup().click(dataNode(canvas(), c.box));
    await settle();
    expect(dataNode(canvas(), c.box).classList.contains('semspec-diagram-selected')).toBe(true);
  });

  it('fits again when the reader switches to another diagram', async () => {
    renderApp(c.fixture, {
      edit: (profile) => {
        profile.diagrams.push({ ...profile.diagrams[0], id: 'second', label: 'Second view' });
      },
    });
    await pickInTree(c.owner);
    const user = userEvent.setup();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.label }));
    await settle();
    const start = transform();
    await user.click(within(canvas()).getByRole('button', { name: 'Zoom in' }));
    expect(transform()).not.toEqual(start);
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Second view' }));
    await settle();
    expect(canvas().getAttribute('data-testid')).toBe('diagram-canvas');
    expect(transform()).toEqual(start);
  });

  it('shows no zoom button in the details panel and keeps the fit to the width there', async () => {
    await openDiagram(c);
    expect(within(panel()).queryByRole('button', { name: 'Zoom in' })).toBeNull();
    expect(within(panel()).queryByRole('button', { name: 'Fit the diagram' })).toBeNull();
    expect(panel().querySelector('.semspec-diagram')!.className).toContain('max-w-full');
    expect(panel().querySelector('.semspec-diagram')!.className).not.toContain('semspec-diagram-free');
  });
});

describe('req-mermaid-views: problems of a diagram in the canvas', () => {
  it('keeps the problems of the diagram outside the moved and scaled part of the canvas', async () => {
    renderApp('diagrams/orders');
    await pickInTree('flow-broken');
    await userEvent.setup().click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Checkout event model' }));
    await settle();
    const problems = within(canvas()).getByTestId('diagram-problems');
    expect(problems.textContent).toContain('act-missing');
    expect(screen.getByTestId('diagram-transform').contains(problems)).toBe(false);
    const before = problems.parentElement;
    fireEvent.pointerDown(viewport(), { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 200, clientY: 100 });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 200, clientY: 100 });
    fireEvent.wheel(viewport(), { clientX: 400, clientY: 300, deltaY: -100 });
    expect(within(canvas()).getByTestId('diagram-problems')).toBe(problems);
    expect(problems.parentElement).toBe(before);
  });

  it('bounds the height of the problems and lets a wheel on them leave the diagram alone', async () => {
    renderApp('diagrams/orders');
    await pickInTree('flow-broken');
    await userEvent.setup().click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: 'Checkout event model' }));
    await settle();
    const problems = within(canvas()).getByTestId('diagram-problems');
    const box = problems.closest('[data-slot="scroll-area"]') as HTMLElement;
    expect(box).toBeTruthy();
    expect(box.className).toContain('max-h-40');
    expect(box.querySelector('[data-slot="scroll-area-viewport"]')).toBeTruthy();
    const before = transform();
    fireEvent.wheel(problems, { clientX: 100, clientY: 20, deltaY: -300 });
    fireEvent.wheel(box, { clientX: 100, clientY: 20, deltaY: 300 });
    expect(transform()).toEqual(before);
  });
});
