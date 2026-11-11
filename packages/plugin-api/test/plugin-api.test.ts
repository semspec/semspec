// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the package @semspec/plugin-api: the manifest, the API version, definePlugin and the conformance kit.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_VERSION, apiVersionProblem, definePlugin, majorOf, pluginProblems, type EvidencePlugin } from '@semspec/plugin-api';
import { checkConformance, type ConformanceOptions } from '@semspec/plugin-api/kit';

const here = new URL('..', import.meta.url).pathname;

// A small plugin for lines of the form `<file> <name> <outcome>`. It is invented for these tests.
const lines: EvidencePlugin = {
  manifest: { name: 'example-lines', port: 'evidence', apiVersion: API_VERSION, formats: ['.txt'], keyParts: ['file', 'name'] },
  adapter: {
    id: 'lines',
    read(text, options) {
      const results = text.split('\n').filter(Boolean).map((line) => {
        const [file, name, outcome] = line.split(' ');
        if (!file || !name || !['passed', 'failed', 'not-run'].includes(outcome)) throw new Error(`The line "${line}" is not valid.`);
        return { key: { file, name }, outcome: outcome as 'passed' | 'failed' | 'not-run' };
      });
      return { results, run: { tool: 'lines', source: options.source }, warnings: [] };
    },
  },
};
const kit = (overrides: Partial<ConformanceOptions> = {}): ConformanceOptions => ({
  plugin: lines,
  valid: 'a.test adds passed\na.test breaks failed\n',
  expected: [{ key: { file: 'a.test', name: 'adds' }, outcome: 'passed' }, { key: { file: 'a.test', name: 'breaks' }, outcome: 'failed' }],
  invalid: 'nonsense',
  ...overrides,
});

describe('the package @semspec/plugin-api', () => {
  it('publishes the API version as a version of the form 1.2.3', () => {
    expect(API_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(majorOf(API_VERSION)).toBe(1);
    expect(majorOf('v1')).toBeUndefined();
  });

  it('accepts a plugin with a manifest and an adapter and returns it from definePlugin', () => {
    expect(pluginProblems(lines)).toEqual([]);
    expect(definePlugin(lines)).toBe(lines);
  });

  it('names each problem of a manifest that is not valid', () => {
    const bad = (manifest: object, adapter: unknown = lines.adapter) => pluginProblems({ manifest, adapter });
    const ok = lines.manifest;
    expect(bad({ ...ok, name: '' })).toEqual(['The manifest has no name.']);
    expect(bad({ ...ok, port: 'models' })[0]).toMatch(/port must be "evidence"/);
    expect(bad({ ...ok, apiVersion: '1' })[0]).toMatch(/apiVersion/);
    expect(bad({ ...ok, formats: [] })[0]).toMatch(/formats/);
    expect(bad({ ...ok, formats: ['xml'] })[0]).toMatch(/leading dot/);
    expect(bad({ ...ok, keyParts: [] })[0]).toMatch(/keyParts/);
    expect(bad({ ...ok, keyParts: undefined })[0]).toMatch(/keyParts/);
    expect(bad({ ...ok, keyParts: ['file', 'file'] })[0]).toMatch(/keyParts/);
    expect(bad({ ...ok, keyParts: ['file', 2] })[0]).toMatch(/keyParts/);
    expect(bad(ok, { id: 'x' })[0]).toMatch(/function read/);
    expect(bad(ok, { read() {} })[0]).toMatch(/no id/);
    expect(pluginProblems(undefined)[0]).toMatch(/not an object/);
    expect(pluginProblems({})[0]).toMatch(/no manifest/);
    expect(() => definePlugin({ manifest: { ...ok, name: '' }, adapter: lines.adapter })).toThrow(/not valid.*no name/);
  });

  it('names the plugin and both versions when the major API version differs', () => {
    expect(apiVersionProblem('example-lines', '1.4.0', '1.0.0')).toBeUndefined();
    const problem = apiVersionProblem('example-lines', '2.0.0', '1.0.0')!;
    expect(problem).toContain('example-lines');
    expect(problem).toContain('2.0.0');
    expect(problem).toContain('1.0.0');
    expect(apiVersionProblem('example-lines', undefined)).toMatch(/no valid apiVersion/);
  });

  it('keeps the main entry free of any import, so it runs in the browser', () => {
    expect(readFileSync(join(here, 'src', 'index.ts'), 'utf8')).not.toMatch(/^\s*import\b/m);
  });

  it('passes a correct plugin through the conformance kit', () => {
    expect(() => checkConformance(kit())).not.toThrow();
    expect(() => checkConformance(kit({ invalidMessage: /is not valid/ }))).not.toThrow();
  });

  it('fails the conformance kit for a manifest that is not valid or has another major API version', () => {
    expect(() => checkConformance(kit({ plugin: { ...lines, manifest: { ...lines.manifest, formats: [] } } }))).toThrow(/not valid/);
    expect(() => checkConformance(kit({ plugin: { ...lines, manifest: { ...lines.manifest, apiVersion: '2.0.0' } } }))).toThrow(/API version/);
  });

  it('fails the conformance kit for a result that lacks a key part of the manifest', () => {
    const expected = [{ key: { file: 'a.test', name: 'adds' }, outcome: 'passed' as const }];
    const more = { ...lines, manifest: { ...lines.manifest, keyParts: ['file', 'name', 'titlePath'] } };
    expect(() => checkConformance(kit({ plugin: more, expected }))).toThrow(/no part titlePath/);
  });

  it('fails the conformance kit for a result with a wrong shape or a wrong outcome', () => {
    const reading = (results: unknown): EvidencePlugin => ({ ...lines, adapter: { ...lines.adapter, read: (t, o) => t === 'nonsense' ? (() => { throw new Error('Not valid.'); })() : ({ results: results as never, run: { tool: 'x', source: o.source }, warnings: [] }) } });
    const expected = [{ key: { file: 'a', name: 'b' }, outcome: 'passed' as const }];
    expect(() => checkConformance(kit({ plugin: reading(expected), expected }))).not.toThrow();
    expect(() => checkConformance(kit({ plugin: reading([{ key: { file: 'a', name: 'b' }, outcome: 'skipped' }]), expected }))).toThrow(/outcome/);
    expect(() => checkConformance(kit({ plugin: reading([{ key: { file: 'a' }, outcome: 'passed' }]), expected }))).toThrow(/both parts of a key rule/);
    expect(() => checkConformance(kit({ plugin: reading([{ key: { file: 'a', name: 2 }, outcome: 'passed' }]), expected }))).toThrow(/is a string/);
    expect(() => checkConformance(kit({ plugin: reading([{ key: { file: 'a', name: 'b' }, outcome: 'passed', invocations: 0 }]), expected }))).toThrow(/invocations/);
    expect(() => checkConformance(kit({ plugin: reading('x'), expected }))).toThrow(/list of results/);
  });

  it('fails the conformance kit when the results differ from the expected results', () => {
    expect(() => checkConformance(kit({ expected: [{ key: { file: 'a.test', name: 'adds' }, outcome: 'failed' }] }))).toThrow(/expected results/);
  });

  it('fails the conformance kit when a report that is not valid gives no error', () => {
    expect(() => checkConformance(kit({ invalid: 'a.test adds passed' }))).toThrow(/throws an Error/);
    expect(() => checkConformance(kit({ invalidMessage: /never this/ }))).toThrow();
  });
});
