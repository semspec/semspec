// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the plugin loader and of the command plugins. A project is a temporary folder. Its plugins are small modules in its node_modules.
// The plugin format "lines" is invented: each line of a report is `<file> <name> <outcome>`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@semspec/core';
import { run } from '../packages/cli/src/index';
import { loadInputs } from '../packages/cli/src/inputs';
import { validateProfile } from '../packages/cli/src/validate';
import { mcpLoader } from '../packages/cli/src/mcp';
import { candidatesOf, loadPlugin, pluginsOf } from '../packages/cli/src/plugins';
import { beginTestRecord, collectTestRecord } from '../packages/cli/src/test-record';

const repo = new URL('../', import.meta.url).pathname;
const versionOf = (folder: string): string => JSON.parse(readFileSync(join(repo, 'packages', folder, 'package.json'), 'utf8')).version;
const dirs: string[] = [];
afterEach(() => { dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })); vi.restoreAllMocks(); });

const write = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const temp = () => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'semspec-plugins-'))); dirs.push(dir); return dir; };

// The source of a plugin module. `tag` shows which package a test loaded. `apiVersion` is the version in the manifest.
const pluginSource = (tag: string, apiVersion = '1.0.0') => `export default {
  manifest: { name: '${tag}', port: 'evidence', apiVersion: '${apiVersion}', formats: ['.txt'], keyParts: ['file', 'name'] },
  adapter: { id: '${tag}', read(text, options) {
    const results = text.split('\\n').filter(Boolean).map((line) => { const [file, name, outcome] = line.split(' '); return { key: { file, name }, outcome }; });
    return { results, run: { tool: '${tag}', source: options.source }, warnings: [] };
  } },
};
`;

// Installs a package in node_modules of the project. `exportsField` shows how the package exports its entry.
function install(dir: string, name: string, tag = name, options: { version?: string; apiVersion?: string; exportsField?: unknown; source?: string } = {}) {
  const folder = join(dir, 'node_modules', name);
  const exportsField = 'exportsField' in options ? options.exportsField : { '.': { import: './index.js' } };
  write(join(folder, 'package.json'), JSON.stringify({ name, version: options.version ?? '2.5.0', type: 'module', ...(exportsField === undefined ? { main: './index.js' } : { exports: exportsField }) }));
  write(join(folder, 'index.js'), options.source ?? pluginSource(tag, options.apiVersion));
}

// A project with 1 rule, 1 condition and 1 check. The profile names the adapter `adapter`.
function project(adapter: string) {
  const dir = temp();
  const profile: Profile = {
    project: 'Example', source: { nodes: 'nodes', id: 'id', kind: 'kind' }, fields: { title: ['title'], statement: ['text'] }, lifecycle: { field: 'state', fallback: 'active' },
    kinds: [
      { id: 'rule', label: 'Rule', plural: 'rules', role: 'hierarchy', color: { light: '#000', dark: '#fff' }, chips: ['coverage'] },
      { id: 'item', label: 'Item', plural: 'items', role: 'part', color: { light: '#000', dark: '#fff' }, chips: ['verified'] },
      { id: 'test', label: 'Test', plural: 'tests', role: 'check', color: { light: '#000', dark: '#fff' } },
    ],
    edges: { belongs: { labels: ['Of', 'Has'], down: true }, checked: { labels: ['By', 'For'] } },
    parts: [{ kind: 'item', owner: 'rule', field: 'items', id: 'id', text: 'text', edge: 'belongs' }],
    checks: { kind: 'test', field: 'tests', edge: 'checked', typeField: 'type', types: { unit: { key: ['file', 'name'], title: ['name'] } } },
    status: { label: 'Result', field: 'status', values: [{ value: 'verified', label: 'Verified', tone: 'good' }, { value: 'pending', label: 'Pending', tone: 'warn' }, { value: 'failed', label: 'Failed', tone: 'bad' }] },
    evidence: { root: '.', record: 'evidence/record.json', inputs: ['src', 'graph.json'], adapters: [{ adapter, reports: ['reports'], key: { rule: 'file-name' } }] },
  };
  const graph = { nodes: [{ id: 'r1', kind: 'rule', title: 'A rule', items: [{ id: 'one', text: 'One.', status: 'pending', tests: [{ type: 'unit', file: 'a.test', name: 'adds' }] }] }] };
  const profilePath = join(dir, 'profile.json');
  const graphPath = join(dir, 'graph.json');
  write(profilePath, JSON.stringify(profile));
  write(graphPath, JSON.stringify(graph));
  write(join(dir, 'src', 'a.ts'), 'export {};');
  return { dir, profile, profilePath, graphPath };
}

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
  vi.spyOn(console, 'error').mockImplementation((...a) => { err.push(a.join(' ')); });
  return { out, err };
}

