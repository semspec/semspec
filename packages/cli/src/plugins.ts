// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Finds and loads the plugins that a profile names. Semspec never installs or downloads a plugin.
//
// The profile names a plugin by a short name (`junit`), by a package name (`@acme/semspec-adapter-x`) or by a path (`./x.mjs`).
// A short name `x` looks for the packages @semspec/adapter-x and semspec-adapter-x. The lookup order is:
//   1. The packages that the project has installed, as `require` finds them from the folder of the profile.
//   2. The first-party adapters that this build of Semspec contains.
// The loader is synchronous. It loads a package with `require`, which reads a module of the ES module format.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { API_VERSION, apiVersionProblem, pluginProblems, type EvidenceAdapter, type EvidencePlugin } from '@semspec/plugin-api';
import { evidenceOf, type Profile } from '@semspec/core';
import junitPlugin from '@semspec/adapter-junit';
import junitPackage from '@semspec/adapter-junit/package.json';
import vitestPlugin from '@semspec/adapter-vitest-json';
import vitestPackage from '@semspec/adapter-vitest-json/package.json';
import jestPlugin from '@semspec/adapter-jest-json';
import jestPackage from '@semspec/adapter-jest-json/package.json';
import playwrightPlugin from '@semspec/adapter-playwright-json';
import playwrightPackage from '@semspec/adapter-playwright-json/package.json';
import nodeTestPlugin from '@semspec/adapter-node-test';
import nodeTestPackage from '@semspec/adapter-node-test/package.json';
import goTestPlugin from '@semspec/adapter-go-test-json';
import goTestPackage from '@semspec/adapter-go-test-json/package.json';
import trxPlugin from '@semspec/adapter-trx';
import trxPackage from '@semspec/adapter-trx/package.json';

// Where a plugin came from. `project` is a package that the project installed. `bundled` is a first-party adapter inside Semspec.
// `file` is a local module that the profile names by a path.
export type PluginSource = 'project' | 'bundled' | 'file';

export interface LoadedPlugin {
  // The name as the profile writes it.
  name: string;
  // The package name, or the path of a local module.
  package: string;
  version: string | undefined;
  source: PluginSource;
  plugin: EvidencePlugin;
}

// The first-party adapters that the build of Semspec contains. They resolve when the project has not installed the package.
const BUNDLED: Record<string, { plugin: EvidencePlugin; version: string }> = {
  '@semspec/adapter-junit': { plugin: junitPlugin, version: junitPackage.version },
  '@semspec/adapter-vitest-json': { plugin: vitestPlugin, version: vitestPackage.version },
  '@semspec/adapter-jest-json': { plugin: jestPlugin, version: jestPackage.version },
  '@semspec/adapter-playwright-json': { plugin: playwrightPlugin, version: playwrightPackage.version },
  '@semspec/adapter-node-test': { plugin: nodeTestPlugin, version: nodeTestPackage.version },
  '@semspec/adapter-go-test-json': { plugin: goTestPlugin, version: goTestPackage.version },
  '@semspec/adapter-trx': { plugin: trxPlugin, version: trxPackage.version },
};

// An error of the plugin loader. It names the plugin and, for a package that is missing, the packages that it tried.
export class PluginError extends Error {
  constructor(message: string, readonly tried: string[] = []) {
    super(message);
  }
}

const isPath = (name: string) => name.startsWith('./') || name.startsWith('../') || isAbsolute(name);
const isPackageName = (name: string) => /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/.test(name) || name.startsWith('semspec-adapter-');

// The package names that a name stands for, in the order of the lookup.
export function candidatesOf(name: string): string[] {
  if (isPackageName(name)) return [name];
  return [`@semspec/adapter-${name}`, `semspec-adapter-${name}`];
}

type Json = Record<string, unknown>;
const readJson = (file: string): Json => JSON.parse(readFileSync(file, 'utf8')) as Json;

// The file that a package exports for `require` or `import`, relative to the package folder.
// A package of the ES module format may list only the condition `import`, so the loader accepts that too.
function entryOf(manifest: Json): string {
  const pick = (value: unknown): string | undefined => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(pick).find(Boolean);
    if (value && typeof value === 'object') {
      for (const condition of ['import', 'module-sync', 'node', 'default', 'require']) {
        const found = pick((value as Json)[condition]);
        if (found) return found;
      }
    }
    return undefined;
  };
  const exported = manifest.exports;
  const root = exported && typeof exported === 'object' && !Array.isArray(exported) && ('.' in exported) ? (exported as Json)['.'] : exported;
  return pick(root) ?? (typeof manifest.main === 'string' ? manifest.main : 'index.js');
}

