// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the change report: the base, the changes, the subgraph, the diagram, the table, the none case, the profiles, the command `semspec diff` and the MCP tool diff.
// The base tests make a git repository in a temporary folder. The profiles are the product profile and the safety profile of the fixtures.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { diffGraphs, diffMarkdown, shapeOf, type Graph, type ProfileInput } from '@semspec/core';
import { callTool } from '@semspec/mcp';
import { run } from '../packages/cli/src/index';
import { loadProfile } from '../packages/cli/src/inputs';
import { mcpLoader } from '../packages/cli/src/mcp';

const root = new URL('../', import.meta.url).pathname;
const productPath = `${root}fixtures/product/profile.json`;
const safetyPath = `${root}fixtures/safety/profile.json`;
const product = loadProfile(productPath);
const safety = loadProfile(safetyPath);

const dir = mkdtempSync(join(tmpdir(), 'semspec-diff-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const unit = (name: string) => ({ type: 'unit', file: 'tests/a.test.ts', name });
// A check title starts with a capital letter, so the tests name checks with one.
const scenario = (key: string, text: string, result?: string, tests: unknown[] = []) => ({ key, text, ...(result ? { result } : {}), tests });
const prd = { id: 'prd-a', kind: 'product', name: 'Product A' };
const epic = (n: number, extra: Record<string, unknown> = {}) => ({ id: `epic-${n}`, kind: 'epic', name: `Epic ${n}`, products: ['prd-a'], ...extra });
const story = (n: number | string, epics: string[], extra: Record<string, unknown> = {}) => ({ id: `story-${n}`, kind: 'story', name: `Story ${n}`, epics, ...extra });
const graphOf = (...nodes: unknown[]): Graph => ({ nodes });

async function cli(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((m) => void out.push(String(m)));
  const error = vi.spyOn(console, 'error').mockImplementation((m) => void err.push(String(m)));
  try {
    const code = await run(['diff', ...args]);
    return { code, out: out.join('\n'), err: err.join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=Tester', '-c', 'user.email=tester@example.com', ...args], { cwd, encoding: 'utf8' });

// A repository with the graph folder `graph` and the profile. `files` maps a path to the node or to the text of the file.
function repo(name: string, files: Record<string, unknown>) {
  const path = join(dir, name);
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q');
  const write = (all: Record<string, unknown | null>) => {
    for (const [rel, body] of Object.entries(all)) {
      const file = join(path, rel);
      if (body === null) rmSync(file, { force: true });
      else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
      }
    }
  };
  const commit = (all: Record<string, unknown | null>, message: string) => {
    write(all);
    git(path, 'add', '-A');
    git(path, 'commit', '-q', '-m', message);
  };
  copyFileSync(productPath, join(path, 'profile.json'));
  commit({ ...files }, 'base');
  return { path, graph: join(path, 'graph'), profile: join(path, 'profile.json'), write, commit };
}

const baseFiles = {
  'graph/prd-a.yaml': prd,
  'graph/epic-1.yaml': epic(1),
  'graph/story-1.yaml': story(1, ['epic-1'], { scenarios: [scenario('s1', 'S1 text.', 'pass', [unit('T1')])] }),
  'graph/drafts/story-draft.yaml': story('draft', ['epic-1']),
};

describe('the base of the change report', () => {
  it('reads the graph at a git revision with the same exclude patterns and writes no file', async () => {
    const r = repo('base-git', baseFiles);
    r.commit({ 'graph/story-2.yaml': story(2, ['epic-1']), 'graph/drafts/story-draft.yaml': story('draft', ['epic-1'], { name: 'A draft that changed' }) }, 'change');
    const before = git(r.path, 'status', '--porcelain');
    const files = (p: string): string[] => readdirSync(p, { recursive: true }).map(String).sort();
    const listed = files(r.path).filter((f) => !f.startsWith('.git'));
    const found = await cli(['--graph', r.graph, '--profile', r.profile, '--base', 'HEAD~1', '--exclude', 'drafts']);
    expect(found.code).toBe(0);
    expect(found.out).toContain('| added | Story | `story-2` |');
    expect(found.out).not.toContain('story-draft');
    expect(git(r.path, 'status', '--porcelain')).toBe(before);
    expect(files(r.path).filter((f) => !f.startsWith('.git'))).toEqual(listed);
    // Without the pattern, the changed draft is part of the report.
    const all = await cli(['--graph', r.graph, '--profile', r.profile, '--base', 'HEAD~1']);
    expect(all.out).toContain('| changed | Story | `story-draft` |');
  });

  it('reads a graph file at a git revision and an empty base for a graph that is new', async () => {
    const r = repo('base-file', { 'graph.json': graphOf(prd, epic(1)) });
    r.commit({ 'graph.json': graphOf(prd, epic(1), epic(2)) }, 'change');
    const found = await cli(['--graph', join(r.path, 'graph.json'), '--profile', r.profile, '--base', 'HEAD~1']);
    expect(found.out).toContain('| added | Epic | `epic-2` |');
    expect(found.out).not.toContain('`epic-1`');
    r.commit({ 'later/graph.json': graphOf(prd) }, 'second graph');
    const none = await cli(['--graph', join(r.path, 'later/graph.json'), '--profile', r.profile, '--base', 'HEAD~1']);
    expect(none.code).toBe(0);
    expect(none.out).toContain('| added | Product | `prd-a` |');
    expect(none.err).toContain('does not exist at the revision');
  });

  it('gives a Markdown page with no id the same id at the base revision and in the working tree, for 2 profiles', async () => {
    const productMarkdown = join(dir, 'product-markdown.json');
    writeFileSync(productMarkdown, JSON.stringify({ ...JSON.parse(readFileSync(productPath, 'utf8')), source: { ...JSON.parse(readFileSync(productPath, 'utf8')).source, markdown: { body: 'body' } } }));
    const cases = [{ name: 'md-notes', profile: `${root}fixtures/notes/profile.json`, kind: 'guide' }, { name: 'md-product', profile: productMarkdown, kind: 'epic' }];
    for (const c of cases) {
      const page = `---\nkind: ${c.kind}\ntitle: An article\n---\nThe text.\n`;
      const r = repo(c.name, { 'article.md': page });
      // The graph folder is the root of the repository, so the page has no folder name in front of its file name.
      const same = await cli(['--graph', r.path, '--profile', c.profile, '--base', 'HEAD']);
      expect(same.code).toBe(0);
      expect(same.out.trim()).toBe('None. The change adds, changes and removes no node.');
      r.write({ 'article.md': page.replace('The text.', 'The new text.') });
      const changed = await cli(['--graph', r.path, '--profile', c.profile, '--base', 'HEAD']);
      expect(changed.out).toContain('| changed |');
      expect(changed.out).toContain('`article`');
      expect(changed.out).not.toContain('HEAD:');
    }
  });

  it('reads the base from a second graph path', async () => {
    const r = repo('base-path', {});
    const older = join(dir, 'older.json');
    writeFileSync(older, JSON.stringify(graphOf(prd, epic(1))));
    const newer = join(dir, 'newer.json');
    writeFileSync(newer, JSON.stringify(graphOf(prd, epic(1, { name: 'Epic one' }))));
    const found = await cli(['--graph', newer, '--profile', r.profile, '--base-graph', older]);
    expect(found.code).toBe(0);
    expect(found.out).toContain('| changed | Epic | `epic-1` |');
  });

  it('refuses a wrong base, a missing base and both bases', async () => {
    const r = repo('base-wrong', baseFiles);
    const own = ['--graph', r.graph, '--profile', r.profile];
    const unknown = await cli([...own, '--base', 'no-such-branch']);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain('git');
    const option = await cli([...own, '--base', '-x']);
    expect(option.code).toBe(1);
    expect(option.err).toContain('is not valid');
    expect((await cli(own)).code).toBe(2);
    expect((await cli([...own, '--base', 'HEAD', '--base-graph', r.graph])).code).toBe(2);
    expect((await cli([...own, '--base', 'HEAD', '--nope', 'x'])).code).toBe(2);
    expect((await cli(['--graph', r.graph, '--base', 'HEAD'])).code).toBe(2);
  });
});

describe('the changes of the report', () => {
  const base = graphOf(
    prd,
    epic(1),
    epic(2),
    story(1, ['epic-1'], { scenarios: [scenario('s1', 'S1 text.', 'pass', [unit('T1')]), scenario('s2', 'S2 text.', 'fail'), scenario('s3', 'S3 text.', 'pass')] }),
    story(2, ['epic-1']),
    story(3, ['epic-2']),
    story(4, ['epic-2']),
    story(5, ['epic-2'], { scenarios: [scenario('gone', 'Gone text.', 'pass')] }),
  );
  const current = graphOf(
    prd,
    epic(1),
    epic(2),
    // story-1: s1 gets a new check, s2 changes its text, s3 goes away, s4 comes in.
    story(1, ['epic-1'], { scenarios: [scenario('s1', 'S1 text.', 'pass', [unit('T1'), unit('T1b')]), scenario('s2', 'S2 text, changed.', 'fail'), scenario('s4', 'S4 text.', 'open')] }),
    // story-2: a field changes.
    story(2, ['epic-1'], { name: 'Story 2, changed' }),
    // story-3: a link changes.
    story(3, ['epic-1']),
    // story-4 is unchanged. story-5 is removed. story-6 is new.
    story(4, ['epic-2']),
    story(6, ['epic-2']),
  );
  const result = diffGraphs(base, current, product);

  it('names each node that the change adds, changes or removes', () => {
    const by = (c: string) => result.nodes.filter((n) => n.change === c).map((n) => n.id);
    expect(by('added')).toEqual(['story-6']);
    expect(by('changed')).toEqual(['story-1', 'story-2', 'story-3']);
    expect(by('removed')).toEqual(['story-5']);
    expect(result.nodes.map((n) => n.kindLabel)).toEqual(Array(5).fill('Story'));
    expect(result.none).toBe(false);
  });

  it('counts a change of a field, a link or a check of a node as a change of the node', () => {
    expect(result.nodes.find((n) => n.id === 'story-2')?.change).toBe('changed');
    expect(result.nodes.find((n) => n.id === 'story-3')?.change).toBe('changed');
    const checkOnly = diffGraphs(graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('s1', 'T.', 'pass', [unit('T1')])] })), graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('s1', 'T.', 'pass', [unit('T2')])] })), product);
    expect(checkOnly.nodes.map((n) => [n.id, n.change])).toEqual([['story-1', 'changed']]);
    expect(checkOnly.conditions.map((c) => [c.id, c.change, c.checks])).toEqual([['story-1#s1', 'changed', ['T2']]]);
  });

  it('names each condition that the change adds, changes or removes', () => {
    expect(result.conditions.map((c) => [c.id, c.change])).toEqual([
      ['story-1#s1', 'changed'],
      ['story-1#s2', 'changed'],
      ['story-1#s4', 'added'],
      ['story-1#s3', 'removed'],
      ['story-5#gone', 'removed'],
    ]);
  });
});

