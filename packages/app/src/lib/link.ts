// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The link to a view: the hash of the page address holds the graph, the scope, the node, the base, the colour mode, the status review
// and the kind and lifecycle filters.
// Format: #graph=<id>&scope=<id>&node=<id>&base=<revision>&colour=changes&review=status&kind=<kind>&kind=<kind>&lifecycle=<state>, each value URL-encoded.
// The part base is there when the page can pick a base. The part colour is there in the Changes mode only.
// The part review is there while the status review is on. The parts kind and lifecycle repeat for each value of the filter.
// A link with the part review and no part kind or lifecycle means no filter of that kind. The parts kind and lifecycle are written only while the status review is on.

export interface LinkValues {
  graph?: string;
  scope?: string;
  node?: string;
  // The depth of the scope. The link has it only when a depth is set.
  depth?: number;
  base?: string;
  colour?: 'changes';
  review?: 'status';
  kinds?: string[];
  lifecycles?: string[];
}

const PARTS = ['graph', 'scope', 'node', 'depth', 'base', 'colour', 'review', 'kind', 'lifecycle'] as const;
type Part = (typeof PARTS)[number];

const LISTS = { kind: 'kinds', lifecycle: 'lifecycles' } as const;

export function formatLink(values: LinkValues): string {
  const parts: string[] = [];
  for (const k of PARTS) {
    if (k === 'kind' || k === 'lifecycle') {
      for (const v of values[LISTS[k]] ?? []) if (v) parts.push(`${k}=${encodeURIComponent(v)}`);
    } else if (k === 'depth') {
      if (values.depth !== undefined) parts.push(`depth=${values.depth}`);
    } else if (values[k]) parts.push(`${k}=${encodeURIComponent(values[k]!)}`);
  }
  return parts.length ? `#${parts.join('&')}` : '';
}

// Reads a hash. A part that is broken is skipped.
export function parseLink(hash: string): LinkValues {
  const out: LinkValues = {};
  for (const part of hash.replace(/^#/, '').split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq) as Part;
    if (!PARTS.includes(name)) continue;
    try {
      const value = decodeURIComponent(part.slice(eq + 1));
      if (!value) continue;
      if (name === 'colour') {
        if (value === 'changes') out.colour = value;
      } else if (name === 'depth') {
        if (/^\d+$/.test(value)) out.depth = Number(value);
      } else if (name === 'review') {
        if (value === 'status') out.review = value;
      } else if (name === 'kind' || name === 'lifecycle') {
        const key = LISTS[name];
        if (!(out[key] ?? []).includes(value)) out[key] = [...(out[key] ?? []), value];
      } else out[name] = value;
    } catch {
      // A broken escape. Skip the part.
    }
  }
  return out;
}
