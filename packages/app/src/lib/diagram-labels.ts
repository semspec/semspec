// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Puts the titles of the nodes and the names of the rows into the SVG of an event model. Pele draws a box with a name of the text,
// and a row with a fixed label. The function replaces the text of each such label. It reads and writes text, so it needs no DOM.
import type { RowLabels } from '@semspec/core';

// The label that pele draws for each row of an event model.
const ROW_TEXT: Record<keyof RowLabels, string> = { ui: 'UI/Automation', command: 'Command/Read Model', event: 'Events' };

const own = (map: object, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key);

// The text of a title for an XML text node.
export const escapeXml = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.codePointAt(0)};`);

// Replaces the text of each `<tspan>` of the SVG. A text that is a key of `titles` becomes the title. A text that is the label of a row
// that `rows` names becomes that name. Any other text stays. The new text is escaped.
export function relabel(svg: string, titles: Record<string, string>, rows: RowLabels): string {
  const rowOf = new Map<string, string>();
  for (const key of Object.keys(ROW_TEXT) as (keyof RowLabels)[]) {
    const name = rows[key];
    if (typeof name === 'string' && name !== '') rowOf.set(ROW_TEXT[key], name);
  }
  if (rowOf.size === 0 && Object.keys(titles).length === 0) return svg;
  return svg.replace(/(<tspan\b[^>]*>)([^<]*)(<\/tspan>)/g, (all, open: string, text: string, close: string) => {
    if (own(titles, text)) return `${open}${escapeXml(titles[text])}${close}`;
    const row = rowOf.get(text);
    return row !== undefined ? `${open}${escapeXml(row)}${close}` : all;
  });
}