describe('Plugin resolution', () => {
  it('looks for @semspec/adapter-<name>, then semspec-adapter-<name>, for a short name', () => {
    expect(candidatesOf('lines')).toEqual(['@semspec/adapter-lines', 'semspec-adapter-lines']);
    expect(candidatesOf('@acme/semspec-adapter-lines')).toEqual(['@acme/semspec-adapter-lines']);
    expect(candidatesOf('semspec-adapter-lines')).toEqual(['semspec-adapter-lines']);
  });

  it('loads the package @semspec/adapter-<name> from the packages that the project installed', () => {
    const { dir } = project('lines');
    install(dir, '@semspec/adapter-lines', 'scoped');
    const loaded = loadPlugin('lines', dir);
    expect(loaded).toMatchObject({ name: 'lines', package: '@semspec/adapter-lines', version: '2.5.0', source: 'project' });
    expect(loaded.plugin.manifest.name).toBe('scoped');
  });

  it('prefers the scoped package over the package semspec-adapter-<name> and falls back to the second', () => {
    const { dir } = project('lines');
    install(dir, 'semspec-adapter-lines', 'plain');
    expect(loadPlugin('lines', dir)).toMatchObject({ package: 'semspec-adapter-lines', source: 'project' });
    install(dir, '@semspec/adapter-lines', 'scoped');
    expect(loadPlugin('lines', dir)).toMatchObject({ package: '@semspec/adapter-lines' });
  });

  it('loads a package by its full package name', () => {
    const { dir } = project('lines');
    install(dir, '@acme/semspec-adapter-lines', 'acme');
    expect(loadPlugin('@acme/semspec-adapter-lines', dir)).toMatchObject({ package: '@acme/semspec-adapter-lines', source: 'project' });
  });

  it('finds a package in a node_modules folder above the folder of the profile', () => {
    const { dir } = project('lines');
    install(dir, 'semspec-adapter-lines', 'plain');
    const inner = join(dir, 'config', 'deep');
    mkdirSync(inner, { recursive: true });
    expect(loadPlugin('lines', inner).package).toBe('semspec-adapter-lines');
  });

  it('loads a package that exports only the condition import, or only a main file', () => {
    const { dir } = project('lines');
    install(dir, 'semspec-adapter-esm', 'esm', { exportsField: { '.': { types: './x.d.ts', import: './index.js' } } });
    install(dir, 'semspec-adapter-main', 'main', { exportsField: undefined });
    expect(loadPlugin('esm', dir).plugin.manifest.name).toBe('esm');
    expect(loadPlugin('main', dir).plugin.manifest.name).toBe('main');
  });

  it('lets a package of the project win over the first-party adapter of the same name', () => {
    const { dir } = project('junit');
    install(dir, '@semspec/adapter-junit', 'project-junit');
    expect(loadPlugin('junit', dir)).toMatchObject({ source: 'project', version: '2.5.0' });
  });

  it('falls back to the first-party adapters that Semspec contains', () => {
    const { dir } = project('junit');
    for (const [name, pkg, formats, folder] of [['junit', '@semspec/adapter-junit', ['.xml'], 'adapters/junit'], ['vitest-json', '@semspec/adapter-vitest-json', ['.json'], 'adapters/vitest-json'], ['jest-json', '@semspec/adapter-jest-json', ['.json'], 'adapters/jest-json'], ['playwright-json', '@semspec/adapter-playwright-json', ['.json'], 'adapters/playwright-json'], ['node-test', '@semspec/adapter-node-test', ['.tap', '.txt'], 'adapters/node-test'], ['go-test-json', '@semspec/adapter-go-test-json', ['.json', '.jsonl', '.ndjson'], 'adapters/go-test-json'], ['trx', '@semspec/adapter-trx', ['.trx'], 'adapters/trx'], ['@semspec/adapter-junit', '@semspec/adapter-junit', ['.xml'], 'adapters/junit']] as const) {
      const loaded = loadPlugin(name, dir);
      expect(loaded).toMatchObject({ package: pkg, source: 'bundled', version: versionOf(folder) });
      expect(loaded.plugin.manifest.formats).toEqual(formats);
    }
  });

  it('loads a local module by a path relative to the profile', () => {
    const { dir } = project('./plugins/lines.mjs');
    write(join(dir, 'plugins', 'lines.mjs'), pluginSource('local'));
    expect(loadPlugin('./plugins/lines.mjs', dir)).toMatchObject({ package: './plugins/lines.mjs', source: 'file', version: undefined });
    expect(() => loadPlugin('./plugins/none.mjs', dir)).toThrow(/does not exist/);
  });

  it('names the plugin and the packages it tried when the plugin is not installed', () => {
    const { dir } = project('lines');
    expect(() => loadPlugin('lines', dir)).toThrow(/"lines" is not installed.*@semspec\/adapter-lines, then semspec-adapter-lines.*never installs/);
    expect(() => loadPlugin('@acme/semspec-adapter-lines', dir)).toThrow(/@acme\/semspec-adapter-lines/);
  });

  it('creates no file and no folder when the plugin is not installed', () => {
    const { dir } = project('lines');
    const before = readdirSync(dir, { recursive: true }).sort();
    expect(() => loadPlugin('lines', dir)).toThrow();
    expect(pluginsOf(project('lines').profile, dir)[0].error).toBeDefined();
    expect(readdirSync(dir, { recursive: true }).sort()).toEqual(before);
  });

  it('names the plugin and both versions when the plugin needs another major API version', () => {
    const { dir } = project('lines');
    install(dir, 'semspec-adapter-lines', 'lines', { apiVersion: '2.0.0' });
    expect(() => loadPlugin('lines', dir)).toThrow(/"semspec-adapter-lines" needs plugin API 2\.0\.0 but Semspec has plugin API 1\.0\.0/);
  });

  it('names the plugin when the manifest or the module is not valid', () => {
    const { dir } = project('lines');
    install(dir, 'semspec-adapter-lines', 'lines', { source: "export default { manifest: { name: 'x' } };" });
    expect(() => loadPlugin('lines', dir)).toThrow(/"semspec-adapter-lines" is not valid.*port.*apiVersion.*formats.*keyParts.*no adapter/);
    install(dir, 'semspec-adapter-broken', 'broken', { source: 'throw new Error("boom");' });
    expect(() => loadPlugin('broken', dir)).toThrow(/"semspec-adapter-broken" does not load: boom/);
  });
});