describe('the subgraph of the report', () => {
  const base = graphOf(
    prd,
    epic(1),
    epic(2),
    story(1, ['epic-1'], { scenarios: [scenario('s1', 'S1 text.', 'pass', [unit('checkTitleOne')])] }),
    story(2, ['epic-1']),
    story(3, ['epic-2']),
  );
  const current = graphOf(
    prd,
    epic(1),
    epic(2),
    story(1, ['epic-1'], { scenarios: [scenario('s1', 'S1 text.', 'pass', [unit('checkTitleOne')]), scenario('s9', 'S9 text.', 'open')] }),
    story(2, ['epic-1']),
    story(3, ['epic-2']),
  );

  it('shows only the changed nodes and their direct neighbours, with the edges between them', () => {
    const r = diffGraphs(base, current, product);
    expect(r.diagrams).toHaveLength(1);
    expect(r.diagrams[0].nodes.sort()).toEqual(['epic-1', 'story-1']);
    expect(r.diagrams[0].mermaid).toContain('-->|epics|');
    expect(r.diagrams[0].mermaid).not.toContain('story-2');
    expect(r.diagrams[0].mermaid).not.toContain('prd-a');
  });

  it('never draws a condition or a check as a box', () => {
    const r = diffGraphs(base, current, product);
    expect(r.diagrams[0].mermaid).not.toContain('story-1#');
    expect(r.diagrams[0].mermaid).not.toContain('checkTitleOne');
    expect(r.diagrams[0].mermaid).not.toContain('S9 text');
    expect(r.nodes.map((n) => n.kind)).not.toContain('scenario');
    expect(r.nodes.map((n) => n.kind)).not.toContain('test');
  });

  it('draws a removed node from the base graph with its edges', () => {
    const r = diffGraphs(base, graphOf(prd, epic(1), epic(2), story(2, ['epic-1']), story(3, ['epic-2'])), product);
    expect(r.nodes.map((n) => [n.id, n.change])).toEqual([['story-1', 'removed']]);
    expect(r.diagrams[0].nodes.sort()).toEqual(['epic-1', 'story-1']);
    expect(r.diagrams[0].mermaid).toMatch(/class \w+ removed/);
    expect(r.diagrams[0].mermaid).toContain('-->|epics|');
  });
});

