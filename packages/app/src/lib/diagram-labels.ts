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

// The text of 1 line of a label. A label with more than 1 line is not a box label or a row label of an event model.
const LABEL = /(<text\b[^>]*\bclass="(?:pele-label|pele-cluster-label)"[^>]*>)<tspan\b([^>]*)>([^<]*)<\/tspan>(<\/text>)/g;

// Pele draws each row as a rect with the fill var(--_s). It centres the label of a row in a band of the label width plus 24 at the
// left of the rect, so each label of pele starts 12 to the right of the rect.
const ROW_RECT = /<rect\b[^>]*\bx="([\d.]+)"[^>]*\by="([\d.]+)"[^>]*\bheight="([\d.]+)"[^>]*\bfill="var\(--_s\)"/g;
const ROW_PAD = 12;

// The left edge of the label at the height y: the x of the row rect that holds y, plus the pad. Undefined when no rect holds y.
function rowStart(rects: { x: number; y: number; h: number }[], y: number): number | undefined {
  const rect = rects.find((r) => y >= r.y && y <= r.y + r.h);
  return rect ? rect.x + ROW_PAD : undefined;
}

// Pele sizes each box and each row for the text it got. The shown text must fit that space. A longer text is cut to the length of
// the text of pele, with an ellipsis, and the full text is the tooltip of the label.
function fitted(shown: string, space: string): { text: string; full?: string } {
  const letters = Array.from(shown);
  const room = Array.from(space).length;
  if (letters.length <= room) return { text: shown };
  return { text: `${letters.slice(0, Math.max(1, room - 1)).join('')}\u2026`, full: shown };
}

// Replaces the text of each box label and each row label of the SVG. Pele marks them with the classes `pele-label` and
// `pele-cluster-label`. The example data of a box is no label, so it stays. A text that is a key of `titles` becomes the title.
// A text that is the label of a row that `rows` names becomes that name. Any other text stays. The new text is escaped.
export function relabel(svg: string, titles: Record<string, string>, rows: RowLabels): string {
  const rowOf = new Map<string, string>();
  for (const key of Object.keys(ROW_TEXT) as (keyof RowLabels)[]) {
    const name = rows[key];
    if (typeof name === 'string' && name !== '') rowOf.set(ROW_TEXT[key], name);
  }
  if (rowOf.size === 0 && Object.keys(titles).length === 0) return svg;
  const rects = [...svg.matchAll(ROW_RECT)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), h: Number(m[3]) }));
  return svg.replace(LABEL, (all, text: string, attrs: string, content: string, end: string) => {
    const isTitle = own(titles, content);
    const shown = isTitle ? titles[content] : rowOf.get(content);
    // A name that equals the text of pele changes nothing.
    if (shown === undefined || shown === content) return all;
    const { text: cut, full } = fitted(shown, content);
    let open = text;
    let at = attrs;
    // A row label of pele is centred on its own text. The new name starts at the left edge of the labels of pele instead.
    if (!isTitle && text.includes('class="pele-cluster-label"')) {
      const y = Number(/\by="([\d.]+)"/.exec(attrs)?.[1]);
      const left = Number.isFinite(y) ? rowStart(rects, y) : undefined;
      if (left !== undefined) {
        open = text.replace('text-anchor="middle"', 'text-anchor="start"');
        at = attrs.replace(/\bx="[\d.]+"/, `x="${left}"`);
      }
    }
    return `${open}<tspan${at}>${escapeXml(cut)}</tspan>${full === undefined ? '' : `<title>${escapeXml(full)}</title>`}${end}`;
  });
}
