// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the guide for plugin authors. The example plugin in the guide must work as written: the test writes its files to a
// project, runs its own test with node, and loads it through the plugin loader. The project lies below node_modules of the
// repository, so the package @semspec/plugin-api (built by `npm run build`) resolves.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadPlugin } from '../packages/cli/src/plugins';

const repo = new URL('../', import.meta.url).pathname;
const guide = readFileSync(join(repo, 'docs', 'guide', 'plugins.md'), 'utf8');
const api = JSON.parse(readFileSync(join(repo, 'packages', 'plugin-api', 'package.json'), 'utf8'));

// The files of the example: a line "File `name`:" and the fenced block after it.
const files = Object.fromEntries([...guide.matchAll(/^File `([^`]+)`:\n\n```\w*\n([\s\S]*?)```/gm)].map((m) => [m[1], m[2]]));

const temps: string[] = [];
afterAll(() => { temps.forEach((t) => rmSync(t, { recursive: true, force: true })); });

describe('the guide for plugin authors', () => {
  it('has the front matter of a guide that documents the requirement and the capability', () => {
    const head = /^---\n([\s\S]*?)\n---\n/.exec(guide)![1];
    expect(head).toMatch(/^id: plugins$/m);
    expect(head).toMatch(/^kind: guide$/m);
    expect(head).toMatch(/^documents: \[req-plugin-packages, cap-plugins\]$/m);
  });

  it('shows the files package.json, index.js and index.test.js of a complete example', () => {
    expect(Object.keys(files)).toEqual(['package.json', 'index.js', 'index.test.js']);
    expect(JSON.parse(files['package.json']).dependencies).toEqual({ '@semspec/plugin-api': api.version });
  });

  it('runs the test of the example plugin with the conformance kit', () => {
    mkdirSync(join(repo, 'node_modules', '.cache'), { recursive: true });
    const project = mkdtempSync(join(repo, 'node_modules', '.cache', 'guide-'));
    temps.push(project);
    const folder = join(project, 'node_modules', 'semspec-adapter-lines');
    mkdirSync(folder, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const result = spawnSync(process.execPath, ['--test'], { cwd: folder, encoding: 'utf8' });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    // The profile names the plugin by its short name.
    const loaded = loadPlugin('lines', project);
    expect(loaded).toMatchObject({ package: 'semspec-adapter-lines', version: '1.0.0', source: 'project' });
    expect(loaded.plugin.manifest).toMatchObject({ port: 'evidence', formats: ['.txt'] });
  });
});
