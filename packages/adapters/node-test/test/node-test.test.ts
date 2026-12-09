// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the node:test adapter: the conformance kit and the reading of the TAP output.
// node-test-cart.tap is a real run of `node --test --test-reporter=tap` on an invented project. The stack lines are cut and the paths are /work/cart.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConformance } from '@semspec/plugin-api/kit';
import { joinCheck } from '@semspec/core';
import plugin, { nodeTestAdapter } from '../src/index';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const options = (source: string) => ({ root: '/work/cart', separator: ' > ', source });

const small = [
  'TAP version 13',
  '# Subtest: Cart',
  '    # Subtest: adds',
  '    ok 1 - adds',
  '      ---',
  "      type: 'test'",
  '      ...',
  '    # Subtest: breaks',
  '    not ok 2 - breaks',
  '      ---',
  "      type: 'test'",
  "      location: '/work/project/a.test.js:4:3'",
  '      ...',
  '    # Subtest: waits',
  '    ok 3 - waits # SKIP',
  '    1..3',
  'not ok 1 - Cart',
  '  ---',
  "  type: 'suite'",
  "  location: '/work/project/a.test.js:2:1'",
  '  ...',
  '1..1',
].join('\n');

describe('the package @semspec/adapter-node-test', () => {
  it('passes the conformance kit of the plugin API', () => {
    checkConformance({
      plugin,
      valid: small,
      expected: [
        { key: { file: 'a.test.js', name: 'adds', titlePath: 'Cart > adds' }, outcome: 'passed' },
        { key: { file: 'a.test.js', name: 'breaks', titlePath: 'Cart > breaks' }, outcome: 'failed' },
        { key: { file: 'a.test.js', name: 'waits', titlePath: 'Cart > waits' }, outcome: 'not-run' },
      ],
      invalid: '{"testResults":[]}',
      invalidMessage: /node:test report report is not TAP output/,
    });
  });

  it('exports a manifest for the evidence port that reads the extensions .tap and .txt', () => {
    expect(plugin.manifest).toEqual({ name: '@semspec/adapter-node-test', port: 'evidence', apiVersion: '1.0.0', formats: ['.tap', '.txt'], keyParts: ['file', 'name', 'titlePath'] });
    expect(plugin.adapter).toBe(nodeTestAdapter);
  });

  it('reads the TAP output of a real node test run with nested groups, a skip, a todo and a failure', () => {
    const read = nodeTestAdapter.read(fixture('node-test-cart.tap'), options('node-test.tap'));
    expect(read.run).toEqual({ tool: 'node:test', source: 'node-test.tap' });
    expect(read.results.map((r) => `${r.outcome} ${r.key.file} ${r.key.titlePath}`)).toEqual([
      'passed test/cart.test.js Cart > adds an item',
      'passed test/cart.test.js Cart > with a coupon > lowers the total',
      'failed test/cart.test.js Cart > with a coupon > rejects an old coupon',
      'not-run test/cart.test.js Cart > keeps a skipped case',
      'not-run test/cart.test.js Cart > handles gift cards',
    ]);
    expect(read.results[2].key).toEqual({ file: 'test/cart.test.js', name: 'rejects an old coupon', titlePath: 'Cart > with a coupon > rejects an old coupon' });
    const rule = { rule: 'file-name' as const };
    expect(joinCheck({ file: 'test/cart.test.js', name: 'rejects an old coupon' }, read.results, rule)).toBe('failed');
    expect(joinCheck({ file: 'test/cart.test.js', name: 'adds an item' }, read.results, rule)).toBe('passed');
    expect(joinCheck({ file: 'test/cart.test.js', name: 'keeps a skipped case' }, read.results, rule)).toBe('not-run');
  });

  it('skips a test with no file and says so, because node prints a location only for a failure', () => {
    const read = nodeTestAdapter.read(fixture('node-test-cart.tap'), options('node-test.tap'));
    // The test "runs at the top level", its subtest and the tests of Totals passed, so they have no location.
    expect(read.results.some((r) => r.key.name === 'runs at the top level' || r.key.name === 'sums two lines')).toBe(false);
    expect(read.warnings).toEqual(['The node:test report has 4 tests with no file, so the adapter skipped them. Node prints a location only for a failed test.']);
  });

  it('makes the file relative to the root, and keeps a path outside of the root', () => {
    expect(nodeTestAdapter.read(fixture('node-test-cart.tap'), { root: '/work', separator: '/', source: 's.tap' }).results[0].key).toEqual({ file: 'cart/test/cart.test.js', name: 'adds an item', titlePath: 'Cart/adds an item' });
    expect(nodeTestAdapter.read(fixture('node-test-cart.tap'), { root: '/elsewhere', separator: ' > ', source: 's.tap' }).results[0].key.file).toBe('/work/cart/test/cart.test.js');
  });

  it('reads escaped characters, quotes, file URLs and extra fields', () => {
    const tap = ['TAP version 13', '# Subtest: a \\# b', 'not ok 1 - a \\# b \\\\ c', '  ---', "  type: 'test'", "  location: 'file:///work/cart/x.test.js:3:1'", "  note: 'it''s'", '  error: |-', '    line', '    ...', '  ...', '1..1'].join('\n');
    const read = nodeTestAdapter.read(tap, options('t.tap'));
    expect(read.results).toEqual([{ key: { file: 'x.test.js', name: 'a # b \\ c', titlePath: 'a # b \\ c' }, outcome: 'failed' }]);
  });

  it('gives not-run for a todo and for a test that the parent cancelled', () => {
    const tap = ['TAP version 13', 'not ok 1 - todo # TODO later', '  ---', "  location: '/work/cart/a.js:1:1'", '  ...', 'not ok 2 - cut', '  ---', "  failureType: 'cancelledByParent'", "  location: '/work/cart/a.js:2:1'", '  ...', '1..2'].join('\n');
    expect(nodeTestAdapter.read(tap, options('t.tap')).results.map((r) => r.outcome)).toEqual(['not-run', 'not-run']);
  });

  it('throws a message that names the report for a report that is not TAP or has no test line', () => {
    expect(() => nodeTestAdapter.read('<testsuites/>', options('bad.tap'))).toThrow('The node:test report bad.tap is not TAP output: it has no line "TAP version".');
    expect(() => nodeTestAdapter.read('TAP version 13\n# tests 0\n', options('empty.tap'))).toThrow('The node:test report empty.tap has no test line (ok or not ok).');
    expect(nodeTestAdapter.read('TAP version 13\n1..0\n', options('none.tap')).results).toEqual([]);
  });
});
