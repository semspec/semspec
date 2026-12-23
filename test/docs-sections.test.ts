// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the generated sections of the docs (scripts/docs-sections.mjs). The section of the adapters reads the build output,
// so run `npm run build` first.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
// @ts-expect-error The scripts are plain ES modules without types.
import { renderAdapters, renderPackages } from '../scripts/docs-sections.mjs';
// @ts-expect-error The scripts are plain ES modules without types.
import { publicPackages } from '../scripts/publish-plan.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const script = join(repo, 'scripts/docs-sections.mjs');
const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

const section = (doc: string, name: string) => new RegExp(`<!-- generated:${name} -->\\n.*do not edit.*\\n\\n([\\s\\S]*?)\\n\\n<!-- generated:end -->`).exec(readFileSync(join(repo, doc), 'utf8'))?.[1];

// A repository with an invented adapter and 2 docs with empty sections.
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'semspec-docs-sections-'));
  temps.push(dir);
  const write = (path: string, content: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), content); };
  write('package.json', JSON.stringify({ name: 'fixture-root', version: '1.0.0' }));
  write('packages/adapters/lines/package.json', JSON.stringify({ name: '@fixture/adapter-lines', version: '1.0.0', type: 'module', semspec: { reads: 'Line | reports' } }));
  write('packages/adapters/lines/dist/index.js', "export const plugin = { manifest: { formats: ['.txt'], keyParts: ['file', 'name'] } };\n");
  write('docs/guide/releasing.md', 'Before.\n\n<!-- generated:packages -->\n<!-- generated:end -->\n\nAfter.\n');
  write('docs/guide/plugins.md', '<!-- generated:adapters -->\nOld line.\n<!-- generated:end -->\n');
  return dir;
}
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

describe('the generated sections of the docs', () => {
  it('lists the public packages in the release guide in the order of the publish plan', () => {
    const expected = (publicPackages(repo) as { name: string }[]).map((p) => `- \`${p.name}\``).join('\n');
    expect(renderPackages(repo)).toBe(expected);
    expect(section('docs/guide/releasing.md', 'packages')).toBe(expected);
  });

  it('lists each first-party adapter in the plugins guide with its short name, package, text, formats and key rules', async () => {
    const table = (await renderAdapters(repo)) as string;
    expect(section('docs/guide/plugins.md', 'adapters')).toBe(table);
    const folders = readdirSync(join(repo, 'packages/adapters')).sort();
    expect(table.split('\n').slice(2).map((row) => row.split('`')[1])).toEqual(folders);
    expect(await renderAdapters(fixture())).toContain('| `lines` | `@fixture/adapter-lines` | Line \\| reports | `.txt` | `file-name` |');
  });

  it('writes the sections and keeps every other line', () => {
    const dir = fixture();
    expect(run(dir).status).toBe(0);
    const guide = readFileSync(join(dir, 'docs/guide/releasing.md'), 'utf8');
    expect(guide).toMatch(/^Before\.\n\n<!-- generated:packages -->\n<!-- .*do not edit.* -->\n\n- `@fixture\/adapter-lines`\n- `fixture-root`\n\n<!-- generated:end -->\n\nAfter\.\n$/);
    expect(readFileSync(join(dir, 'docs/guide/plugins.md'), 'utf8')).not.toContain('Old line.');
    const again = run('--check', dir);
    expect(again.status, again.stderr).toBe(0);
  });

  it('writes and checks a doc with CRLF line endings, and keeps its line endings', () => {
    const dir = fixture();
    const files = ['docs/guide/releasing.md', 'docs/guide/plugins.md'].map((f) => join(dir, f));
    for (const f of files) writeFileSync(f, readFileSync(f, 'utf8').replaceAll('\n', '\r\n'));
    const stale = run('--check', dir);
    expect(stale.stderr).toContain('the generated section adapters is stale');
    const written = run(dir);
    expect(written.status, written.stderr).toBe(0);
    for (const f of files) expect(readFileSync(f, 'utf8').replaceAll('\r\n', ''), f).not.toMatch(/[\r\n]/);
    const again = run('--check', dir);
    expect(again.status, again.stderr).toBe(0);
  });

  it('fails the check on a stale section, names the doc and the section and writes nothing', () => {
    const dir = fixture();
    const before = readFileSync(join(dir, 'docs/guide/plugins.md'), 'utf8');
    const r = run('--check', dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('docs/guide/plugins.md: the generated section adapters is stale');
    expect(r.stderr).toContain('docs/guide/releasing.md: the generated section packages is stale');
    expect(readFileSync(join(dir, 'docs/guide/plugins.md'), 'utf8')).toBe(before);
  });

  it('fails when a doc has no markers for a section, and names the doc and the section', () => {
    const dir = fixture();
    writeFileSync(join(dir, 'docs/guide/releasing.md'), 'No markers.\n');
    const r = run('--check', dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('docs/guide/releasing.md has no start marker and end marker for the section packages');
  });

  it('runs the check of the sections in the check job after the build', () => {
    const check = parse(readFileSync(join(repo, '.github/workflows/check.yml'), 'utf8')) as { jobs: { check: { steps: { run?: string }[] } } };
    const runs = check.jobs.check.steps.map((s) => s.run ?? '');
    expect(runs.indexOf('node scripts/docs-sections.mjs --check')).toBeGreaterThan(runs.indexOf('npm run build'));
  });

  it('has no hand-written number of packages or adapters in the docs and the READMEs', () => {
    const markdown = (dir: string): string[] => readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? markdown(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : []));
    const packageReadmes = ['packages', 'packages/adapters'].flatMap((base) => readdirSync(join(repo, base)).map((name) => join(base, name, 'README.md'))).filter((f) => existsSync(join(repo, f)));
    // The requirements document is generated from the graph.
    const files = [...markdown('docs').filter((f) => f !== join('docs', 'reference', 'requirements.md')), 'README.md', 'CONTRIBUTING.md', ...packageReadmes];
    const count = /\b(\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) ([\w-]+ )?(packages|adapters)\b/i;
    expect('each of the 9 packages').toMatch(count);
    expect('Semspec contains 7 adapters').toMatch(count);
    expect('It ships seven first-party adapters').toMatch(count);
    // This sentence is about 2 answers to 1 check type. It does not count the packages of the repository.
    const allowed = 'When two adapters answer the same check type';
    for (const file of files) expect(readFileSync(join(repo, file), 'utf8').replace(allowed, ''), file).not.toMatch(count);
  });
});
