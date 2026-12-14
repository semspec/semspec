// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of a state machine that an owner node holds in its own fields: the section of the details panel and the switch of the
// Graph view draw it, a click on a state box opens nothing, and a click on a label opens the node that the label names.
// The tests run with 2 profiles that use different names. Pele draws the SVG.
import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildIndex, nodeDiagrams } from '@semspec/core';
import { fixtureModel, pickInTree, renderApp, settle } from './harness';

const CASES = [
  { fixture: 'diagrams/parcels', owner: 'shp-parcel', flow: 'Parcel machine', plain: 'Parcel machine (state notation)', labelNode: 'hap-delivered', labelTitle: 'Parcel delivered', state: 'Packed', labels: 4 },
  { fixture: 'diagrams/documents', owner: 'pap-main', flow: 'Paper machine', plain: 'Paper machine (state notation)', labelNode: 'occ-sent', labelTitle: 'Sent', state: 'Draft', labels: 5 },
] as const;

// jsdom has no canvas. Pele then measures text with its own estimate. This stub keeps the log quiet.
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const panel = () => screen.getByTestId('details-panel');
const sections = () => within(panel()).queryAllByTestId('diagram-section');
const dataNode = (root: HTMLElement, id: string) => root.querySelector(`[data-node="${id}"]`) as SVGElement | null;
const detailsTitle = () => panel().querySelector('h2')!.textContent;

describe.each(CASES)('req-inline-state-machine: page with $fixture', (c) => {
  it('draws the machine of the selected owner in the notation flowchart and in the notation state, in 2 sections of the details panel', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    expect(sections()).toHaveLength(2);
    for (const [section, title] of [[sections()[0], c.flow], [sections()[1], c.plain]] as const) {
      expect(within(section).getByRole('heading', { name: title })).toBeTruthy();
      expect(section.querySelector('svg.pele')).toBeTruthy();
      expect(within(section).queryByTestId('diagram-empty')).toBeNull();
      expect(within(section).queryByTestId('diagram-error')).toBeNull();
      expect(section.textContent).toContain(c.state);
    }
    expect(sections()[0].querySelectorAll('.pele-node').length).toBeGreaterThanOrEqual(3);
  });

  it('marks only the labels that name a node, because a state is no node', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const text = nodeDiagrams(buildIndex(fixtureModel(c.fixture)), c.owner)[0];
    expect(Object.keys(text.boxes)).toEqual([]);
    for (const section of sections()) {
      const marked = [...section.querySelectorAll('[data-node]')].map((el) => el.getAttribute('data-node')).sort();
      expect(marked).toEqual(Object.values(text.labels).sort());
      expect(marked).toHaveLength(c.labels);
    }
  });

  it('opens nothing with a click on a state box', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const before = detailsTitle();
    const box = [...sections()[0].querySelectorAll('.pele-node')].find((el) => el.textContent?.includes(c.state))!;
    expect(box.hasAttribute('data-node')).toBe(false);
    await userEvent.setup().click(box);
    await settle();
    expect(detailsTitle()).toBe(before);
    expect(sections()).toHaveLength(2);
  });

  it('opens the node that a label of the machine names with a click on the label', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const label = dataNode(sections()[0], c.labelNode)!;
    expect(label.classList.contains('pele-edge-label')).toBe(true);
    await userEvent.setup().click(label);
    await settle();
    expect(detailsTitle()).toBe(c.labelTitle);
    expect(panel().textContent).toContain(c.labelNode);
  });

  it('draws the machine in the Graph view with the switch, and opens the node of a label from there', async () => {
    renderApp(c.fixture);
    await pickInTree(c.owner);
    const user = userEvent.setup();
    await user.click(within(screen.getByTestId('diagram-switch')).getByRole('button', { name: c.flow }));
    await settle();
    const canvas = screen.getByTestId('diagram-canvas');
    expect(canvas.querySelector('svg.pele')).toBeTruthy();
    await user.click(dataNode(canvas, c.labelNode)!);
    await settle();
    expect(detailsTitle()).toBe(c.labelTitle);
  });
});
