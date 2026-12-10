// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the Changes mode that need no DOM: the diff part of the page, the base of serve and build, the model with the removed nodes,
// the Change filter and the source. The DOM tests of the mode are in test/app/changes.test.tsx.
// The base tests make a git repository in a temporary folder. The profiles are the product profile and the safety profile of the fixtures.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { baseProblem, buildIndex, buildModel, applyFilters, facetCounts, changesBelow, changeWalk, graphDiff, withChanges, type Graph, type PageDiff } from '@semspec/core';
import { run, startServer } from '../packages/cli/src/index';
import { loadProfile } from '../packages/cli/src/inputs';

const root = new URL('../', import.meta.url).pathname;
const productPath = `${root}fixtures/product/profile.json`;
const product = loadProfile(productPath);
const safety = loadProfile(`${root}fixtures/safety/profile.json`);
const safetyGraph = JSON.parse(readFileSync(`${root}fixtures/safety/graph.json`, 'utf8')) as Graph;
const productGraph = JSON.parse(readFileSync(`${root}fixtures/product/graph.json`, 'utf8')) as Graph;

const dir = mkdtempSync(join(tmpdir(), 'semspec-diff-view-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=Tester', '-c', 'user.email=tester@example.com', ...args], { cwd, encoding: 'utf8' });

const prd = { id: 'prd-a', kind: 'product', name: 'Product A' };
const epic = (n: number, extra: Record<string, unknown> = {}) => ({ id: `epic-${n}`, kind: 'epic', name: `Epic ${n}`, products: ['prd-a'], ...extra });
const story = (n: number | string, epics: string[], extra: Record<string, unknown> = {}) => ({ id: `story-${n}`, kind: 'story', name: `Story ${n}`, epics, ...extra });

// A repository with a graph folder. The base commit has the epics 1 and 2. The working tree changes epic 1, drops epic 2 and adds epic 3.
function repo(name: string) {
  const path = join(dir, name);
  mkdirSync(join(path, 'graph'), { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  copyFileSync(productPath, join(path, 'profile.json'));
  const write = (file: string, body: unknown | null) => {
    const full = join(path, 'graph', file);
    if (body === null) rmSync(full, { force: true });
    else {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, JSON.stringify(body));
    }
  };
  write('prd-a.yaml', prd);
  write('epic-1.yaml', epic(1));
  write('epic-2.yaml', epic(2));
  git(path, 'add', '-A');
  git(path, 'commit', '-q', '-m', 'base');
  git(path, 'tag', 'v1');
  git(path, 'branch', 'older');
  write('epic-1.yaml', epic(1, { summary: 'Now with a summary.' }));
  write('epic-2.yaml', null);
  write('epic-3.yaml', epic(3));
  return { path, graph: join(path, 'graph'), profile: join(path, 'profile.json'), write };
}

const diffOf = (html: string): PageDiff => JSON.parse(/<script type="application\/json" id="diff-data">([\s\S]*?)<\/script>/.exec(html)![1]) as PageDiff;
const hasDiffPart = (html: string) => html.includes('id="diff-data"');

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    return await fn();
  } finally {
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  }
}

