// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the options --baseline and --write-baseline of the check command.
// Each test runs on 2 profiles with other kind names and other field names: the product profile and the safety profile.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { run } from '../packages/cli/src/index';
import { baselineText, gateKey } from '../packages/cli/src/check-baseline';

const root = new URL('../', import.meta.url).pathname;
const made: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'chk-base-'));
  made.push(dir);
  return dir;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function check(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const code = await run(['check', ...args]);
    return { code, out: log.mock.calls.map((c) => c.join(' ')).join('\n'), err: error.mock.calls.map((c) => c.join(' ')).join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

interface Variant {
  name: string;
  profile: Record<string, unknown>;
  // The nodes that are placed and have no gate finding.
  base: Record<string, unknown>[];
  // A node that no parent places, with the title `title`.
  loose: (id: string, title: string) => Record<string, unknown>;
  // A placed node with a link to nodes that do not exist.
  broken: (id: string, targets: string[]) => Record<string, unknown>;
  // A placed node with a list `refs` of references. A rule of the type target-kind reads the list.
  holder: (id: string, refs: string[]) => Record<string, unknown>;
  // The rule that needs each reference to name a node of the kind `targetKind`.
  rule: Record<string, unknown>;
  // 2 nodes of the base that have another kind than the target kind of the rule.
  wrong: [string, string];
}

const json = (...p: string[]) => JSON.parse(readFileSync(join(root, 'fixtures', ...p), 'utf8')) as Record<string, unknown>;
const gates = { fail: ['unplaced', 'unresolved-link'] };

const VARIANTS: Variant[] = [
  {
    name: 'the product profile',
    profile: { ...json('product', 'profile.json'), gates },
    base: [
      { id: 'prd-shop', kind: 'product', name: 'Shop' },
      { id: 'epic-a', kind: 'epic', name: 'A', products: ['prd-shop'] },
      { id: 'story-one', kind: 'story', summary: 'One.', epics: ['epic-a'] },
    ],
    loose: (id, title) => ({ id, kind: 'story', summary: title }),
    broken: (id, targets) => ({ id, kind: 'story', summary: 'Broken.', epics: ['epic-a'], complies: targets }),
    holder: (id, refs) => ({ id, kind: 'story', summary: 'Holder.', epics: ['epic-a'], refs }),
    rule: { id: 'refs-kind', type: 'target-kind', select: { kind: 'story' }, field: 'refs', targetKind: 'product' },
    wrong: ['epic-a', 'story-one'],
  },
  {
    name: 'the safety profile',
    profile: { ...json('safety', 'profile.json'), gates },
    base: [
      { key: 'g-main', type: 'goal', label: 'Main' },
      { key: 'sg-a', type: 'subgoal', label: 'A', goals: ['g-main'] },
      { key: 'mit-one', type: 'mitigation', claim: 'One.', subgoals: ['sg-a'] },
    ],
    loose: (id, title) => ({ key: id, type: 'mitigation', claim: title }),
    broken: (id, targets) => ({ key: id, type: 'mitigation', claim: 'Broken.', subgoals: ['sg-a'], addresses: targets }),
    holder: (id, refs) => ({ key: id, type: 'mitigation', claim: 'Holder.', subgoals: ['sg-a'], refs }),
    rule: { id: 'refs-kind', type: 'target-kind', select: { kind: 'mitigation' }, field: 'refs', targetKind: 'goal' },
    wrong: ['sg-a', 'mit-one'],
  },
];

const idOf = (node: Record<string, unknown>) => (node.id ?? node.key) as string;

// A folder with the profile and 1 YAML file for each node.
function folder(v: Variant, nodes: Record<string, unknown>[] = v.base, profileKeys: Record<string, unknown> = {}) {
  const dir = tmp();
  const profile = join(dir, 'profile.json');
  writeFileSync(profile, JSON.stringify({ ...v.profile, ...profileKeys }));
  const graph = join(dir, 'graph');
  mkdirSync(graph);
  const put = (node: Record<string, unknown>, file = `${idOf(node)}.yaml`) => writeFileSync(join(graph, file), stringify(node));
  nodes.forEach((n) => put(n));
  return { dir, profile, graph, put, baseline: join(dir, 'out', 'baseline.json'), args: ['--graph', graph, '--profile', profile] };
}

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string[]>;
const keysOf = (file: string) => Object.values(read(file)).flat().sort();

describe.each(VARIANTS)('the baseline with $name', (v) => {
  it('writes the current findings of the gate kinds to a baseline file and lists no other finding', async () => {
    const f = folder(v, [...v.base, v.loose('loose-a', 'A.'), v.loose('loose-b', 'B.')]);
    const r = await check([...f.args, '--write-baseline', f.baseline]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('2 findings');
    expect(read(f.baseline)).toEqual({ unplaced: ['unplaced:loose-a:', 'unplaced:loose-b:'] });
  });

  it('fails only on a finding that the baseline does not hold', async () => {
    const f = folder(v, [...v.base, v.loose('loose-a', 'A.')]);
    await check([...f.args, '--write-baseline', f.baseline]);
    const same = await check([...f.args, '--baseline', f.baseline]);
    expect(same.code).toBe(0);
    expect(same.out).toContain('1 known finding skipped, 0 findings fixed.');
    expect(same.out).not.toContain('error loose-a');
    f.put(v.loose('loose-new', 'New.'));
    const more = await check([...f.args, '--baseline', f.baseline]);
    expect(more.code).toBe(1);
    expect(more.out).toContain('error loose-new:');
    expect(more.out).not.toContain('error loose-a:');
    const without = await check(f.args);
    expect(without.code).toBe(1);
    expect(without.out).toContain('error loose-a:');
  });

  it('lists the fixed findings, and a new write removes them', async () => {
    const f = folder(v, [...v.base, v.loose('loose-a', 'A.'), v.loose('loose-b', 'B.')]);
    await check([...f.args, '--write-baseline', f.baseline]);
    rmSync(join(f.graph, 'loose-a.yaml'));
    const r = await check([...f.args, '--baseline', f.baseline]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('1 known finding skipped, 1 finding fixed.');
    expect(r.out).toContain('fixed unplaced:loose-a:');
    expect(keysOf(f.baseline)).toEqual(['unplaced:loose-a:', 'unplaced:loose-b:']);
    const written = await check([...f.args, '--write-baseline', f.baseline]);
    expect(written.out).toContain('1 fixed finding removed');
    expect(keysOf(f.baseline)).toEqual(['unplaced:loose-b:']);
  });

  it('never adds a finding to the baseline without the write flag', async () => {
    const f = folder(v, [...v.base, v.loose('loose-a', 'A.')]);
    await check([...f.args, '--write-baseline', f.baseline]);
    const before = readFileSync(f.baseline, 'utf8');
    f.put(v.loose('loose-new', 'New.'));
    rmSync(join(f.graph, 'loose-a.yaml'));
    await check([...f.args, '--baseline', f.baseline]);
    await check([...f.args, '--baseline', f.baseline, '--json']);
    expect(readFileSync(f.baseline, 'utf8')).toBe(before);
  });

  it('keeps the key of a finding when the files move, the lines shift or the title changes', async () => {
    const f = folder(v, [...v.base, v.loose('loose-a', 'First title.'), v.loose('loose-b', 'B.')]);
    await check([...f.args, '--write-baseline', f.baseline]);
    // Another order of the files, other file names, lines before the node and another title.
    renameSync(join(f.graph, 'loose-a.yaml'), join(f.graph, 'zz-moved.yaml'));
    writeFileSync(join(f.graph, 'zz-moved.yaml'), `# 1\n# 2\n# 3\n\n${stringify(v.loose('loose-a', 'A completely other title.'))}`);
    renameSync(join(f.graph, 'loose-b.yaml'), join(f.graph, 'aa-moved.yaml'));
    const r = await check([...f.args, '--baseline', f.baseline]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('2 known findings skipped, 0 findings fixed.');
    expect(keysOf(f.baseline).join()).not.toMatch(/\.yaml|title/);
  });

  it('tells 2 findings of 1 gate kind on 1 node apart', async () => {
    const f = folder(v, [...v.base, v.broken('broken-one', ['nope-1'])]);
    await check([...f.args, '--write-baseline', f.baseline]);
    expect(keysOf(f.baseline).filter((k) => k.startsWith('unresolved-link:'))).toHaveLength(1);
    f.put(v.broken('broken-one', ['nope-1', 'nope-2']));
    const r = await check([...f.args, '--baseline', f.baseline, '--json']);
    const out = JSON.parse(r.out) as { findings: { level: string; subject: string; gate: string; key: string }[]; baseline: { known: number } };
    expect(r.code).toBe(1);
    const errors = out.findings.filter((x) => x.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].key).toMatch(/^unresolved-link:broken-one:.*nope-2$/);
    expect(out.baseline.known).toBe(1);
  });

  it('limits the new findings to the changed files, and does not call a finding of another file fixed', async () => {
    const f = folder(v, [...v.base, v.loose('loose-a', 'A.'), v.loose('loose-b', 'B.')]);
    await check([...f.args, '--write-baseline', f.baseline]);
    f.put(v.loose('loose-c', 'C.'));
    f.put(v.loose('loose-d', 'D.'));
    const only = await check([...f.args, '--baseline', f.baseline, '--changed', join(f.graph, 'loose-c.yaml')]);
    expect(only.code).toBe(1);
    expect(only.out).toContain('error loose-c:');
    expect(only.out).not.toContain('loose-d');
    expect(only.out).toContain('0 findings fixed');
    const none = await check([...f.args, '--baseline', f.baseline, '--changed', join(f.graph, 'loose-a.yaml')]);
    expect(none.code).toBe(0);
    expect(none.out).toContain('0 findings fixed');
    // A write holds every finding, also those of the files that did not change.
    await check([...f.args, '--write-baseline', f.baseline, '--changed', join(f.graph, 'loose-c.yaml')]);
    expect(keysOf(f.baseline)).toEqual(['unplaced:loose-a:', 'unplaced:loose-b:', 'unplaced:loose-c:', 'unplaced:loose-d:']);
  });

  it('writes nothing when the graph has an error, and refuses a wrong use', async () => {
    const f = folder(v, v.base);
    const source = v.profile.source as { id: string; kind: string };
    f.put({ [source.id]: 'x-1', [source.kind]: 'wizard' }, 'bad.yaml');
    const r = await check([...f.args, '--write-baseline', f.baseline]);
    expect(r.code).toBe(1);
    expect(existsSync(f.baseline)).toBe(false);
    const both = await check([...f.args, '--baseline', f.baseline, '--write-baseline', f.baseline]);
    expect(both.code).toBe(2);
    expect(both.err).toContain('cannot combine');
    const missing = await check([...folder(v).args, '--baseline', join(tmp(), 'none.json')]);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('Cannot read the baseline');
    const bad = join(tmp(), 'bad.json');
    writeFileSync(bad, JSON.stringify({ unplaced: [1] }));
    const wrong = await check([...folder(v).args, '--baseline', bad]);
    expect(wrong.code).toBe(1);
    expect(wrong.err).toContain('must hold a list of text keys');
  });
});

describe('the baseline of a workspace', () => {
  // A workspace of the 2 variants, with the same node id in both graphs.
  function workspace() {
    const dir = tmp();
    const graphs = VARIANTS.map((v, i) => {
      const id = ['req', 'safe'][i];
      const profile = join(dir, `${id}-profile.json`);
      writeFileSync(profile, JSON.stringify(v.profile));
      const graph = join(dir, `${id}-graph`);
      mkdirSync(graph);
      [...v.base, v.loose('loose-shared', `Loose ${id}.`)].forEach((n) => writeFileSync(join(graph, `${idOf(n)}.yaml`), stringify(n)));
      return { id, label: id, graph: `${id}-graph`, profile: `${id}-profile.json` };
    });
    const file = join(dir, 'workspace.json');
    writeFileSync(file, JSON.stringify({ title: 'Two graphs', graphs }));
    return { dir, file, baseline: join(dir, 'baseline.json'), graphDir: (id: string) => join(dir, `${id}-graph`) };
  }
  it('puts the graph id into each key and compares each graph on its own', async () => {
    const w = workspace();
    const written = await check(['--workspace', w.file, '--write-baseline', w.baseline]);
    expect(written.code).toBe(0);
    expect(keysOf(w.baseline)).toEqual(['unplaced:req:loose-shared:', 'unplaced:safe:loose-shared:']);
    expect((await check(['--workspace', w.file, '--baseline', w.baseline])).code).toBe(0);
    rmSync(join(w.graphDir('safe'), 'loose-shared.yaml'));
    const fixed = await check(['--workspace', w.file, '--baseline', w.baseline]);
    expect(fixed.code).toBe(0);
    expect(fixed.out).toContain('fixed unplaced:safe:loose-shared:');
    expect(fixed.out).not.toContain('fixed unplaced:req:');
    writeFileSync(join(w.graphDir('safe'), 'again.yaml'), stringify(VARIANTS[1].loose('loose-shared', 'Again.')));
    rmSync(join(w.graphDir('req'), 'loose-shared.yaml'));
    writeFileSync(join(w.graphDir('req'), 'other.yaml'), stringify(VARIANTS[0].loose('loose-other', 'Other.')));
    const moved = await check(['--workspace', w.file, '--baseline', w.baseline]);
    expect(moved.code).toBe(1);
    expect(moved.out).toContain('error req:loose-other:');
    expect(moved.out).not.toContain('error safe:loose-shared');
  });
});

describe.each(VARIANTS)('the baseline of findings that are hard to tell apart with $name', (v) => {
  const withRule = { rules: [v.rule], gates: { fail: ['unplaced', 'unresolved-link', 'refs-kind'] } };

  it('tells 2 bad references in 1 field of 1 node apart', async () => {
    const [a, b] = v.wrong;
    const f = folder(v, [...v.base, v.holder('holder-one', [a])], withRule);
    const written = await check([...f.args, '--write-baseline', f.baseline]);
    expect(written.code).toBe(0);
    expect(keysOf(f.baseline)).toHaveLength(1);
    f.put(v.holder('holder-one', [a, b]));
    const r = await check([...f.args, '--baseline', f.baseline, '--json']);
    const out = JSON.parse(r.out) as { findings: { level: string; gate?: string; key: string }[]; baseline: { known: number } };
    const errors = out.findings.filter((x) => x.level === 'error');
    expect(r.code).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0].gate).toBe('refs-kind');
    expect(errors[0].key).toContain(encodeURIComponent(b));
    expect(out.baseline.known).toBe(1);
    // A reference to a node that does not exist is another violation than a node of the wrong kind.
    f.put(v.holder('holder-one', [a, 'nothing-here']));
    const other = await check([...f.args, '--baseline', f.baseline]);
    expect(other.code).toBe(1);
    expect(other.out).toContain('nothing-here');
  });

  it('reports nothing as fixed when the graph has an error', async () => {
    const f = folder(v, [...v.base, v.loose('loose-a', 'A.'), v.loose('loose-b', 'B.')]);
    await check([...f.args, '--write-baseline', f.baseline]);
    const source = v.profile.source as { id: string; kind: string };
    f.put({ [source.id]: 'x-1', [source.kind]: 'wizard' }, 'bad.yaml');
    const r = await check([...f.args, '--baseline', f.baseline]);
    expect(r.code).toBe(1);
    expect(r.out).not.toContain('fixed');
    expect(r.out).not.toContain('baseline ');
    const json = await check([...f.args, '--baseline', f.baseline, '--json']);
    expect(JSON.parse(json.out).baseline).toBeUndefined();
  });

  it('reports a warning when it writes the baseline, and fails on it with --strict', async () => {
    // Only unplaced is a gate here, so a link to a node that does not exist is a warning.
    const only = { gates: { fail: ['unplaced'] } };
    const f = folder(v, [...v.base, v.loose('loose-a', 'A.'), v.broken('broken-one', ['nope-1'])], only);
    const plain = await check([...f.args, '--write-baseline', f.baseline]);
    expect(plain.code).toBe(0);
    expect(plain.out).toContain('warning');
    const strict = await check([...f.args, '--write-baseline', f.baseline, '--strict']);
    expect(strict.code).toBe(1);
    expect(strict.out).toContain('link(s) name a node that is not in the graph');
    expect(strict.out).toContain('check failed');
    expect(keysOf(f.baseline)).toEqual(['unplaced:loose-a:']);
    const json = JSON.parse((await check([...f.args, '--write-baseline', f.baseline, '--strict', '--json'])).out);
    expect(json.ok).toBe(false);
    expect(json.warnings).toBeGreaterThan(0);
    expect(json.baseline.written).toBe(1);
  });
});

describe('the key of a finding and the text of the file', () => {
  it('encodes each part of a key so that 2 different findings never share a key', () => {
    expect(gateKey('g', undefined, 'a:b', ['c'])).not.toBe(gateKey('g', undefined, 'a', ['b:c']));
    expect(gateKey('g', undefined, 'a', ['b', 'c'])).not.toBe(gateKey('g', undefined, 'a', ['b:c']));
    expect(gateKey('g', 'x:y', 'n', [])).not.toBe(gateKey('g', 'x', 'y:n', []));
    expect(gateKey('g', undefined, 'a%3Ab', [])).not.toBe(gateKey('g', undefined, 'a:b', []));
    expect(gateKey('unplaced', undefined, 'story-a', [])).toBe('unplaced:story-a:');
  });

  it('groups findings of a rule with the id constructor or __proto__ and writes the file in sorted order', () => {
    const found = (gate: string, key: string) => ({ level: 'error' as const, subject: 'n', message: 'm', gate, key });
    const text = baselineText([found('unplaced', 'u2'), found('__proto__', 'p'), found('constructor', 'c'), found('unplaced', 'u1'), found('unplaced', 'u1')]);
    const data = JSON.parse(text) as Record<string, string[]>;
    expect(Object.getOwnPropertyNames(data)).toEqual(['__proto__', 'constructor', 'unplaced']);
    expect(Object.getOwnPropertyDescriptor(data, '__proto__')!.value).toEqual(['p']);
    expect(data.constructor).toEqual(['c']);
    expect(data.unplaced).toEqual(['u1', 'u2']);
    expect(text.indexOf('"__proto__"')).toBeLessThan(text.indexOf('"constructor"'));
    expect(baselineText([])).toBe('{}\n');
  });
});
