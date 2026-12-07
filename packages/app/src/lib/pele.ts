// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Draws Mermaid text with pele. The page loads the core of pele and the 3 diagram types that the profile key `diagrams` can use.
// The result is an SVG text or the error of pele. A diagram that pele cannot draw never throws into the page.
import { register, render } from 'pele/core';
import eventmodeling from 'pele/diagrams/eventmodeling';
import flowchart from 'pele/diagrams/flowchart';
import state from 'pele/diagrams/state';
import type { RowLabels } from '@semspec/core';
import { relabel } from './diagram-labels';

register(state, eventmodeling, flowchart);

export type Drawn = { svg: string } | { error: string };

// `prefix` makes the ids inside the SVG unique, so 2 diagrams on 1 page do not share an id. A link and an image of the text are off.
// `names` holds the title of each box name and the names of the rows. Pele sizes each box for the box name, so the drawing
// replaces the name by the title after pele has drawn it.
export function draw(mermaid: string, prefix: string, names?: { titles: Record<string, string>; rowLabels: RowLabels }): Drawn {
  try {
    const svg = render(mermaid, { idPrefix: prefix, links: false, images: false }).svg;
    return { svg: names ? relabel(svg, names.titles, names.rowLabels) : svg };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