describe('req-graph-diff-view: base', () => {
  it('embeds the diff part of the base in the page of build --base and leaves a page with no base as it was', async () => {
    const r = repo('build');
    const withBase = join(dir, 'with-base.html');
    const without = join(dir, 'without-base.html');
    expect(await quietly(() => run(['build', '--graph', r.graph, '--profile', r.profile, '--out', withBase, '--base', 'main']))).toBe(0);
    expect(await quietly(() => run(['build', '--graph', r.graph, '--profile', r.profile, '--out', without]))).toBe(0);
    const html = readFileSync(withBase, 'utf8');
    const part = diffOf(html);
    expect(part.base).toBe('main');
    // A built page shows its base and has no choice.
    expect(part.choose).toBe(false);
    const diff = part.graphs.main;
    expect(diff.nodes).toEqual({ 'epic-1': 'changed', 'epic-2': 'removed', 'epic-3': 'new' });
    expect(diff.removed.map((n) => n.id)).toEqual(['epic-2']);
    expect(hasDiffPart(readFileSync(without, 'utf8'))).toBe(false);
  });

  it('computes the diff on each request of serve --base, lists the branches and the tags, and reads a new base', async () => {
    const r = repo('serve');
    const server = await startServer(r.graph, r.profile, 0, '127.0.0.1', [], 'main');
    try {
      const first = diffOf(await (await fetch(server.url)).text());
      expect(first).toMatchObject({ base: 'main', choose: true });
      expect(Object.keys(first.graphs.main.nodes).sort()).toEqual(['epic-1', 'epic-2', 'epic-3']);
      // The next request reads the files again.
      r.write('epic-4.yaml', epic(4));
      const second = diffOf(await (await fetch(server.url)).text());
      expect(second.graphs.main.nodes['epic-4']).toBe('new');
      const refs = (await (await fetch(`${server.url}api/refs`)).json()) as { branches: string[]; tags: string[] };
      expect(refs.branches.sort()).toEqual(['main', 'older']);
      expect(refs.tags).toEqual(['v1']);
      // A new choice reads the diff of its base. A query of the page request does the same.
      const tagged = (await (await fetch(`${server.url}api/diff?base=v1`)).json()) as PageDiff;
      expect(tagged.base).toBe('v1');
      expect(tagged.graphs.main.nodes['epic-2']).toBe('removed');
      const page = diffOf(await (await fetch(`${server.url}?base=older`)).text());
      expect(page.base).toBe('older');
    } finally {
      await server.close();
    }
  });

  it('serves a page with the choice of a base and no diff when the command has no base', async () => {
    const r = repo('serve-none');
    const server = await startServer(r.graph, r.profile, 0, '127.0.0.1');
    try {
      expect(diffOf(await (await fetch(server.url)).text())).toEqual({ base: null, choose: true, graphs: {} });
    } finally {
      await server.close();
    }
  });

  it('refuses a base that starts with a dash or holds a control character, and keeps the page when a request holds a wrong base', async () => {
    const r = repo('refuse');
    expect(baseProblem('--upload-pack=x')).toContain('not valid');
    expect(baseProblem('a\nb')).toContain('not valid');
    expect(baseProblem('  ')).toContain('empty');
    expect(baseProblem('feature/x')).toBeNull();
    await expect(startServer(r.graph, r.profile, 0, '127.0.0.1', [], '--output=x')).rejects.toThrow('not valid');
    expect(await quietly(() => run(['build', '--graph', r.graph, '--profile', r.profile, '--out', join(dir, 'x.html'), '--base', 'no-such-rev']))).toBe(1);
    const server = await startServer(r.graph, r.profile, 0, '127.0.0.1', [], 'main');
    try {
      const bad = await fetch(`${server.url}api/diff?base=${encodeURIComponent('-x')}`);
      expect(bad.status).toBe(500);
      expect(((await bad.json()) as { error: string }).error).toContain('not valid');
      expect((await fetch(`${server.url}api/diff`)).status).toBe(400);
      const page = await fetch(`${server.url}?base=no-such-rev`);
      expect(page.status).toBe(200);
      const part = diffOf(await page.text());
      expect(part.base).toBeNull();
      expect(part.error).toContain('git');
    } finally {
      await server.close();
    }
  });
});

