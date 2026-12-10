// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The link to a view: the hash of the page address holds the graph, the scope, the node, the base and the colour mode.
// Format: #graph=<id>&scope=<id>&node=<id>&base=<revision>&colour=changes, each value URL-encoded.
// The part base is there when the page can pick a base. The part colour is there in the Changes mode only.

export interface LinkValues {
  graph?: string;
  scope?: string;
  node?: string;
  base?: string;
  colour?: 'changes';
}

const PARTS = ['graph', 'scope', 'node', 'base', 'colour'] as const;

export function formatLink(values: LinkValues): string {
  const parts = PARTS.filter((k) => values[k]).map((k) => `${k}=${encodeURIComponent(values[k]!)}`);
  return parts.length ? `#${parts.join('&')}` : '';
}

// Reads a hash. A part that is broken is skipped.
export function parseLink(hash: string): LinkValues {
  const out: LinkValues = {};
  for (const part of hash.replace(/^#/, '').split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq) as (typeof PARTS)[number];
    if (!PARTS.includes(name)) continue;
    try {
      const value = decodeURIComponent(part.slice(eq + 1));
      if (!value) continue;
      if (name === 'colour') {
        if (value === 'changes') out.colour = value;
      } else out[name] = value;
    } catch {
      // A broken escape. Skip the part.
    }
  }
  return out;
}