describe('the diagram of the report', () => {
  const shaped: ProfileInput = {
    ...product,
    kinds: product.kinds.map((k) => (k.id === 'product' ? { ...k, shape: 'subroutine' as const } : k.id === 'epic' ? { ...k, shape: 'hexagon' as const, diagramPrefix: false } : k)),
  };
  const base = graphOf(prd, epic(1), epic(2), story(1, ['epic-1']), { id: 'dec-x', kind: 'decision', name: 'Decision X' });
  const current = graphOf(prd, epic(1, { name: 'Epic one' }), epic(2, { name: 'Epic two' }), story(1, ['epic-1'], { name: 'Story 1 changed' }), { id: 'dec-x', kind: 'decision', name: 'Decision X' }, story(7, ['epic-2']));

  it('writes a flowchart TD with 1 diagram for each connected part, a bold title and a binding line for each box', () => {
    const r = diffGraphs(base, current, shaped);
    expect(r.diagrams).toHaveLength(1);
    // The 2 epics are connected through the product only when the product is drawn. A change of 2 epics draws the product.
    expect(r.diagrams[0].nodes).toContain('prd-a');
    const unlinked = diffGraphs(base, graphOf(prd, epic(1), epic(2), story(1, ['epic-1'], { name: 'Changed' }), { id: 'dec-x', kind: 'decision', name: 'Decision X changed' }), shaped);
    expect(unlinked.diagrams).toHaveLength(2);
    const md = diffMarkdown(unlinked);
    expect(md.match(/```mermaid\nflowchart TD\n/g)).toHaveLength(2);
    for (const d of unlinked.diagrams) {
      expect(md).toContain(`**${d.title}**\n\n\`\`\`mermaid`);
      for (const id of d.nodes) expect(d.mermaid).toMatch(new RegExp(`^  %% \\w+: ${id}$`, 'm'));
    }
    expect(unlinked.diagrams.flatMap((d) => d.mermaid.split('\n').filter((l) => l.startsWith('  %% '))).length).toBe(unlinked.diagrams.flatMap((d) => d.nodes).length);
  });

  it('labels a box with the label of its kind, unless the profile turns the prefix off for the kind', () => {
    const r = diffGraphs(base, current, shaped);
    expect(r.diagrams[0].mermaid).toContain('"Product: Product A"');
    expect(r.diagrams[0].mermaid).toContain('"Epic one"');
    expect(r.diagrams[0].mermaid).not.toContain('Epic: ');
    expect(r.diagrams[0].mermaid).toContain('"Story: Story 1 changed"');
  });

  it('takes the shape of a box from its kind, with a default for each role', () => {
    expect(shapeOf(normaliseOf(shaped), 'product')).toBe('subroutine');
    expect(shapeOf(normaliseOf(shaped), 'epic')).toBe('hexagon');
    expect(shapeOf(normaliseOf(shaped), 'story')).toBe('box');
    expect(shapeOf(normaliseOf(shaped), 'decision')).toBe('parallelogram');
    const r = diffGraphs(base, graphOf(prd, epic(1), epic(2), story(1, ['epic-1'], { name: 'Changed' }), { id: 'dec-x', kind: 'decision', name: 'Decision Y' }), shaped);
    const text = r.diagrams.map((d) => d.mermaid).join('\n');
    expect(text).toContain('[/"Decision: Decision Y"/]');
    expect(text).toContain('{{"Epic 1"}}');
    expect(text).toContain('["Story: Changed"]');
  });

  it('colours with the classes new, changed and removed only, and names each edge with its relation', () => {
    const r = diffGraphs(base, current, shaped);
    const m = r.diagrams[0].mermaid;
    expect(m.match(/classDef (\w+)/g)).toEqual(['classDef new', 'classDef changed', 'classDef removed']);
    expect(m).not.toMatch(/^\s*style /m);
    expect(m).toMatch(/class \w+ new/);
    expect(m).toMatch(/class [\w,]+ changed/);
    expect(m).toMatch(/-->\|products\|/);
    expect(m).toMatch(/-->\|epics\|/);
  });

  it('puts at most 4 boxes in a row with invisible links', () => {
    const many = Array.from({ length: 6 }, (_, i) => story(i + 1, ['epic-1']));
    const r = diffGraphs(graphOf(prd, epic(1), ...many), graphOf(prd, epic(1), ...many.map((s) => ({ ...s, name: 'Changed' }))), product);
    const m = r.diagrams[0].mermaid;
    expect(m.match(/ ~~~ /g)).toHaveLength(2);
    // The 5th and the 6th box each sit under 1 of the first 4 boxes.
    const keys = [...m.matchAll(/^  %% (\w+): story-\d$/gm)].map((x) => x[1]);
    expect(keys).toHaveLength(6);
    expect(m).toContain(`  ${keys[0]} ~~~ ${keys[4]}`);
    expect(m).toContain(`  ${keys[1]} ~~~ ${keys[5]}`);
  });

  it('escapes the quote and the angle brackets of a title in a label', () => {
    const r = diffGraphs(graphOf(prd, epic(1)), graphOf(prd, epic(1, { name: 'A "quoted" <b> title' })), product);
    expect(r.diagrams[0].mermaid).toContain('"Epic: A #quot;quoted#quot; #lt;b#gt; title"');
  });
});