describe('req-graph-diff-view: views', () => {
  it('builds the removed nodes of a view with its own parents rule from the profile of that view', async () => {
    const r = repo('views');
    r.write('story-1.yaml', story(1, ['epic-1']));
    r.write('story-2.yaml', story(2, ['epic-1'], { follows: ['story-1'] }));
    git(r.path, 'add', '-A');
    git(r.path, 'commit', '-q', '-m', 'stories');
    r.write('story-2.yaml', null);
    const file = join(r.path, 'workspace.json');
    writeFileSync(file, JSON.stringify({
      title: 'W',
      graphs: [{ id: 'main', label: 'Main', graph: 'graph', profile: 'profile.json' }],
      views: [{ id: 'plain', label: 'Plain', graph: 'main' }, { id: 'chain', label: 'Chain', graph: 'main', parents: { story: [['follows']] } }],
    }));
    const out = join(dir, 'views.html');
    expect(await quietly(() => run(['build', '--workspace', file, '--out', out, '--base', 'HEAD']))).toBe(0);
    const part = diffOf(readFileSync(out, 'utf8'));
    expect(part.graphs.main.removed.find((n) => n.id === 'story-2')!.parents).toEqual(['epic-1']);
    // The view with its own parents rule has its own diff. The view with no own model reads the diff of its graph.
    expect(Object.keys(part.views ?? {})).toEqual(['chain']);
    expect(part.views!.chain.removed.find((n) => n.id === 'story-2')!.parents).toEqual(['story-1']);
    expect(part.views!.chain.removed.find((n) => n.id === 'story-2')!.up).toEqual(['story-1']);
  });
});

describe('req-graph-diff-view: details', () => {
  const was = { ...productGraph, nodes: (productGraph.nodes as Record<string, any>[]).map((n) => (n.id === 'story-pay-by-card' ? { ...n, priority: 'low', scenarios: [{ key: 'declined', text: 'A card that is declined shows nothing.', result: 'fail' }, { key: 'refunded', text: 'A refund returns the money.' }] } : n)) };

  it('lists each changed field with its base value and its new value, and the added, changed and removed conditions', () => {
    const diff = graphDiff(was, productGraph, product);
    expect(diff.fields['story-pay-by-card']).toEqual([{ field: 'priority', base: 'low', value: 'high' }]);
    const list = diff.conditions['story-pay-by-card'];
    expect(list.map((c) => [c.name, c.change])).toEqual([
      ['charged', 'new'],
      ['declined', 'changed'],
      ['refunded', 'removed'],
    ]);
    expect(list.find((c) => c.name === 'declined')).toMatchObject({ text: 'A declined card shows a message.', baseText: 'A card that is declined shows nothing.' });
    // A condition that is new or changed also has its own change. A removed condition has none, because it is no node of the page.
    expect(diff.nodes['story-pay-by-card#charged']).toBe('new');
    expect(diff.nodes['story-pay-by-card#declined']).toBe('changed');
    expect(diff.nodes['story-pay-by-card#refunded']).toBeUndefined();
  });

  it('holds only the changed items, so a small change of a large graph gives a small diff part', () => {
    const many = Array.from({ length: 200 }, (_, i) => story(i, ['epic-1'], { summary: `Story number ${i} has a text of some length.` }));
    const base: Graph = { nodes: [prd, epic(1), ...many] };
    const now: Graph = { nodes: [prd, epic(1), ...many.map((n, i) => (i === 7 ? { ...n, summary: 'Changed.' } : n))] };
    const diff = graphDiff(base, now, product);
    expect(Object.keys(diff.nodes)).toEqual(['story-7']);
    expect(diff.removed).toEqual([]);
    expect(JSON.stringify(diff).length).toBeLessThan(400);
  });

  it('reads the fields of 2 profiles', () => {
    const items = safetyGraph.items as Record<string, any>[];
    const now: Graph = { items: items.map((n) => (n.key === 'sg-stop-heater' ? { ...n, claim: 'The heater stops at once.' } : n)) };
    const diff = graphDiff(safetyGraph, now, safety);
    expect(diff.fields['sg-stop-heater']).toEqual([{ field: 'claim', base: 'The heater stops after a detected overheat.', value: 'The heater stops at once.' }]);
  });
});