describe('Plugins in the evidence flow', () => {
  it('reads a report with a plugin of the project and joins the results to the checks', () => {
    const f = project('lines');
    install(f.dir, 'semspec-adapter-lines', 'lines');
    const profile = { ...f.profile, evidence: { ...f.profile.evidence!, adapters: [{ adapter: 'lines', reports: ['reports'], key: { rule: 'file-name' as const } }] } };
    write(f.profilePath, JSON.stringify(profile));
    beginTestRecord(profile, f.profilePath);
    const report = join(f.dir, 'reports', 'a.txt');
    write(report, 'a.test adds passed\n');
    const later = new Date(Date.now() + 1000);
    utimesSync(report, later, later);
    expect(collectTestRecord(profile, f.profilePath).results[0]).toEqual([{ key: { file: 'a.test', name: 'adds' }, outcome: 'passed' }]);
    const loaded = loadInputs(f.graphPath, f.profilePath);
    expect(loaded.warnings).toEqual([]);
    expect(JSON.stringify(loaded.graph)).toContain('"derivedStatus":"verified"');
  });

  it('gives an error in check for a plugin that the project has not installed', async () => {
    const f = project('lines');
    const { out, err } = capture();
    expect(await run(['check', '--graph', f.graphPath, '--profile', f.profilePath])).toBe(1);
    expect([...out, ...err].join('\n')).toMatch(/"lines" is not installed.*@semspec\/adapter-lines, then semspec-adapter-lines/);
  });

  it('gives an error in check for a plugin with another major API version', async () => {
    const f = project('lines');
    install(f.dir, 'semspec-adapter-lines', 'lines', { apiVersion: '3.1.0' });
    const { out, err } = capture();
    expect(await run(['check', '--graph', f.graphPath, '--profile', f.profilePath])).toBe(1);
    expect([...out, ...err].join('\n')).toMatch(/semspec-adapter-lines.*3\.1\.0.*1\.0\.0/);
  });

  it('gives a warning, not an error, for a plugin that is not installed in the loader of the MCP server', () => {
    const f = project('lines');
    const loaded = mcpLoader({ graph: f.graphPath, profile: f.profilePath })();
    expect(loaded.warnings.join('\n')).toMatch(/The test evidence cannot load: .*"lines" is not installed/);
    expect(loaded.graphs).toHaveLength(1);
  });

  it('gives a warning, not an error, for a plugin that is not installed when the evidence errors are warnings', () => {
    const f = project('lines');
    expect(() => loadInputs(f.graphPath, f.profilePath)).toThrow(/not installed/);
    const loaded = loadInputs(f.graphPath, f.profilePath, [], { evidenceErrors: 'warn' });
    expect(loaded.warnings.join('\n')).toMatch(/The test evidence cannot load: .*"lines" is not installed.*Every condition is not-run/);
    expect(JSON.stringify(loaded.graph)).toContain('"derivedStatus":"pending"');
  });
});

