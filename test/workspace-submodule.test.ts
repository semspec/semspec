// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of a workspace file in a git repository whose graph or profile lives in the folder of a git submodule.
// Each test makes real git repositories in a temporary folder and runs on 2 profiles with other kind names.
// The git calls use their own configuration. They never read the git setup of the developer.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../packages/cli/src/index';
import { loadWorkspace } from '../packages/cli/src/workspace';
import { cleanGitEnv } from './helpers/git-env';

// Each test makes 2 or 3 git repositories. On a busy machine this takes a few seconds.
vi.setConfig({ testTimeout: 60_000 });

const root = new URL('../', import.meta.url).pathname;
const made: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sub-'));
  made.push(dir);
  return dir;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

// The environment of each git call: no repository variable, an empty global configuration and no system configuration.
let env: NodeJS.ProcessEnv;
beforeAll(() => {
  const empty = join(tmp(), 'gitconfig');
  writeFileSync(empty, '');
  env = cleanGitEnv({ GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1' });
});

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  expect(r.status, `git ${args.join(' ')}: ${r.stderr}`).toBe(0);
  return r.stdout;
}

// A new repository with a local identity and no signing. The files are in `files`: a path and a text, or a folder to copy.
function repository(files: { path: string; text?: string; from?: string }[]): string {
  const dir = tmp();
  git(dir, 'init', '--quiet', '--initial-branch=main');
  git(dir, 'config', 'user.name', 'Test Author');
  git(dir, 'config', 'user.email', 'author@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  for (const f of files) {
    mkdirSync(join(dir, f.path, '..'), { recursive: true });
    if (f.from !== undefined) cpSync(f.from, join(dir, f.path), { recursive: true });
    else writeFileSync(join(dir, f.path), f.text ?? '');
  }
  git(dir, 'add', '--all');
  git(dir, 'commit', '--quiet', '-m', 'Add the files');
  return dir;
}

interface Variant {
  name: string;
  folder: string;
  // The id of a node that the graph has.
  node: string;
}

const VARIANTS: Variant[] = [
  { name: 'the product profile', folder: 'product', node: 'epic-checkout' },
  { name: 'the safety profile', folder: 'safety', node: 'g-safe-operation' },
];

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

// An outer repository with a submodule folder `deps/reqs`. The submodule repository holds the files of `parts`, under their own names.
function outer(v: Variant, parts: 'both' | 'graph') {
  const fixture = join(root, 'fixtures', v.folder);
  const inner = repository([{ path: 'graph', from: join(fixture, 'yaml') }, ...(parts === 'both' ? [{ path: 'profile.json', from: join(fixture, 'profile.json') }] : [])]);
  const dir = repository([{ path: 'README.md', text: 'Outer repository.\n' }, ...(parts === 'graph' ? [{ path: 'profile.json', from: join(fixture, 'profile.json') }] : [])]);
  git(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', inner, 'deps/reqs');
  const entry = { id: 'sub', label: 'In a submodule', graph: 'deps/reqs/graph', profile: parts === 'both' ? 'deps/reqs/profile.json' : 'profile.json' };
  writeFileSync(join(dir, 'workspace.json'), JSON.stringify({ title: 'Outer', graphs: [entry] }));
  git(dir, 'add', 'workspace.json');
  git(dir, 'commit', '--quiet', '-m', 'Add the submodule and the workspace file');
  return { dir, inner, workspace: join(dir, 'workspace.json') };
}

describe.each(VARIANTS)('a workspace with a git submodule and $name', (v) => {
  it('loads a graph and a profile that live in the folder of a submodule and passes the check', async () => {
    const o = outer(v, 'both');
    // The folder of a submodule has a .git file, not a folder.
    expect(existsSync(join(o.dir, 'deps', 'reqs', '.git'))).toBe(true);
    const loaded = loadWorkspace(o.workspace);
    expect(loaded.data.graphs.map((g) => g.id)).toEqual(['sub']);
    expect(loaded.data.graphs[0].model.nodes.map((n) => n.id)).toContain(v.node);
    const r = await check(['--workspace', o.workspace, '--strict']);
    expect(r.out).toBe('check passed: 0 errors, 0 warnings');
    expect(r.code).toBe(0);
  });

  it('loads a graph in a submodule with a profile of the outer repository', async () => {
    const o = outer(v, 'graph');
    const r = await check(['--workspace', o.workspace]);
    expect(r.code).toBe(0);
    expect(loadWorkspace(o.workspace).data.graphs[0].model.nodes.map((n) => n.id)).toContain(v.node);
  });

  it('limits the check to a changed file of the submodule with --changed', async () => {
    const o = outer(v, 'both');
    const file = join(o.dir, 'deps', 'reqs', 'profile.json');
    const r = await check(['--workspace', o.workspace, '--changed', file]);
    expect(r.code).toBe(0);
    expect(r.out).toBe('check passed: 0 errors, 0 warnings');
  });

  it('names the missing profile file when the submodule is not checked out', async () => {
    const o = outer(v, 'both');
    const clone = tmp();
    // A clone without --recursive has an empty folder for the submodule.
    git(clone, 'clone', '--quiet', o.dir, 'copy');
    const r = await check(['--workspace', join(clone, 'copy', 'workspace.json')]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(join('copy', 'deps', 'reqs', 'profile.json'));
    expect(r.out).toContain('Cannot read the profile');
  });
});
