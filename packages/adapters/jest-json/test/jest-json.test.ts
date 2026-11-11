// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the Jest JSON adapter: the conformance kit and the reading of the report.
// jest-cart.json is a real run of Jest 30.5.2 on an invented project. The stack traces are cut and the paths are /work/cart.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConformance } from '@semspec/plugin-api/kit';
import { joinCheck } from '@semspec/core';
import plugin, { jestAdapter } from '../src/index';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const options = (source: string, separator = ' > ') => ({ root: '/work/cart', separator, source });

describe('the package @semspec/adapter-jest-json', () => {
  it('passes the conformance kit of the plugin API', () => {
    checkConformance({
      plugin,
      valid: JSON.stringify({ startTime: 0, testResults: [{ name: '/work/project/a.test.js', status: 'failed', assertionResults: [
        { ancestorTitles: ['Cart'], title: 'adds', fullName: 'Cart adds', status: 'passed' },
        { ancestorTitles: [], title: 'breaks', fullName: 'breaks', status: 'failed' },
        { ancestorTitles: [], title: 'waits', fullName: 'waits', status: 'pending' },
        { ancestorTitles: [], title: 'later', fullName: 'later', status: 'todo' },
      ] }] }),
      expected: [
        { key: { file: 'a.test.js', name: 'adds', titlePath: 'Cart > adds' }, outcome: 'passed' },
        { key: { file: 'a.test.js', name: 'breaks', titlePath: 'breaks' }, outcome: 'failed' },
        { key: { file: 'a.test.js', name: 'waits', titlePath: 'waits' }, outcome: 'not-run' },
        { key: { file: 'a.test.js', name: 'later', titlePath: 'later' }, outcome: 'not-run' },
      ],
      invalid: '{"testResults":[{"name":"a.js"}]}',
      invalidMessage: /Jest report report has a file/,
    });
  });

  it('exports a manifest for the evidence port that reads the extension .json', () => {
    expect(plugin.manifest).toEqual({ name: '@semspec/adapter-jest-json', port: 'evidence', apiVersion: '1.0.0', formats: ['.json'], keyParts: ['file', 'name', 'titlePath'] });
    expect(plugin.adapter).toBe(jestAdapter);
  });

  it('reads a real Jest report with nested groups, a table of cases, a skip, a todo and a failure', () => {
    const read = jestAdapter.read(fixture('jest-cart.json'), options('jest.json'));
    expect(read.run).toEqual({ tool: 'jest', source: 'jest.json', at: '2026-11-11T13:00:51.118Z' });
    expect(read.warnings).toEqual([]);
    expect(read.results.map((r) => `${r.outcome} ${r.key.file} ${r.key.titlePath}`)).toEqual([
      'passed src/totals.test.js Totals > of many lines > sums 1 and 2 to 3',
      'passed src/totals.test.js Totals > of many lines > sums 2 and 2 to 4',
      'passed src/cart.test.js Cart > adds an item',
      'passed src/cart.test.js Cart > with a coupon > lowers the total',
      'failed src/cart.test.js Cart > with a coupon > rejects an old coupon',
      'not-run src/cart.test.js Cart > keeps a skipped case',
      'not-run src/cart.test.js Cart > handles gift cards',
      'passed src/cart.test.js runs at the top level',
    ]);
    expect(read.results[4].key).toEqual({ file: 'src/cart.test.js', name: 'rejects an old coupon', titlePath: 'Cart > with a coupon > rejects an old coupon' });
    const rule = { rule: 'file-titlepath' as const };
    expect(joinCheck({ file: 'src/cart.test.js', name: 'Cart > with a coupon > rejects an old coupon' }, read.results, rule)).toBe('failed');
    expect(joinCheck({ file: 'src/cart.test.js', name: 'Cart > adds an item' }, read.results, rule)).toBe('passed');
  });

  it('uses the separator of the profile and keeps a title that holds the separator', () => {
    const odd = JSON.stringify({ testResults: [{ name: '/work/cart/a.test.js', assertionResults: [{ ancestorTitles: ['a > b'], title: 'c', status: 'passed' }] }] });
    expect(jestAdapter.read(odd, options('o.json', '/')).results[0].key).toEqual({ file: 'a.test.js', name: 'c', titlePath: 'a > b/c' });
  });

  it('keeps a path outside of the root and ignores extra fields', () => {
    const outside = JSON.stringify({ extra: 1, testResults: [{ name: '/elsewhere/a.test.js', extra: true, assertionResults: [{ ancestorTitles: [], title: 'x', status: 'passed', extra: [] }] }] });
    expect(jestAdapter.read(outside, options('o.json')).results[0].key.file).toBe('/elsewhere/a.test.js');
  });

  it('warns about a file that failed to load', () => {
    const failed = jestAdapter.read(JSON.stringify({ testResults: [{ name: '/work/cart/b.test.js', status: 'failed', assertionResults: [] }] }), options('f.json'));
    expect(failed.warnings).toEqual(['The Jest file failed to load: b.test.js']);
  });

  it('throws a message that names the report for a report that is not valid', () => {
    expect(() => jestAdapter.read('not json', options('a.json'))).toThrow('The Jest report a.json is not valid JSON.');
    expect(() => jestAdapter.read('[]', options('b.json'))).toThrow('The Jest report b.json has no testResults list.');
    expect(() => jestAdapter.read('{"testResults":[{"name":"a.js"}]}', options('c.json'))).toThrow('The Jest report c.json has a file with no name or no assertionResults list.');
    expect(() => jestAdapter.read('{"testResults":[{"name":"a.js","assertionResults":[{"title":"x","ancestorTitles":[1],"status":"passed"}]}]}', options('d.json'))).toThrow('The Jest report d.json has a test with no title, ancestorTitles or status.');
  });
});