describe('req-graph-diff-view: embedded and null fields', () => {
  it('lists the changed fields of an embedded object that the change marks as changed', () => {
    const std = (short: string) => ({ id: 'std-a', kind: 'standard', body: { id: 'body-a', title: 'Body A', short }, clause: '1', quote: 'A shop shall show a notice.' });
    const diff = graphDiff({ nodes: [std('BA')] }, { nodes: [std('B')] }, product);
    expect(diff.nodes['body-a']).toBe('changed');
    expect(diff.fields['body-a']).toEqual([{ field: 'short', base: 'BA', value: 'B' }]);
    const hazard = (source: Record<string, unknown>) => ({ key: 'hz-a', type: 'hazard', label: 'Hazard A', source });
    const other = graphDiff({ items: [hazard({ id: 'src-a', title: 'Source A', short: 'SA' })] }, { items: [hazard({ id: 'src-a', title: 'Source A', short: 'S' })] }, safety);
    expect(other.fields['src-a']).toEqual([{ field: 'short', base: 'SA', value: 'S' }]);
  });

  it('lists a field that goes from missing to null as a change of the field', () => {
    const diff = graphDiff({ nodes: [prd, epic(1)] }, { nodes: [prd, epic(1, { summary: null })] }, product);
    expect(diff.nodes['epic-1']).toBe('changed');
    expect(diff.fields['epic-1']).toEqual([{ field: 'summary', value: null }]);
    const back = graphDiff({ nodes: [prd, epic(1, { summary: null })] }, { nodes: [prd, epic(1)] }, product);
    expect(back.fields['epic-1']).toEqual([{ field: 'summary', base: null }]);
  });
});

describe('req-graph-diff-view: removed', () => {
  const items = safetyGraph.items as Record<string, any>[];
  const dropped = items.find((n) => n.key === 'mit-watchdog')!;
  const base: Graph = { items: [...items, { ...dropped, key: 'mit-gone', description: 'A mitigation that the base had.', subgoals: ['sg-detect-overheat'] }] };
  const model = buildModel(safetyGraph, safety);
  const diff = graphDiff(base, safetyGraph, safety);

  it('adds a removed node with its base fields and its base edges to the model, and only when the Changes mode asks for it', () => {
    expect(diff.removed.map((n) => n.id)).toEqual(['mit-gone']);
    const plain = withChanges(model, diff, { removed: false });
    expect(plain.nodes.some((n) => n.id === 'mit-gone')).toBe(false);
    expect(plain.edges).toEqual(model.edges);
    const shown = withChanges(model, diff, { removed: true });
    const gone = shown.nodes.find((n) => n.id === 'mit-gone')!;
    expect(gone).toMatchObject({ removed: true, change: 'removed', title: gone.title });
    expect(gone.d.description).toBe('A mitigation that the base had.');
    const around = shown.edges.filter((e) => e.s === 'mit-gone' || e.t === 'mit-gone').map((e) => `${e.s}>${e.t}:${e.k}`);
    expect(around.sort()).toEqual(['mit-gone>g-safe-operation:goals', 'mit-gone>sg-detect-overheat:subgoals']);
    // The input model stays as it is.
    expect(model.nodes.some((n) => n.id === 'mit-gone')).toBe(false);
    // The index of the shown model works, so the node can be selected.
    expect(buildIndex(shown).byId.get('mit-gone')?.removed).toBe(true);
  });

  it('keeps only the parents and the edges to nodes that the model has', () => {
    const lost = withChanges(model, { ...diff, removed: diff.removed.map((n) => ({ ...n, parents: ['nothing-here', ...n.parents], up: ['nothing-here', ...n.up] })), removedEdges: [...diff.removedEdges, { s: 'mit-gone', t: 'nothing-here', k: 'subgoals' }] }, { removed: true });
    const gone = lost.nodes.find((n) => n.id === 'mit-gone')!;
    expect(gone.parents).not.toContain('nothing-here');
    expect(gone.up).not.toContain('nothing-here');
    expect(lost.edges.some((e) => e.t === 'nothing-here')).toBe(false);
    expect(() => buildIndex(lost)).not.toThrow();
  });
});