describe('The command plugins', () => {
  it('lists the package, the version, the port and the API version of each plugin', async () => {
    const f = project('lines');
    install(f.dir, 'semspec-adapter-lines', 'lines');
    const { out } = capture();
    expect(await run(['plugins', '--profile', f.profilePath])).toBe(0);
    expect(out.join('\n')).toBe('Plugin API 1.0.0\nlines  semspec-adapter-lines@2.5.0  port evidence  API 1.0.0  formats .txt  (project)');
  });

  it('prints a list in JSON with the option --json', async () => {
    const f = project('lines');
    install(f.dir, 'semspec-adapter-lines', 'lines');
    const { out } = capture();
    expect(await run(['plugins', '--profile', f.profilePath, '--json'])).toBe(0);
    expect(JSON.parse(out[0])).toEqual({ plugins: [{ name: 'lines', package: 'semspec-adapter-lines', version: '2.5.0', port: 'evidence', apiVersion: '1.0.0', formats: ['.txt'], source: 'project' }] });
  });

  it('reads the option --json before the option --profile', async () => {
    const f = project('lines');
    install(f.dir, 'semspec-adapter-lines', 'lines');
    const { out } = capture();
    expect(await run(['plugins', '--json', '--profile', f.profilePath])).toBe(0);
    expect(JSON.parse(out[0]).plugins).toHaveLength(1);
  });

  it('lists a plugin that does not resolve and exits with 1', async () => {
    const f = project('lines');
    const { out } = capture();
    expect(await run(['plugins', '--profile', f.profilePath])).toBe(1);
    expect(out.join('\n')).toMatch(/lines {2}NOT RESOLVED {2}The evidence adapter "lines" is not installed/);
    out.length = 0;
    expect(await run(['plugins', '--profile', f.profilePath, '--json'])).toBe(1);
    expect(JSON.parse(out[0]).plugins[0]).toMatchObject({ name: 'lines', tried: ['@semspec/adapter-lines', 'semspec-adapter-lines'] });
  });

  it('lists the first-party adapters of a profile with the key verification', () => {
    const f = project('junit');
    const verification = { root: '.', record: 'evidence/record.json', inputs: ['src'], classField: 'class', methodField: 'method' };
    expect(pluginsOf({ ...f.profile, evidence: undefined, verification }, f.dir)).toEqual([
      { name: 'junit', package: '@semspec/adapter-junit', version: versionOf('adapters/junit'), port: 'evidence', apiVersion: '1.0.0', formats: ['.xml'], source: 'bundled' },
    ]);
  });

  it('needs the option --profile', async () => {
    const { err } = capture();
    expect(await run(['plugins'])).toBe(1);
    expect(err.join('\n')).toMatch(/plugins --profile/);
  });

  it('runs from the built command line tool in a folder with no installed packages', () => {
    const f = project('vitest-json');
    const result = spawnSync(process.execPath, [join(repo, 'bin', 'semspec.js'), 'plugins', '--profile', f.profilePath, '--json'], { cwd: f.dir, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).plugins).toEqual([expect.objectContaining({ package: '@semspec/adapter-vitest-json', source: 'bundled', apiVersion: '1.0.0' })]);
  });
});