const normaliseOf = (p: ProfileInput) => ({ ...p, parts: p.parts ?? [] }) as ReturnType<typeof loadProfile>;

describe('the table of the report', () => {
  const text = 'A | pipe, a *star*, `code` and\nnew line.';
  const base = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('keep', 'Kept.', 'pass', [unit('T0')]), scenario('edit', 'Before.', 'pass'), scenario('drop', 'Dropped condition.', 'partial', [unit('T9')])] }));
  const current = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('keep', 'Kept.', 'pass', [unit('T0')]), scenario('edit', 'After.', 'fail', [unit('T1'), unit('T2')]), scenario('new', text, 'open')] }));

  it('lists each added and changed condition with owner, text, checks and status, 1 line each, and the removed condition apart', () => {
    const md = diffMarkdown(diffGraphs(base, current, product));
    const lines = md.split('\n').filter((l) => l.startsWith('|'));
    expect(md).toContain('| Owner | Condition | Text | Checks | Status | Change |');
    expect(md).toContain('| `story-1` | `edit` | After. | T1; T2 | Fail | changed |');
    expect(md).not.toContain('`keep`');
    const added = lines.find((l) => l.includes('`new`'))!;
    // The text is as written. Markdown marks and the pipe are escaped, and the line break becomes a space.
    expect(added).toBe('| `story-1` | `new` | A \\| pipe, a \\*star\\*, \\`code\\` and new line. | none | none | added |');
    const removed = md.slice(md.indexOf('**Removed conditions**'));
    expect(removed).toContain('| Owner | Condition | Text | Checks | Status |\n|---|---|---|---|---|\n| `story-1` | `drop` | Dropped condition. | T9 | Partial |');
    expect(md.slice(0, md.indexOf('**Removed conditions**'))).not.toContain('`drop`');
    expect(lines.every((l) => !l.includes('  |'))).toBe(true);
  });

  it('writes the derived status with the outcome and the stale flag when the graph has evidence', () => {
    const evidence = { ...product, evidence: { record: 'record.json', root: '.', inputs: [], adapters: [{ adapter: 'vitest-json', reports: [], key: { rule: 'file-name' } }] } } as unknown as ProfileInput;
    const withEvidence = graphOf(
      prd,
      epic(1),
      story(1, ['epic-1'], {
        scenarios: [
          { ...scenario('edit', 'After.', 'pass'), derivedStatus: 'fail', verification: { outcome: 'failed', stale: false } },
          { ...scenario('new', 'New.', 'pass'), derivedStatus: 'partial', verification: { outcome: 'not-run', stale: true } },
        ],
      }),
    );
    const plain = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('edit', 'Before.', 'pass')] }));
    const md = diffMarkdown(diffGraphs(plain, withEvidence, evidence));
    expect(md).toContain('| `story-1` | `edit` | After. | none | Fail (failed) | changed |');
    expect(md).toContain('| `story-1` | `new` | New. | none | Partial (not-run, stale) | added |');
    // The authored status shows when the graph has no evidence.
    expect(diffMarkdown(diffGraphs(plain, graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('edit', 'After.', 'pass')] })), product))).toContain('| After. | none | Pass | changed |');
  });

  it('does not count the derived status as a change of the graph', () => {
    const evidence = { ...product, evidence: { record: 'record.json', root: '.', inputs: [], adapters: [{ adapter: 'vitest-json', reports: [], key: { rule: 'file-name' } }] } } as unknown as ProfileInput;
    const plain = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('edit', 'Same.', 'pass')] }));
    const derived = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [{ ...scenario('edit', 'Same.', 'pass'), derivedStatus: 'fail', verification: { outcome: 'failed', stale: false } }] }));
    expect(diffGraphs(plain, derived, evidence).none).toBe(true);
  });
});

