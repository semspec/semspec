// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the command semspec init: the starter files, the safety of existing files and the check of the written files.
// The test of the default folder and the test of the pack run the built command line tool and npm, so they need `npm run build`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildModel, kindSchemas } from '@semspec/core';
import { run } from '../packages/cli/src/index';
import { loadInputs, loadProfile } from '../packages/cli/src/inputs';

const root = new URL('../', import.meta.url).pathname;
const made: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'init-'));
  made.push(dir);
  return dir;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function command(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const code = await run(args);
    return { code, out: log.mock.calls.map((c) => c.join(' ')).join('\n'), err: error.mock.calls.map((c) => c.join(' ')).join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

// Every file under a folder, relative to it, sorted.
const filesUnder = (folder: string, prefix = ''): string[] =>
  readdirSync(folder, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? filesUnder(join(folder, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]))
    .sort();

const paths = (dir: string) => ({ profile: join(dir, 'requirements', 'profile.yaml'), graph: join(dir, 'requirements', 'graph'), schemas: join(dir, 'requirements', 'schemas') });

describe('semspec init', () => {
  it('writes a profile, a graph folder with 1 example node of each kind and the schema of each kind', async () => {
    const dir = tmp();
    const r = await command(['init', '--dir', dir]);
    expect(r.code).toBe(0);
    const p = paths(dir);
    const { graph, profile } = loadInputs(p.graph, p.profile);
    const model = buildModel(graph, profile);
    // Each kind of the profile has at least 1 node. A condition and a test sit inside the requirement.
    const kinds = profile.kinds.map((k) => k.id);
    expect(kinds.length).toBeGreaterThanOrEqual(7);
    for (const kind of kinds) expect(model.nodes.filter((n) => n.kind === kind).length, `a node of the kind ${kind}`).toBeGreaterThan(0);
    for (const kind of ['product', 'feature', 'capability', 'requirement', 'decision', 'condition', 'test']) expect(kinds).toContain(kind);
    // The graph folder holds 1 file for each node of a kind with a file.
    expect(filesUnder(p.graph)).toEqual(['capability/cap-query.yaml', 'decision/dec-plain-words.yaml', 'feature/feat-search.yaml', 'product/prd-notes.yaml', 'requirement/req-search-words.yaml']);
    // The schemas are the output of semspec schema for the profile.
    expect(filesUnder(p.schemas)).toEqual(kinds.map((k) => `${k}.schema.json`).sort());
    for (const [kind, schema] of Object.entries(kindSchemas(loadProfile(p.profile)))) expect(JSON.parse(readFileSync(join(p.schemas, `${kind}.schema.json`), 'utf8'))).toEqual(schema);
    // A requirement has acceptance conditions with a test link.
    const requirement = model.nodes.find((n) => n.kind === 'requirement')!;
    expect(model.nodes.filter((n) => n.kind === 'condition' && n.parents.includes(requirement.id)).length).toBeGreaterThanOrEqual(2);
  });

  it('lists each file that it writes', async () => {
    const dir = tmp();
    const r = await command(['init', '--dir', dir]);
    const listed = r.out.split('\n').filter((l) => l.startsWith('wrote ')).map((l) => l.slice('wrote '.length));
    const onDisk = filesUnder(dir).map((f) => join(dir, f));
    expect(listed.slice().sort()).toEqual(onDisk.sort());
    expect(r.out).toContain(`${onDisk.length} files written.`);
  });

  it('passes semspec check at once, also with --strict', async () => {
    const dir = tmp();
    await command(['init', '--dir', dir]);
    const p = paths(dir);
    const r = await command(['check', '--graph', p.graph, '--profile', p.profile, '--strict']);
    expect(r.out).toBe('check passed: 0 errors, 0 warnings');
    expect(r.code).toBe(0);
    const missing = await command(['deliverables', '--graph', p.graph, '--profile', p.profile]);
    // The condition with no test is the only gap. It does not fail the check, because the gates of the starter do not list missing-deliverable.
    expect(missing.out).toContain('has the part "req-search-words#no-match" with no check');
    expect(missing.out).toContain('1 missing deliverable(s) in 1 of 1 node(s).');
  });

  it('writes no file when a file exists already, names it and keeps it as it is', async () => {
    const dir = tmp();
    const p = paths(dir);
    mkdirSync(p.graph, { recursive: true });
    writeFileSync(p.profile, 'my: profile\n');
    mkdirSync(join(p.graph, 'product'));
    writeFileSync(join(p.graph, 'product', 'prd-notes.yaml'), 'id: mine\n');
    const before = filesUnder(dir);
    const r = await command(['init', '--dir', dir]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('Nothing was written.');
    expect(r.err).toContain(p.profile);
    expect(r.err).toContain(join(p.graph, 'product', 'prd-notes.yaml'));
    expect(r.err).not.toContain('cap-query.yaml');
    expect(r.out).toBe('');
    expect(filesUnder(dir)).toEqual(before);
    expect(readFileSync(p.profile, 'utf8')).toBe('my: profile\n');
    expect(readFileSync(join(p.graph, 'product', 'prd-notes.yaml'), 'utf8')).toBe('id: mine\n');
  });

  it('names a file that blocks a folder of the starter, and writes nothing', async () => {
    const dir = tmp();
    mkdirSync(join(dir, 'requirements'));
    writeFileSync(join(dir, 'requirements', 'graph'), 'a file where the graph folder goes\n');
    const r = await command(['init', '--dir', dir]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(join(dir, 'requirements', 'graph'));
    expect(filesUnder(dir)).toEqual(['requirements/graph']);
  });

  it('writes into the folder of --dir that does not exist yet, and refuses a wrong use', async () => {
    const dir = join(tmp(), 'a', 'b');
    expect((await command(['init', '--dir', dir])).code).toBe(0);
    expect(existsSync(paths(dir).profile)).toBe(true);
    for (const args of [['init', '--dir'], ['init', '--other'], ['init', 'folder']]) {
      const r = await command(args);
      expect(r.code, args.join(' ')).toBe(2);
      expect(r.err).toContain('semspec init [--dir <folder>]');
    }
  });

  it('writes into the current folder without --dir, with the built command line tool', () => {
    const dir = tmp();
    const r = spawnSync('node', [join(root, 'bin', 'semspec.js'), 'init'], { cwd: dir, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(join(dir, 'requirements', 'profile.yaml'))).toBe(true);
    const check = spawnSync('node', [join(root, 'bin', 'semspec.js'), 'check', '--graph', 'requirements/graph', '--profile', 'requirements/profile.yaml'], { cwd: dir, encoding: 'utf8' });
    expect(check.stdout.trim()).toBe('check passed: 0 errors, 0 warnings');
  });

  it('ships the starter files in the package', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { files: string[] };
    expect(pkg.files).toContain('packages/cli/starter');
    const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    // npm 10 runs the script prepare of the root package even with --ignore-scripts, and the build writes to stdout before the JSON.
    // The JSON starts at the first line that is only "[".
    const files: string[] = JSON.parse(r.stdout.slice(r.stdout.search(/^\[$/m)))[0].files.map((f: { path: string }) => f.path);
    for (const f of filesUnder(join(root, 'packages', 'cli', 'starter'))) expect(files, f).toContain(`packages/cli/starter/${f}`);
  }, 120_000);
});
