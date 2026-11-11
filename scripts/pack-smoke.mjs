// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Proves that the packed public packages work outside the workspace. The script builds, packs every public package,
// installs the tarballs into an empty project in a temporary folder and runs `semspec plugins` there.
// The profile of the project names 2 first-party adapters. Each must load from the installed package, not from the copy inside Semspec.
//
// Usage: node scripts/pack-smoke.mjs [--skip-build]
// Exit code 1 means that a step failed. The message names the step.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicPackages } from './publish-plan.mjs';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));

function step(label, command, args, cwd) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${label} failed (exit ${r.status}).\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// A small profile that an example project could have. The adapters are first-party plugins.
const profile = {
  project: 'Smoke',
  source: { nodes: 'nodes', id: 'id', kind: 'kind' },
  fields: { title: ['title'], statement: ['text'] },
  lifecycle: { field: 'state', fallback: 'active' },
  kinds: [
    { id: 'rule', label: 'Rule', plural: 'rules', role: 'hierarchy', color: { light: '#000000', dark: '#ffffff' }, chips: ['coverage'] },
    { id: 'item', label: 'Item', plural: 'items', role: 'part', color: { light: '#000000', dark: '#ffffff' }, chips: ['verified'] },
    { id: 'test', label: 'Test', plural: 'tests', role: 'check', color: { light: '#000000', dark: '#ffffff' } },
  ],
  edges: { belongs: { labels: ['Of', 'Has'], down: true }, checked: { labels: ['By', 'For'] } },
  parts: [{ kind: 'item', owner: 'rule', field: 'items', id: 'id', text: 'text', edge: 'belongs' }],
  checks: { kind: 'test', field: 'tests', edge: 'checked', typeField: 'type', types: { unit: { key: ['file', 'name'], title: ['name'] } } },
  status: { label: 'Result', field: 'status', values: [{ value: 'verified', label: 'Verified', tone: 'good' }, { value: 'pending', label: 'Pending', tone: 'warn' }, { value: 'failed', label: 'Failed', tone: 'bad' }] },
  evidence: {
    root: '.',
    record: 'evidence/record.json',
    inputs: ['src'],
    adapters: [
      { adapter: 'vitest-json', reports: ['reports'], checkTypes: ['unit'], key: { rule: 'file-name' } },
      { adapter: 'junit', reports: ['reports'], checkTypes: ['unit'], key: { rule: 'file-name' } },
    ],
  },
};

export function packSmoke({ build = true } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'semspec-pack-smoke-'));
  try {
    if (build) step('npm run build', 'npm', ['run', 'build'], repo);
    const tarballs = join(work, 'tarballs');
    mkdirSync(tarballs);
    const packages = publicPackages(repo);
    for (const pkg of packages) step(`npm pack ${pkg.name}`, 'npm', ['pack', '--ignore-scripts', '--pack-destination', tarballs], pkg.dir);
    const files = readdirSync(tarballs).filter((f) => f.endsWith('.tgz')).map((f) => join(tarballs, f));
    if (files.length !== packages.length) throw new Error(`Expected ${packages.length} tarballs, found ${files.length}.`);

    // The project lies outside the repository, so nothing links to the workspace.
    const project = join(work, 'project');
    mkdirSync(project);
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'smoke-project', version: '1.0.0', private: true }));
    writeFileSync(join(project, 'profile.json'), JSON.stringify(profile));
    step('npm install of the tarballs', 'npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...files], project);

    const out = step('semspec plugins', process.execPath, [join(project, 'node_modules', 'semspec', 'bin', 'semspec.js'), 'plugins', '--json', '--profile', join(project, 'profile.json')], project);
    const listed = JSON.parse(out).plugins;
    const names = listed.map((p) => `${p.package}:${p.source}`);
    const expected = ['@semspec/adapter-vitest-json:project', '@semspec/adapter-junit:project'];
    if (JSON.stringify(names) !== JSON.stringify(expected)) throw new Error(`semspec plugins listed ${JSON.stringify(names)}, expected ${JSON.stringify(expected)}.`);
    return { packages: packages.map((p) => `${p.name}@${p.version}`), plugins: names };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = packSmoke({ build: !process.argv.includes('--skip-build') });
    console.log(`Packed and installed ${result.packages.length} packages. semspec plugins loaded: ${result.plugins.join(', ')}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