describe('the comparison of the conditions', () => {
  it('counts a change of any authored field of a condition as a change of the condition', () => {
    const was = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [{ ...scenario('s1', 'Same.'), note: 'Old note.' }] }));
    const now = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [{ ...scenario('s1', 'Same.'), note: 'New note.' }] }));
    const report = diffGraphs(was, now, product);
    expect(report.conditions.map((c) => [c.id, c.change])).toEqual([['story-1#s1', 'changed']]);
    const safetyWas: Graph = { items: [{ key: 'sg-a', type: 'subgoal', label: 'Goal A', arguments: [{ name: 'arg-a', text: 'Same.', owner: 'Ann' }] }] };
    const safetyNow: Graph = { items: [{ key: 'sg-a', type: 'subgoal', label: 'Goal A', arguments: [{ name: 'arg-a', text: 'Same.', owner: 'Bob' }] }] };
    expect(diffGraphs(safetyWas, safetyNow, safety).conditions.map((c) => [c.id, c.change])).toEqual([['sg-a#arg-a', 'changed']]);
  });

  it('does not mark a condition as changed when other text changes the casing of its generated title', () => {
    const was = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('uses-api', 'Same.')] }), story(2, ['epic-1']));
    const now = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('uses-api', 'Same.')] }), story(2, ['epic-1'], { scenarios: [scenario('other', 'The API and the API answer.')] }));
    const report = diffGraphs(was, now, product);
    expect(report.conditions.map((c) => [c.id, c.change])).toEqual([['story-2#other', 'added']]);
  });
});