describe('req-graph-diff-view: colours', () => {
  it('sets the change of each node and of each condition in the model, and leaves an unchanged node with none', () => {
    const was = { nodes: (productGraph.nodes as Record<string, any>[]).filter((n) => n.id !== 'story-pay-by-card-3ds').map((n) => (n.id === 'story-search-synonyms' ? { ...n, summary: 'Old text.' } : n)) };
    const diff = graphDiff(was, productGraph, product);
    const shown = withChanges(buildModel(productGraph, product), diff, { removed: true });
    const change = (id: string) => shown.nodes.find((n) => n.id === id)?.change;
    expect(change('story-pay-by-card-3ds')).toBe('new');
    expect(change('story-search-synonyms')).toBe('changed');
    expect(change('story-save-card')).toBeUndefined();
  });

  it('names no kind of a project in the source of the Changes mode', () => {
    for (const file of ['packages/core/src/changes.ts', 'packages/cli/src/page-diff.ts']) {
      const source = readFileSync(`${root}${file}`, 'utf8').toLowerCase();
      for (const word of ['feature', 'requirement', 'capability', 'decision', 'story', 'epic', 'goal', 'mitigation', 'scenario']) expect(source).not.toContain(word);
    }
  });
});

describe('req-graph-diff-view: filter', () => {
  const check = (graph: Graph, profile: typeof product, edit: (nodes: Record<string, any>[]) => Record<string, any>[], key: string) => {
    const field = profile.source.nodes;
    const nodes = graph[field] as Record<string, any>[];
    const base: Graph = { [field]: edit(nodes) };
    const diff = graphDiff(base, graph, profile);
    const index = buildIndex(withChanges(buildModel(graph, profile), diff, { removed: true }));
    const all = index.model.nodes.map((n) => n.id);
    const counts = facetCounts(index, all, { q: '', kinds: [], lifecycles: [], deliveries: [], modules: [], statuses: [] }, 'changes');
    const by = (value: string) => applyFilters(index, all, { q: '', kinds: [], lifecycles: [], deliveries: [], modules: [], statuses: [], changes: [value] });
    return { index, all, counts, by, key };
  };

  it('counts new, changed, removed and unchanged nodes, for 2 profiles', () => {
    const p = check(
      productGraph,
      product,
      (nodes) => [...nodes.filter((n) => n.id !== 'story-loose').map((n) => (n.id === 'epic-search' ? { ...n, summary: 'Old.' } : n)), { id: 'story-old', kind: 'story', name: 'Old', epics: ['epic-checkout'] }],
      'id',
    );
    expect(p.by('new').filter((id) => !id.includes('#'))).toEqual(['story-loose']);
    expect(p.by('removed')).toEqual(['story-old']);
    expect(p.by('changed')).toContain('epic-search');
    expect(p.counts.get('new')).toBe(p.by('new').length);
    expect(p.counts.get('removed')).toBe(1);
    expect((p.counts.get('new') ?? 0) + (p.counts.get('changed') ?? 0) + (p.counts.get('removed') ?? 0) + (p.counts.get('unchanged') ?? 0)).toBe(p.all.length);
    const s = check(safetyGraph, safety, (nodes) => nodes.filter((n) => n.key !== 'hz-shock'), 'key');
    expect(s.by('new')).toEqual(['hz-shock']);
    expect(s.counts.get('new')).toBe(1);
  });

  it('works with the scope and the other filters', () => {
    const p = check(productGraph, product, (nodes) => nodes.filter((n) => n.id !== 'story-loose' && n.id !== 'story-pay-by-card-3ds'), 'id');
    const stories = applyFilters(p.index, p.all, { q: '', kinds: ['story'], lifecycles: [], deliveries: [], modules: [], statuses: [], changes: ['new'] });
    expect(stories.sort()).toEqual(['story-loose', 'story-pay-by-card-3ds']);
    // The count of a value takes the other filters into account. The facet itself does not narrow its own counts.
    const counts = facetCounts(p.index, p.all, { q: '', kinds: ['epic'], lifecycles: [], deliveries: [], modules: [], statuses: [], changes: ['new'] }, 'changes');
    expect(counts.get('new') ?? 0).toBe(0);
    expect(counts.get('unchanged')).toBeGreaterThan(0);
    // With the scope: the ids of a scope are the input of the filter.
    const scoped = applyFilters(p.index, ['story-loose', 'epic-checkout', 'story-save-card'], { q: '', kinds: [], lifecycles: [], deliveries: [], modules: [], statuses: [], changes: ['new', 'changed'] });
    expect(scoped).toEqual(['story-loose']);
  });
});

