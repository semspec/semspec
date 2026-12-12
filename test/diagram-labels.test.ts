// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the replacement of the box names and the row labels in the SVG of an event model. The function reads and writes text.
import { describe, expect, it } from 'vitest';
import { eventmodeling, register, render } from './helpers/pele';
import { relabel } from '../packages/app/src/lib/diagram-labels';

register(eventmodeling);

const texts = (svg: string) => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
const DRAWN = 'eventmodeling\ntf 01 ui Cart_screen\ntf 02 command Place_order\ntf 03 event Order_placed';

describe('req-event-model: row-labels', () => {
  it('replaces the label of each row that the profile names and keeps the others', () => {
    const svg = render(DRAWN).svg;
    expect(texts(svg)).toEqual(expect.arrayContaining(['UI/Automation', 'Command/Read Model', 'Events']));
    expect(texts(relabel(svg, {}, { ui: 'Screens', event: 'Facts' }))).toEqual(expect.arrayContaining(['Screens', 'Command/Read Model', 'Facts']));
    expect(texts(relabel(svg, {}, { command: 'Actions' }))).toEqual(expect.arrayContaining(['UI/Automation', 'Actions', 'Events']));
    expect(relabel(svg, {}, {})).toBe(svg);
  });
});

describe('req-event-model: box-titles', () => {
  it('replaces the text of a box by the title of its node and escapes the title for XML', () => {
    const svg = render(DRAWN).svg;
    const out = relabel(svg, { Cart_screen: 'Cart <screen> & "more"', Place_order: 'Place order' }, {});
    expect(texts(out)).toEqual(expect.arrayContaining(['Cart &#60;screen&#62; &#38; &#34;more&#34;', 'Place order', 'Order_placed']));
    expect(out).not.toContain('<screen>');
    expect(out).not.toContain('>Cart_screen<');
  });

  it('leaves each text that is not a box name or a row label as it is', () => {
    const svg = '<svg><text><tspan x="1" y="2">Events</tspan><tspan>constructor</tspan><tspan>  Cart_screen</tspan><tspan>Cart_screen_2</tspan></text><title>Cart_screen</title></svg>';
    const out = relabel(svg, { Cart_screen: 'Cart' }, { ui: 'Screens' });
    expect(out).toBe('<svg><text><tspan x="1" y="2">Events</tspan><tspan>constructor</tspan><tspan>  Cart_screen</tspan><tspan>Cart_screen_2</tspan></text><title>Cart_screen</title></svg>');
    expect(relabel('<svg><tspan>__proto__</tspan></svg>', {}, {})).toBe('<svg><tspan>__proto__</tspan></svg>');
    expect(relabel('<svg><tspan>constructor</tspan></svg>', { x: 'y' }, {})).toBe('<svg><tspan>constructor</tspan></svg>');
  });
});