describe('the report of a change with no node', () => {
  it('says so in 1 line with no diagram and no table', async () => {
    const g = graphOf(prd, epic(1), story(1, ['epic-1'], { scenarios: [scenario('s1', 'Text.', 'pass')] }));
    const r = diffGraphs(g, g, product);
    expect(r).toEqual({ none: true, nodes: [], conditions: [], diagrams: [] });
    const md = diffMarkdown(r);
    expect(md.trimEnd().split('\n')).toHaveLength(1);
    expect(md).not.toContain('mermaid');
    expect(md).not.toContain('|');
    const repository = repo('none', baseFiles);
    const found = await cli(['--graph', repository.graph, '--profile', repository.profile, '--base', 'HEAD']);
    expect(found.out.split('\n')).toHaveLength(1);
    const json = await cli(['--graph', repository.graph, '--profile', repository.profile, '--base', 'HEAD', '--json']);
    expect(JSON.parse(json.out).graphs[0]).toMatchObject({ none: true, nodes: [], conditions: [], diagrams: [] });
  });
});

describe('the profiles of the report', () => {
  const goal = { key: 'g-safe', type: 'goal', claim: 'The device is safe.' };
  const sub = (extra: Record<string, unknown> = {}) => ({ key: 'sg-detect', type: 'subgoal', claim: 'A fault is detected.', goals: ['g-safe'], arguments: [{ name: 'redundant', text: 'Two sensors vote.', assurance: 'assured' }], ...extra });
  const mit = { key: 'mit-fuse', type: 'mitigation', description: 'A fuse cuts the supply.', subgoals: ['sg-detect'] };

  it('reads every kind, edge, label and status from the profile, for 2 profiles', () => {
    const r = diffGraphs({ items: [goal, sub(), mit] }, { items: [goal, sub({ arguments: [{ name: 'redundant', text: 'Two sensors vote, always.', assurance: 'gap' }] }), mit, { ...mit, key: 'mit-new', subgoals: ['sg-detect'] }] }, safety);
    expect(r.nodes.map((n) => [n.id, n.kindLabel, n.change])).toEqual([
      ['mit-new', 'Mitigation', 'added'],
      ['sg-detect', 'Subgoal', 'changed'],
    ]);
    expect(r.conditions).toMatchObject([{ id: 'sg-detect#redundant', owner: 'sg-detect', status: 'gap', statusLabel: 'Gap', change: 'changed' }]);
    expect(r.diagrams[0].mermaid).toContain('-->|subgoals|');
    expect(r.diagrams[0].mermaid).toContain('"Subgoal: ');
    const other = diffGraphs(graphOf(prd, epic(1)), graphOf(prd, epic(1), epic(2)), product);
    expect(other.diagrams[0].mermaid).toContain('-->|products|');
    expect(other.diagrams[0].mermaid).toContain('"Epic: ');
    expect(diffMarkdown(r)).toContain('| Subgoal | `sg-detect` |'.replace('| Subgoal | `sg-detect` |', '| changed | Subgoal | `sg-detect` |'));
  });

  it('names no kind of a project in the source of the report', () => {
    const source = readFileSync(`${root}packages/core/src/diff.ts`, 'utf8');
    for (const word of ['feature', 'requirement', 'capability', 'decision', 'story', 'epic', 'goal', 'mitigation', 'scenario']) expect(source.toLowerCase()).not.toContain(word);
  });
});

