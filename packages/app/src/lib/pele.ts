// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Draws Mermaid text with pele. The page loads the core of pele and the 3 diagram types that the profile key `diagrams` can use.
// The result is an SVG text or the error of pele. A diagram that pele cannot draw never throws into the page.
import { register, render } from 'pele/core';
import eventmodeling from 'pele/diagrams/eventmodeling';
import flowchart from 'pele/diagrams/flowchart';
import state from 'pele/diagrams/state';

register(state, eventmodeling, flowchart);

export type Drawn = { svg: string } | { error: string };

// `prefix` makes the ids inside the SVG unique, so 2 diagrams on 1 page do not share an id. A link and an image of the text are off.
export function draw(mermaid: string, prefix: string): Drawn {
  try {
    return { svg: render(mermaid, { idPrefix: prefix, links: false, images: false }).svg };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
