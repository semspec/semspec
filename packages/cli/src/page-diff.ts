// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The diff part of the page: the change of each graph against a base revision. `build --base` embeds it.
// `serve` computes it on each request, so a page request and the endpoint always read the files again.
import { graphDiff, type Graph, type PageDiff, type Profile } from '@semspec/core';
import { readGraphAtRevision } from './git-base';

export interface DiffSource {
  id: string;
  label?: string;
  graph: Graph;
  profile: Profile;
  graphPath: string;
  exclude: string[];
}

// A view that has its own model. The diff of the view uses the profile of the view, so its removed nodes get the parents of the view.
export interface DiffView {
  id: string;
  // The id of the graph of the view.
  graph: string;
  profile: Profile;
}

// What the page can do with the base. `choose` is true in serve, where the page can pick another base.
export interface DiffOptions {
  base?: string | null;
  choose?: boolean;
  // With `lenient`, a base that cannot be read becomes the error of the diff part and the page still loads.
  lenient?: boolean;
}

// The diff part for a page. With no base, the part has no graph. It throws for a base that cannot be read, unless the options are lenient.
export function pageDiff(sources: DiffSource[], options: DiffOptions = {}, views: DiffView[] = []): PageDiff {
  const base = options.base ?? null;
  const choose = !!options.choose;
  if (base === null) return { base: null, choose, graphs: {} };
  try {
    const graphs: PageDiff['graphs'] = {};
    const own: NonNullable<PageDiff['views']> = {};
    const bases = new Map<string, Graph>();
    const warnings: string[] = [];
    for (const s of sources) {
      const found = readGraphAtRevision(s.graphPath, s.profile, s.exclude, base);
      warnings.push(...found.warnings.map((w) => (sources.length > 1 ? `Graph "${s.id}": ${w}` : w)));
      bases.set(s.id, found.graph);
      graphs[s.id] = graphDiff(found.graph, s.graph, s.profile);
    }
    for (const v of views) {
      const current = sources.find((s) => s.id === v.graph);
      if (current) own[v.id] = graphDiff(bases.get(v.graph)!, current.graph, v.profile);
    }
    return { base, choose, graphs, ...(views.length ? { views: own } : {}), ...(warnings.length ? { warnings } : {}) };
  } catch (e) {
    if (!options.lenient) throw e;
    return { base: null, choose, graphs: {}, error: (e as Error).message };
  }
}