describe('the command and the tool', () => {
  const r = repo('tool', baseFiles);
  r.commit({ 'graph/story-2.yaml': story(2, ['epic-1'], { scenarios: [scenario('n', 'New text.', 'open')] }) }, 'change');

  it('gives the same report through the command and the MCP tool, as Markdown and as JSON', async () => {
    const flags = { graph: r.graph, profile: r.profile };
    const md = callTool(mcpLoader(flags), 'diff', { base: 'HEAD~1' }) as string;
    const command = await cli(['--graph', r.graph, '--profile', r.profile, '--base', 'HEAD~1']);
    expect(md.trimEnd()).toBe(command.out);
    const json = callTool(mcpLoader(flags), 'diff', { base: 'HEAD~1', format: 'json' }) as Record<string, unknown>;
    const cmd = JSON.parse((await cli(['--graph', r.graph, '--profile', r.profile, '--base', 'HEAD~1', '--json'])).out);
    expect(json).toMatchObject({ graph: 'graph', base: 'HEAD~1', none: false });
    expect(cmd.graphs[0].nodes).toEqual(json.nodes);
    expect(callTool(mcpLoader(flags), 'diff', { base: 'HEAD' })).toBe('None. The change adds, changes and removes no node.\n');
  });

  it('refuses a base that is missing or not valid in the tool', () => {
    const flags = { graph: r.graph, profile: r.profile };
    expect(() => callTool(mcpLoader(flags), 'diff', {})).toThrow('"base" is required');
    expect(() => callTool(mcpLoader(flags), 'diff', { base: '--output=x' })).toThrow('is not valid');
    expect(() => callTool(mcpLoader(flags), 'diff', { base: 'nowhere' })).toThrow('git');
    expect(() => callTool(mcpLoader(flags), 'diff', { base: 'HEAD', format: 'html' })).toThrow('"format" must be');
  });

  it('reports 1 graph or all graphs of a workspace', async () => {
    const w = repo('workspace', baseFiles);
    writeFileSync(join(w.path, 'workspace.json'), JSON.stringify({ title: 'W', graphs: [{ id: 'main', label: 'Main', graph: 'graph', profile: 'profile.json', exclude: ['drafts'] }, { id: 'second', label: 'Second', graph: 'second.json', profile: 'profile.json' }] }));
    w.commit({ 'second.json': graphOf(prd), 'graph/story-9.yaml': story(9, ['epic-1']) }, 'change');
    w.commit({ 'second.json': graphOf(prd, epic(5)) }, 'second change');
    const workspace = join(w.path, 'workspace.json');
    const one = await cli(['--workspace', workspace, '--in', 'main', '--base', 'HEAD~2']);
    expect(one.code).toBe(0);
    expect(one.out).toContain('`story-9`');
    expect(one.out).not.toContain('###');
    const all = await cli(['--workspace', workspace, '--base', 'HEAD~1']);
    expect(all.out).toContain('### Main\n\nNone.');
    expect(all.out).toContain('### Second');
    expect(all.out).toContain('`epic-5`');
    const json = JSON.parse((await cli(['--workspace', workspace, '--base', 'HEAD~1', '--json'])).out);
    expect(json.graphs.map((g: { graph: string }) => g.graph)).toEqual(['main', 'second']);
    expect((await cli(['--workspace', workspace, '--in', 'nope', '--base', 'HEAD'])).code).toBe(1);
    expect((await cli(['--workspace', workspace, '--base-graph', w.graph])).code).toBe(2);
  });
});