describe('the key parts of a plugin', () => {
  const withRule = (f: ReturnType<typeof project>, adapter: string, rule: 'class-method' | 'file-name' | 'file-titlepath') =>
    ({ ...f.profile, evidence: { ...f.profile.evidence!, adapters: [{ adapter, reports: ['reports'], key: { rule } }] } });

  it('refuses a key rule that reads a part that the plugin does not give, for each plugin alike', () => {
    for (const adapter of ['vitest-json', 'jest-json', 'playwright-json', 'node-test']) {
      const f = project(adapter);
      const problems = validateProfile(withRule(f, adapter, 'class-method'), undefined, f.dir);
      expect(problems, adapter).toHaveLength(1);
      expect(problems[0]).toMatch(new RegExp(`key rule class-method reads "class" and "method", which the plugin "${adapter}" does not give.*Use the key rule file-name or file-titlepath`));
    }
    const trx = project('trx');
    expect(validateProfile(withRule(trx, 'trx', 'class-method'), undefined, trx.dir)).toEqual([]);
    expect(validateProfile(withRule(trx, 'trx', 'file-name'), undefined, trx.dir)[0]).toMatch(/key rule file-name reads "file", which the plugin "trx" does not give.*Use the key rule class-method\./);
    const f = project('lines');
    install(f.dir, 'semspec-adapter-lines', 'lines');
    expect(validateProfile(withRule(f, 'lines', 'file-titlepath'), undefined, f.dir)[0]).toMatch(/reads "titlePath", which the plugin "lines" does not give.*Use the key rule file-name\./);
    expect(validateProfile(withRule(f, 'lines', 'file-name'), undefined, f.dir)).toEqual([]);
  });

  it('accepts each key rule that the first-party adapters that give both parts support', () => {
    const f = project('junit');
    for (const rule of ['class-method', 'file-name', 'file-titlepath'] as const) expect(validateProfile(withRule(f, 'junit', rule), undefined, f.dir)).toEqual([]);
    const go = project('go-test-json');
    for (const rule of ['class-method', 'file-name', 'file-titlepath'] as const) expect(validateProfile(withRule(go, 'go-test-json', rule), undefined, go.dir)).toEqual([]);
    const vitest = project('vitest-json');
    for (const rule of ['file-name', 'file-titlepath'] as const) expect(validateProfile(withRule(vitest, 'vitest-json', rule), undefined, vitest.dir)).toEqual([]);
  });

  it('keeps the error of a plugin that does not resolve and checks no key part for it', () => {
    const f = project('lines');
    expect(validateProfile(withRule(f, 'lines', 'class-method'), undefined, f.dir)).toEqual([]);
  });

  it('gives an error in check for a key rule that the plugin does not give', async () => {
    const f = project('vitest-json');
    write(f.profilePath, JSON.stringify(withRule(f, 'vitest-json', 'class-method')));
    const { out, err } = capture();
    expect(await run(['check', '--graph', f.graphPath, '--profile', f.profilePath])).toBe(1);
    expect([...out, ...err].join('\n')).toMatch(/key rule class-method reads "class" and "method", which the plugin "vitest-json" does not give/);
  });

  it('names the key parts of each first-party adapter in its manifest', () => {
    const f = project('junit');
    const given = Object.fromEntries(['junit', 'vitest-json', 'jest-json', 'playwright-json', 'node-test', 'go-test-json', 'trx'].map((n) => [n, loadPlugin(n, f.dir).plugin.manifest.keyParts]));
    expect(given).toEqual({
      junit: ['class', 'method', 'name', 'file', 'titlePath'],
      'vitest-json': ['file', 'name', 'titlePath'],
      'jest-json': ['file', 'name', 'titlePath'],
      'playwright-json': ['file', 'name', 'titlePath'],
      'node-test': ['file', 'name', 'titlePath'],
      'go-test-json': ['class', 'method', 'file', 'name', 'titlePath'],
      trx: ['class', 'method', 'name'],
    });
  });
});

describe('The paths of --junit at begin', () => {
  it('adds the paths of --junit to the JUnit adapter when the profile names it by its package name or its short name', () => {
    const sourcesAfterBegin = (adapters: { adapter: string; reports?: string[] }[]) => {
      const f = project('junit');
      const profile = { ...f.profile, evidence: { ...f.profile.evidence!, adapters: adapters.map((a) => ({ ...a, key: { rule: 'file-name' as const } })) } };
      write(join(f.dir, 'extra', 'TEST-a.xml'), '<testsuite></testsuite>');
      beginTestRecord(profile, f.profilePath, ['extra']);
      return JSON.parse(readFileSync(join(f.dir, 'evidence', 'record.json.pending'), 'utf8')).sources;
    };
    expect(sourcesAfterBegin([{ adapter: 'junit' }])).toEqual([['extra']]);
    expect(sourcesAfterBegin([{ adapter: '@semspec/adapter-junit' }])).toEqual([['extra']]);
    // The first JUnit adapter gets the paths, whatever name the profile uses for each.
    expect(sourcesAfterBegin([{ adapter: 'vitest-json', reports: ['v'] }, { adapter: '@semspec/adapter-junit' }, { adapter: 'junit' }])).toEqual([['v'], ['extra'], []]);
    // A plugin that does not load gives its own error, from the read of the reports, and no other error from the lookup of the JUnit adapter.
    expect(() => sourcesAfterBegin([{ adapter: 'missing-plugin', reports: ['m'] }, { adapter: '@semspec/adapter-junit' }])).toThrow(/The evidence adapter "missing-plugin" is not installed/);
  });
});