// The folder of an installed package, as the module lookup from `baseDir` finds it.
function installedFolder(pkg: string, baseDir: string): string | undefined {
  const lookup = createRequire(pathToFileURL(join(resolve(baseDir), 'semspec-lookup.cjs')));
  for (const dir of lookup.resolve.paths(pkg) ?? []) {
    if (existsSync(join(dir, pkg, 'package.json'))) return join(dir, pkg);
  }
  return undefined;
}

// The plugin object of a loaded module: the default export, the export `plugin` or the module itself.
function pluginOf(mod: unknown): unknown {
  const m = mod as Json | undefined;
  const has = (v: unknown) => !!v && typeof v === 'object' && 'manifest' in (v as object);
  if (has(m?.default)) return m?.default;
  if (has(m?.plugin)) return m?.plugin;
  return m;
}

function validated(label: string, value: unknown): EvidencePlugin {
  const problems = pluginProblems(value);
  if (problems.length) throw new PluginError(`The plugin "${label}" is not valid. ${problems.join(' ')}`);
  const plugin = value as EvidencePlugin;
  const version = apiVersionProblem(label, plugin.manifest.apiVersion);
  if (version) throw new PluginError(version);
  return plugin;
}

function load(label: string, file: string): EvidencePlugin {
  let mod: unknown;
  try {
    mod = createRequire(pathToFileURL(join(resolve(file, '..'), 'semspec-loader.cjs')))(file);
  } catch (e) {
    throw new PluginError(`The plugin "${label}" does not load: ${(e as Error).message}`);
  }
  return validated(label, pluginOf(mod));
}

// Loads the plugin that the profile names. `baseDir` is the folder of the profile. Throws a PluginError.
export function loadPlugin(name: string, baseDir: string): LoadedPlugin {
  if (isPath(name)) {
    const file = resolve(baseDir, name);
    if (!existsSync(file)) throw new PluginError(`The plugin module "${name}" does not exist: ${file}`, [file]);
    return { name, package: name, version: undefined, source: 'file', plugin: load(name, file) };
  }
  const tried = candidatesOf(name);
  for (const pkg of tried) {
    const folder = installedFolder(pkg, baseDir);
    if (!folder) continue;
    const manifest = readJson(join(folder, 'package.json'));
    const plugin = load(pkg, join(folder, entryOf(manifest)));
    return { name, package: pkg, version: typeof manifest.version === 'string' ? manifest.version : undefined, source: 'project', plugin };
  }
  for (const pkg of tried) {
    const bundled = BUNDLED[pkg];
    if (bundled) return { name, package: pkg, version: bundled.version, source: 'bundled', plugin: validated(pkg, bundled.plugin) };
  }
  throw new PluginError(
    `The evidence adapter "${name}" is not installed. Semspec looked for ${tried.join(', then ')} in the packages installed for ${resolve(baseDir)}, and in the adapters that Semspec ships. Semspec never installs a plugin. Install the package with your package manager.`,
    tried,
  );
}

// The adapter of a name with the report extensions it reads. Throws a PluginError.
export function adapterFor(name: string, baseDir: string): { adapter: EvidenceAdapter; extensions: string[] } {
  const { plugin } = loadPlugin(name, baseDir);
  return { adapter: plugin.adapter, extensions: plugin.manifest.formats };
}

export interface PluginInfo {
  name: string;
  package?: string;
  version?: string;
  port?: string;
  apiVersion?: string;
  formats?: string[];
  source?: PluginSource;
  // Set when the plugin does not resolve or does not load.
  error?: string;
  tried?: string[];
}

// The plugins that the evidence setting of the profile names, once each, in the order of the profile.
export function pluginsOf(profile: Profile, baseDir: string): PluginInfo[] {
  const names = [...new Set((evidenceOf(profile)?.adapters ?? []).map((a) => a.adapter))];
  return names.map((name): PluginInfo => {
    try {
      const { package: pkg, version, source, plugin } = loadPlugin(name, baseDir);
      return { name, package: pkg, version, port: plugin.manifest.port, apiVersion: plugin.manifest.apiVersion, formats: plugin.manifest.formats, source };
    } catch (e) {
      return { name, error: (e as Error).message, ...(e instanceof PluginError && e.tried.length ? { tried: e.tried } : {}) };
    }
  });
}

export function formatPlugins(plugins: PluginInfo[]): string {
  if (!plugins.length) return `The profile names no plugin. Plugin API ${API_VERSION}.`;
  const lines = [`Plugin API ${API_VERSION}`];
  for (const p of plugins) {
    if (p.error) lines.push(`${p.name}  NOT RESOLVED  ${p.error}`);
    else lines.push(`${p.name}  ${p.package}@${p.version ?? 'unknown'}  port ${p.port}  API ${p.apiVersion}  formats ${p.formats?.join(', ')}  (${p.source})`);
  }
  return lines.join('\n');
}
