// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The plugin API of Semspec. A plugin implements 1 port. Today the only port is the evidence port: an adapter reads 1 report format and gives results.
// This module has no import and does no I/O. It runs in the browser and in Node.

export type EvidenceOutcome = 'passed' | 'failed' | 'not-run';

// The result of 1 test. The key holds the parts that the key rules read: class, method, file, name, titlePath.
export interface EvidenceResult {
  key: Record<string, string>;
  outcome: EvidenceOutcome;
  // The number of invocations that the result stands for. A missing value means 1.
  invocations?: number;
}

// One run of a test tool. The run record of a later release will keep it.
export interface EvidenceRun {
  id?: string;
  at?: string;
  tool: string;
  source: string;
}

export interface AdapterResult {
  results: EvidenceResult[];
  run: EvidenceRun;
  warnings: string[];
}

export interface AdapterOptions {
  // The absolute root. An adapter makes the file paths of a report relative to it.
  root: string;
  // Joins the titles of a title path.
  separator: string;
  // The report path, relative to root.
  source: string;
}

// An adapter reads the text of 1 report. It throws an error with a message when the report is not valid.
export interface EvidenceAdapter {
  id: string;
  read(text: string, options: AdapterOptions): AdapterResult;
  // Changes a key before the join, for results and for checks alike.
  normalise?(key: Record<string, string>): Record<string, string>;
}

// The version of the plugin API. A plugin and Semspec must have the same major version.
export const API_VERSION = '1.0.0';

export type PluginPort = 'evidence';

export interface PluginManifest {
  // The name of the plugin. Use the name of the package.
  name: string;
  port: PluginPort;
  // The version of the plugin API that the plugin was written for.
  apiVersion: string;
  // The extensions of the report files that the plugin reads, each with a leading dot, such as ".xml".
  formats: string[];
  // The parts of the key that each result of the plugin gives, such as "file", "name", "titlePath", "class" and "method".
  // The profile check refuses a key rule that reads a part that is not in this list.
  keyParts: string[];
}

// A plugin of the evidence port: the manifest and the entry of the port, which is the adapter with its function `read`.
export interface EvidencePlugin {
  manifest: PluginManifest;
  adapter: EvidenceAdapter;
}

export type Plugin = EvidencePlugin;

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

// The major number of a version, or undefined when the text is no version of the form 1.2.3.
export function majorOf(version: unknown): number | undefined {
  const m = typeof version === 'string' ? VERSION.exec(version) : null;
  return m ? Number(m[1]) : undefined;
}

// A text that names the problem when the plugin needs another major version of the API. Undefined means that the version fits.
export function apiVersionProblem(name: string, apiVersion: unknown, host: string = API_VERSION): string | undefined {
  const major = majorOf(apiVersion);
  if (major === undefined) return `The plugin "${name}" has no valid apiVersion in its manifest. Semspec has plugin API ${host}.`;
  if (major !== majorOf(host)) return `The plugin "${name}" needs plugin API ${String(apiVersion)} but Semspec has plugin API ${host}. The major versions must match.`;
  return undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// The problems of a value that should be a plugin. An empty list means that the value is valid.
// The version check is not part of it. See apiVersionProblem.
export function pluginProblems(value: unknown): string[] {
  if (!isObject(value)) return ['The plugin is not an object with the fields manifest and adapter.'];
  const m = value.manifest;
  if (!isObject(m)) return ['The plugin has no manifest.'];
  const problems: string[] = [];
  if (typeof m.name !== 'string' || !m.name) problems.push('The manifest has no name.');
  if (m.port !== 'evidence') problems.push(`The manifest port must be "evidence", not ${JSON.stringify(m.port)}.`);
  if (typeof m.apiVersion !== 'string' || !VERSION.test(m.apiVersion)) problems.push('The manifest apiVersion must be a version of the form 1.2.3.');
  if (!Array.isArray(m.formats) || !m.formats.length || m.formats.some((f) => typeof f !== 'string' || !/^\.[^.\s/\\]+$/.test(f))) problems.push('The manifest formats must be a list of file extensions with a leading dot, such as ".xml".');
  if (!Array.isArray(m.keyParts) || !m.keyParts.length || m.keyParts.some((k) => typeof k !== 'string' || !k) || new Set(m.keyParts).size !== m.keyParts.length) problems.push('The manifest keyParts must be a list of different key part names, such as ["file", "name"].');
  const a = value.adapter;
  if (!isObject(a) || typeof a.read !== 'function') problems.push('The plugin has no adapter with a function read.');
  else {
    if (typeof a.id !== 'string' || !a.id) problems.push('The adapter has no id.');
    if (a.normalise !== undefined && typeof a.normalise !== 'function') problems.push('The adapter normalise must be a function.');
  }
  return problems;
}

// Checks a plugin and returns it. It throws an error that lists the problems, so a mistake shows when the module loads.
export function definePlugin(plugin: EvidencePlugin): EvidencePlugin {
  const problems = pluginProblems(plugin);
  if (problems.length) throw new Error(`The plugin is not valid. ${problems.join(' ')}`);
  return plugin;
}
