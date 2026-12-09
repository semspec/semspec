// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The conformance kit for plugins of the evidence port. A plugin author calls `checkConformance` in a test of the plugin.
// The kit uses only node:assert, so it works in every test framework. A failed check throws an AssertionError.
import assert from 'node:assert/strict';
import { apiVersionProblem, pluginProblems, type AdapterOptions, type EvidencePlugin, type EvidenceResult } from './index.js';

export interface ConformanceOptions {
  // The plugin under test: the value that the package exports.
  plugin: EvidencePlugin;
  // The text of a valid report.
  valid: string;
  // The results that the plugin must give for the valid report, in order.
  expected: EvidenceResult[];
  // The text of a report that is not valid. The plugin must throw an error with a message for it.
  invalid: string;
  // The warnings that the plugin must give for the valid report. The default is none.
  warnings?: string[];
  // A pattern for the message of the error of the invalid report.
  invalidMessage?: RegExp;
  // The options that the kit passes to `read`. The defaults are root /work/project, separator " > " and source "report".
  options?: Partial<AdapterOptions>;
}

const OUTCOMES = ['passed', 'failed', 'not-run'];
// The 2 parts that each match rule reads. A result needs both parts of at least 1 rule.
const MATCH_RULES: [string, string][] = [['class', 'method'], ['file', 'name'], ['file', 'titlePath']];

// Checks the manifest, the shape of the result, the outcome rules and the error of a report that is not valid.
export function checkConformance(options: ConformanceOptions): void {
  const { plugin } = options;

  // 1. The manifest: the fields and the API version.
  assert.deepEqual(pluginProblems(plugin), [], 'The plugin is not valid.');
  assert.equal(apiVersionProblem(plugin.manifest.name, plugin.manifest.apiVersion), undefined, 'The API version of the manifest does not fit.');

  const read: AdapterOptions = { root: '/work/project', separator: ' > ', source: 'report', ...options.options };

  // 2. The result shape.
  const out = plugin.adapter.read(options.valid, read);
  assert.ok(Array.isArray(out.results), 'read gives a list of results.');
  out.results.forEach((r, i) => {
    const at = `The result ${i + 1}`;
    assert.ok(r && typeof r === 'object', `${at} is an object.`);
    assert.ok(r.key && typeof r.key === 'object' && !Array.isArray(r.key), `${at} has a key object.`);
    for (const [part, value] of Object.entries(r.key)) assert.equal(typeof value, 'string', `${at}: the key part ${part} is a string.`);
    assert.ok(MATCH_RULES.some(([a, b]) => r.key[a] && r.key[b]), `${at}: the key has both parts of a key rule: class and method, file and name, or file and titlePath.`);
    for (const part of plugin.manifest.keyParts) assert.ok(typeof r.key[part] === 'string' && r.key[part], `${at}: the key has no part ${part}, but the manifest names it in keyParts.`);
    // 3. The outcome rules.
    assert.ok(OUTCOMES.includes(r.outcome), `${at}: the outcome is passed, failed or not-run, not ${JSON.stringify(r.outcome)}.`);
    assert.ok(r.invocations === undefined || (Number.isInteger(r.invocations) && r.invocations > 0), `${at}: invocations is a positive integer or missing.`);
  });
  assert.ok(out.run && typeof out.run.tool === 'string' && out.run.tool, 'The run has a tool name.');
  assert.equal(out.run.source, read.source, 'The run source is the source option.');
  assert.ok(Array.isArray(out.warnings) && out.warnings.every((w) => typeof w === 'string'), 'warnings is a list of strings.');
  assert.deepEqual(out.results, options.expected, 'The results differ from the expected results.');
  assert.deepEqual(out.warnings, options.warnings ?? [], 'The warnings differ from the expected warnings.');
  // A read has no memory: the same text gives the same answer.
  assert.deepEqual(plugin.adapter.read(options.valid, read), out, 'A second read of the same report gives another answer.');

  // The normaliser keeps a key of strings.
  if (plugin.adapter.normalise) {
    for (const r of out.results) {
      for (const value of Object.values(plugin.adapter.normalise({ ...r.key }))) assert.equal(typeof value, 'string', 'normalise gives a key of strings.');
    }
  }

  // 4. The error of a report that is not valid.
  let thrown: unknown;
  try {
    plugin.adapter.read(options.invalid, read);
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof Error, 'read throws an Error for a report that is not valid.');
  assert.ok(thrown.message.length > 0, 'The error of a report that is not valid has a message.');
  if (options.invalidMessage) assert.match(thrown.message, options.invalidMessage);
}
