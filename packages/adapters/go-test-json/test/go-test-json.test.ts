// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the Go test adapter: the conformance kit and the reading of the events.
// go-test-cart.json is a real run of `go test -json` with Go 1.24.1 on an invented module. The events of the action output are cut.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConformance } from '@semspec/plugin-api/kit';
import { joinCheck } from '@semspec/core';
import plugin, { goTestAdapter } from '../src/index';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const options = (source: string) => ({ root: '/work/cart', separator: ' > ', source });
const events = (...list: object[]) => list.map((e) => JSON.stringify(e)).join('\n');
const key = (pkg: string, test: string, titlePath = test) => ({ class: pkg, method: test, file: pkg, name: test, titlePath });

describe('the package @semspec/adapter-go-test-json', () => {
  it('passes the conformance kit of the plugin API', () => {
    checkConformance({
      plugin,
      valid: events(
        { Time: '2026-01-02T03:04:05Z', Action: 'start', Package: 'ex/a' },
        { Action: 'run', Package: 'ex/a', Test: 'TestA' },
        { Action: 'pass', Package: 'ex/a', Test: 'TestA', Elapsed: 0 },
        { Action: 'run', Package: 'ex/a', Test: 'TestB/sub' },
        { Action: 'fail', Package: 'ex/a', Test: 'TestB/sub', Elapsed: 0 },
        { Action: 'skip', Package: 'ex/a', Test: 'TestC', Elapsed: 0 },
        { Action: 'pass', Package: 'ex/a', Elapsed: 0.1, Extra: 'ignored' },
      ),
      expected: [
        { key: key('ex/a', 'TestA'), outcome: 'passed' },
        { key: key('ex/a', 'TestB/sub', 'TestB > sub'), outcome: 'failed' },
        { key: key('ex/a', 'TestC'), outcome: 'not-run' },
      ],
      invalid: 'ok  \texample.com/a\t0.1s',
      invalidMessage: /Go test report report has a line that is not JSON: line 1/,
    });
  });

  it('exports a manifest for the evidence port that reads the extensions .json, .jsonl and .ndjson', () => {
    expect(plugin.manifest).toEqual({ name: '@semspec/adapter-go-test-json', port: 'evidence', apiVersion: '1.0.0', formats: ['.json', '.jsonl', '.ndjson'], keyParts: ['class', 'method', 'file', 'name', 'titlePath'] });
    expect(plugin.adapter).toBe(goTestAdapter);
  });

  it('reads a real go test run with subtests, a table, a skip and a failure', () => {
    const read = goTestAdapter.read(fixture('go-test-cart.json'), options('go.json'));
    expect(read.run).toEqual({ tool: 'go test', source: 'go.json', at: '2026-11-11T13:02:26.361Z' });
    expect(read.warnings).toEqual([]);
    expect(read.results.map((r) => `${r.outcome} ${r.key.class} ${r.key.method}`)).toEqual([
      'passed example.com/cart/shop TestOpens',
      'passed example.com/cart/cart TestAddsAnItem',
      'passed example.com/cart/cart TestWithACoupon/lowers_the_total',
      'failed example.com/cart/cart TestWithACoupon/rejects_an_old_coupon',
      'failed example.com/cart/cart TestWithACoupon',
      'not-run example.com/cart/cart TestKeepsASkippedCase',
      'passed example.com/cart/cart TestTableOfTotals/empty',
      'passed example.com/cart/cart TestTableOfTotals/two_lines',
      'passed example.com/cart/cart TestTableOfTotals',
    ]);
    expect(read.results[3].key).toEqual(key('example.com/cart/cart', 'TestWithACoupon/rejects_an_old_coupon', 'TestWithACoupon > rejects_an_old_coupon'));
  });

  it('joins with the key rules class-method and file-name', () => {
    const read = goTestAdapter.read(fixture('go-test-cart.json'), options('go.json'));
    const byClass = { rule: 'class-method' as const };
    expect(joinCheck({ class: 'example.com/cart/cart', method: 'TestWithACoupon' }, read.results, byClass)).toBe('failed');
    expect(joinCheck({ class: 'example.com/cart/cart', method: 'TestAddsAnItem' }, read.results, byClass)).toBe('passed');
    expect(joinCheck({ class: 'example.com/cart/cart', method: 'TestKeepsASkippedCase' }, read.results, byClass)).toBe('not-run');
    const byFile = { rule: 'file-name' as const };
    expect(joinCheck({ file: 'example.com/cart/shop', name: 'TestOpens' }, read.results, byFile)).toBe('passed');
    expect(joinCheck({ file: 'example.com/cart/cart', name: 'TestTableOfTotals/two_lines' }, read.results, byFile)).toBe('passed');
  });

  it('counts a repeated test by the rules of the port: any failed gives failed, all passed gives passed', () => {
    const twice = (second: string) => goTestAdapter.read(events(
      { Action: 'pass', Package: 'ex/a', Test: 'TestA' },
      { Action: second, Package: 'ex/a', Test: 'TestA' },
    ), options('r.json')).results;
    const rule = { rule: 'class-method' as const };
    expect(joinCheck({ class: 'ex/a', method: 'TestA' }, twice('pass'), rule)).toBe('passed');
    expect(joinCheck({ class: 'ex/a', method: 'TestA' }, twice('fail'), rule)).toBe('failed');
    expect(joinCheck({ class: 'ex/a', method: 'TestA' }, twice('skip'), rule)).toBe('not-run');
  });

  it('gives not-run and a warning for a test that started and did not end', () => {
    const read = goTestAdapter.read(events({ Action: 'run', Package: 'ex/a', Test: 'TestHangs' }, { Action: 'fail', Package: 'ex/a' }), options('h.json'));
    expect(read.results).toEqual([{ key: key('ex/a', 'TestHangs'), outcome: 'not-run' }]);
    expect(read.warnings).toEqual(['The Go test did not end: ex/a TestHangs']);
  });

  it('uses the separator of the profile for the title path of a subtest', () => {
    const read = goTestAdapter.read(events({ Action: 'pass', Package: 'ex/a', Test: 'TestA/b/c' }), { root: '/work/cart', separator: '/', source: 's.json' });
    expect(read.results[0].key.titlePath).toBe('TestA/b/c');
    expect(goTestAdapter.read(events({ Action: 'pass', Package: 'ex/a', Test: 'TestA/b/c' }), options('s.json')).results[0].key.titlePath).toBe('TestA > b > c');
  });

  it('throws a message that names the report for a report that is not valid', () => {
    expect(() => goTestAdapter.read('', options('a.json'))).toThrow('The Go test report a.json has no events.');
    expect(() => goTestAdapter.read('{"x":1}', options('b.json'))).toThrow('The Go test report b.json has a line with no Action: line 1.');
    expect(() => goTestAdapter.read(`${events({ Action: 'start', Package: 'p' })}\nFAIL`, options('c.json'))).toThrow('The Go test report c.json has a line that is not JSON: line 2.');
    expect(() => goTestAdapter.read(events({ Action: 'pass', Test: 'TestA' }), options('d.json'))).toThrow('The Go test report d.json has a test event with no Package: line 1.');
  });
});