describe('req-graph-diff-view: find', () => {
  const setup = (graph: Graph, profile: typeof product, edit: (nodes: Record<string, any>[]) => Record<string, any>[]) => {
    const field = profile.source.nodes;
    const was: Graph = { [field]: edit(graph[field] as Record<string, any>[]) };
    const diff = graphDiff(was, graph, profile);
    return buildIndex(withChanges(buildModel(graph, profile), diff, { removed: true }));
  };

  it('counts the new, changed and removed nodes below a node once, without the node itself, for 2 profiles', () => {
    const index = setup(productGraph, product, (nodes) => [
      ...nodes.filter((n) => n.id !== 'story-pay-by-card-3ds').map((n) => (n.id === 'story-search-synonyms' ? { ...n, summary: 'Old text.' } : n)),
      { id: 'story-old-wallet', kind: 'story', name: 'Old wallet', epics: ['epic-checkout'] },
    ]);
    const all = changesBelow(index, 'epic-checkout');
    expect(all).toEqual({ new: 1, changed: 0, removed: 1 });
    // A leaf counts nothing below it. Its own change is its tag.
    expect(changesBelow(index, 'story-old-wallet')).toEqual({ new: 0, changed: 0, removed: 0 });
    expect(changesBelow(index, 'story-pay-by-card-3ds')).toEqual({ new: 0, changed: 0, removed: 0 });
    expect(changesBelow(index, 'story-save-card')).toEqual({ new: 0, changed: 0, removed: 0 });
    const total = (id: string) => Object.values(changesBelow(index, id)).reduce((a, b) => a + b, 0);
    for (const n of index.model.nodes) expect(total(n.id)).toBeLessThanOrEqual(index.model.nodes.filter((m) => m.change).length);
    const safetyIndex = setup(safetyGraph, safety, (nodes) => nodes.slice(0, 1));
    expect(safetyIndex.model.nodes.some((n) => changesBelow(safetyIndex, n.id).new >= 1)).toBe(true);
    // A node counts the new nodes below it, and its own change is not in the count.
    const own = safetyIndex.model.nodes.filter((n) => n.change === 'new');
    expect(own.length).toBeGreaterThan(0);
    for (const n of own) expect(changesBelow(safetyIndex, n.id).new).toBeLessThan(own.length);
  });

  it('counts nothing for a model with no change', () => {
    const index = buildIndex(buildModel(productGraph, product));
    for (const n of index.model.nodes) expect(changesBelow(index, n.id)).toEqual({ new: 0, changed: 0, removed: 0 });
  });

  it('makes a walk of the changed nodes and their direct neighbours, and keeps an unchanged neighbour for context', () => {
    const index = setup(productGraph, product, (nodes) => nodes.map((n) => (n.id === 'story-search-synonyms' ? { ...n, summary: 'Old text.' } : n)));
    const ids = index.model.nodes.map((n) => n.id);
    const walk = changeWalk(index, ids);
    expect(walk.shown.has('story-search-synonyms')).toBe(true);
    expect(walk.shown.size).toBeGreaterThan(1);
    for (const id of walk.shown) {
      if (id === 'story-search-synonyms') continue;
      expect(index.byId.get(id)!.change).toBeUndefined();
      expect(walk.intro.get(id)).toEqual(new Set(['story-search-synonyms']));
    }
    expect(changeWalk(index, ['story-save-card']).shown.size).toBe(0);
  });
});
