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

describe('req-event-model: row-label-start', () => {
  it('starts each named row label at the left edge of the labels of pele', () => {
    const svg = render(DRAWN).svg;
    const rowLabels = (s: string) =>
      [...s.matchAll(/<text\b[^>]*class="pele-cluster-label"[^>]*\btext-anchor="(\w+)"[^>]*><tspan\b[^>]*\bx="([\d.]+)"[^>]*>([^<]*)<\/tspan>/g)].map((m) => ({ anchor: m[1], x: Number(m[2]), text: m[3] }));
    const rows = [...svg.matchAll(/<rect\b[^>]*\bx="([\d.]+)"[^>]*\bfill="var\(--_s\)"/g)].map((m) => Number(m[1]));
    expect(rows).toHaveLength(3);
    // Pele centres each label: its x is the left edge plus half the width, so a longer label has a larger x.
    const before = rowLabels(svg);
    expect(before.map((l) => l.anchor)).toEqual(['middle', 'middle', 'middle']);
    expect(before[1].x).toBeGreaterThan(before[0].x);
    const after = rowLabels(relabel(svg, {}, { ui: 'Presentation', command: 'Application', event: 'Domain' }));
    expect(after.map((l) => l.text)).toEqual(['Presentation', 'Application', 'Domain']);
    expect(after.map((l) => l.anchor)).toEqual(['start', 'start', 'start']);
    expect(after.map((l) => l.x)).toEqual(rows.map((x) => x + 12));
    // A row with no name keeps the label of pele and its place.
    const kept = rowLabels(relabel(svg, {}, { command: 'Application' }));
    expect(kept[0]).toEqual(before[0]);
    expect(kept[1]).toEqual({ anchor: 'start', x: rows[1] + 12, text: 'Application' });
  });
});

describe('req-event-model: box-titles', () => {
  it('replaces the text of a box by the title of its node and escapes the title for XML', () => {
    const svg = render(DRAWN).svg;
    const out = relabel(svg, { Cart_screen: 'C <s> & "m"', Place_order: 'Place order' }, {});
    expect(texts(out)).toEqual(expect.arrayContaining(['C &#60;s&#62; &#38; &#34;m&#34;', 'Place order', 'Order_placed']));
    expect(out).not.toContain('<screen>');
    expect(out).not.toContain('>Cart_screen<');
  });

  it('leaves each text that is not a box name or a row label as it is', () => {
    const label = (text: string) => `<text class="pele-label"><tspan x="1" y="2">${text}</tspan></text>`;
    const svg = `<svg>${label('Events')}${label('constructor')}${label('  Cart_screen')}${label('Cart_screen_2')}<title>Cart_screen</title></svg>`;
    expect(relabel(svg, { Cart_screen: 'Cart' }, { ui: 'Screens' })).toBe(svg);
    expect(relabel(`<svg>${label('__proto__')}</svg>`, {}, {})).toBe(`<svg>${label('__proto__')}</svg>`);
    expect(relabel(`<svg>${label('constructor')}</svg>`, { x: 'y' }, {})).toBe(`<svg>${label('constructor')}</svg>`);
  });
});

describe('req-event-model: labels-only', () => {
  it('replaces only the box labels and the row labels and keeps the example data', () => {
    const mermaid = 'eventmodeling\ntf 01 ui Cart_screen [[d_01]]\ntf 02 command Place_order\ndata d_01 `json` {\n  true\n}';
    const svg = render(mermaid).svg;
    // The data of the box is the text `true`, as the title of another node gives the name `true`.
    expect(texts(svg)).toContain('true');
    const out = relabel(svg, { true: 'true!', Cart_screen: 'Cart' }, {});
    expect(texts(out)).toEqual(expect.arrayContaining(['Cart', 'true']));
    expect(texts(out)).not.toContain('true!');
    const row = relabel(render(DRAWN).svg, {}, { event: 'Events' });
    expect(row).toBe(render(DRAWN).svg);
    // A text of the data that equals the label of a row stays too.
    const named = render('eventmodeling\ntf 01 ui Cart_screen [[d_01]]\ndata d_01 `json` {\n  Events\n}');
    expect(texts(relabel(named.svg, {}, { event: 'Facts' }))).toContain('Events');
  });
});

describe('req-event-model: fit', () => {
  it('cuts a title or a row label that is longer than the text of pele and keeps the full text as the tooltip', () => {
    const svg = render(DRAWN).svg;
    const long = 'A very long title that pele did not size the box for';
    const out = relabel(svg, { Cart_screen: long, Place_order: 'Short' }, { event: 'Facts of the whole day' });
    // The text of the box has the length of the name that pele sized, with an ellipsis at the end.
    expect(texts(out)).toContain('A very lon\u2026');
    expect(texts(out)).toContain('Short');
    expect(texts(out)).toContain('Facts\u2026');
    expect(out).toContain(`<title>${long}</title>`);
    expect(out).toContain('<title>Facts of the whole day</title>');
    expect(out.match(/<title>/g)).toHaveLength(2);
    // A text that is not longer than the name has no tooltip and no ellipsis.
    expect(relabel(svg, { Cart_screen: 'Cart screen' }, {})).not.toContain('<title>');
    // A title with characters outside the ASCII range is cut by characters, and the tooltip is escaped.
    const wide = relabel(svg, { Cart_screen: '\u65e5\u672c\u8a9e\u306e\u9577\u3044\u30bf\u30a4\u30c8\u30ebs <b>' }, {});
    expect(texts(wide)[2] ?? texts(wide).find((t) => t.endsWith('\u2026'))).toBeDefined();
    expect(Array.from(texts(wide).find((t) => t.endsWith('\u2026'))!)).toHaveLength(11);
    expect(wide).toContain('&#60;b&#62;</title>');
  });
});
