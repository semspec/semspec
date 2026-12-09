// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the Playwright JSON adapter: the conformance kit and the reading of the report.
// playwright-cart.json is a real run of Playwright 1.65.0 with 2 projects and 1 retry on an invented project.
// The errors, the output and the attachments are cut and the paths are /work/cart.
// playwright-testdir.json is written by hand from the documented format: the rootDir is /work/cart and the testDirs of the 2 projects differ from it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConformance } from '@semspec/plugin-api/kit';
import { aggregate, joinCheck } from '@semspec/core';
import plugin, { playwrightAdapter } from '../src/index';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const options = (source: string, separator = ' > ') => ({ root: '/work/cart', separator, source });

// A report with 1 file suite and 1 spec that has 1 test for each given project status.
const report = (...tests: { status?: string; tries: string[]; project?: string }[]) => JSON.stringify({
  config: { rootDir: '/work/cart/tests', projects: [{ id: 'one', name: 'one', testDir: '/work/cart/tests' }, { id: 'two', name: 'two', testDir: '/work/cart/other' }] },
  suites: [{ title: 'a.spec.js', file: 'a.spec.js', specs: [{ title: 'works', file: 'a.spec.js', tests: tests.map((t) => ({ projectId: t.project ?? 'one', ...(t.status ? { status: t.status } : {}), results: t.tries.map((status) => ({ status })) })) }] }],
});

describe('the package @semspec/adapter-playwright-json', () => {
  it('passes the conformance kit of the plugin API', () => {
    checkConformance({
      plugin,
      valid: JSON.stringify({ config: { rootDir: '/work/project/tests' }, stats: { startTime: '2026-01-02T03:04:05.000Z' }, suites: [{ title: 'a.spec.js', file: 'a.spec.js', specs: [
        { title: 'top', file: 'a.spec.js', tests: [{ status: 'expected', results: [{ status: 'passed' }] }] },
      ], suites: [{ title: 'Cart', file: 'a.spec.js', specs: [
        { title: 'breaks', file: 'a.spec.js', tests: [{ status: 'unexpected', results: [{ status: 'failed' }] }] },
        { title: 'waits', file: 'a.spec.js', tests: [{ status: 'skipped', results: [{ status: 'skipped' }] }] },
      ] }] }] }),
      expected: [
        { key: { file: 'tests/a.spec.js', name: 'top', titlePath: 'top' }, outcome: 'passed' },
        { key: { file: 'tests/a.spec.js', name: 'breaks', titlePath: 'Cart > breaks' }, outcome: 'failed' },
        { key: { file: 'tests/a.spec.js', name: 'waits', titlePath: 'Cart > waits' }, outcome: 'not-run' },
      ],
      invalid: '{"suites":[{"specs":[]}]}',
      invalidMessage: /Playwright report report has a suite with no title/,
    });
  });

  it('exports a manifest for the evidence port that reads the extension .json', () => {
    expect(plugin.manifest).toEqual({ name: '@semspec/adapter-playwright-json', port: 'evidence', apiVersion: '1.0.0', formats: ['.json'], keyParts: ['file', 'name', 'titlePath'] });
    expect(plugin.adapter).toBe(playwrightAdapter);
  });

  it('reads a real Playwright report with 2 projects, nested groups, a retry and a skip', () => {
    const read = playwrightAdapter.read(fixture('playwright-cart.json'), options('playwright.json'));
    expect(read.run).toEqual({ tool: 'playwright', source: 'playwright.json', at: '2026-11-11T13:01:37.829Z' });
    expect(read.warnings).toEqual([]);
    expect(read.results.map((r) => `${r.outcome} ${r.key.file} ${r.key.titlePath}`)).toEqual([
      'passed tests/cart.spec.js runs at the top level',
      'passed tests/cart.spec.js runs at the top level',
      'passed tests/cart.spec.js Cart > adds an item',
      'passed tests/cart.spec.js Cart > adds an item',
      'not-run tests/cart.spec.js Cart > keeps a skipped case',
      'not-run tests/cart.spec.js Cart > keeps a skipped case',
      'passed tests/cart.spec.js Cart > settles after a retry',
      'passed tests/cart.spec.js Cart > settles after a retry',
      'passed tests/cart.spec.js Cart > fails only on mobile',
      'failed tests/cart.spec.js Cart > fails only on mobile',
      'passed tests/cart.spec.js Cart > with a coupon > lowers the total',
      'passed tests/cart.spec.js Cart > with a coupon > lowers the total',
      'failed tests/cart.spec.js Cart > with a coupon > rejects an old coupon',
      'failed tests/cart.spec.js Cart > with a coupon > rejects an old coupon',
    ]);
    expect(read.results[12].key).toEqual({ file: 'tests/cart.spec.js', name: 'rejects an old coupon', titlePath: 'Cart > with a coupon > rejects an old coupon' });
  });

  it('joins the tests of all projects into 1 key: a failure in 1 project fails, a retry that passed is passed, a skip is not-run', () => {
    const read = playwrightAdapter.read(fixture('playwright-cart.json'), options('playwright.json'));
    const rule = { rule: 'file-titlepath' as const };
    const outcome = (titlePath: string) => joinCheck({ file: 'tests/cart.spec.js', name: titlePath }, read.results, rule);
    expect(outcome('Cart > fails only on mobile')).toBe('failed');
    expect(outcome('Cart > settles after a retry')).toBe('passed');
    expect(outcome('Cart > keeps a skipped case')).toBe('not-run');
    expect(outcome('Cart > adds an item')).toBe('passed');
    expect(outcome('Cart > with a coupon > rejects an old coupon')).toBe('failed');
    expect(joinCheck({ file: 'tests/cart.spec.js', name: 'fails only on mobile' }, read.results, { rule: 'file-name' })).toBe('failed');
  });

  it('takes the outcome of the last try when a test has no status, and treats a timeout as a failure', () => {
    const outcomes = (...tests: Parameters<typeof report>) => playwrightAdapter.read(report(...tests), options('r.json')).results.map((r) => r.outcome);
    expect(outcomes({ tries: ['failed', 'passed'] })).toEqual(['passed']);
    expect(outcomes({ tries: ['failed', 'timedOut'] })).toEqual(['failed']);
    expect(outcomes({ tries: ['interrupted'] })).toEqual(['failed']);
    expect(outcomes({ tries: ['skipped'] })).toEqual(['not-run']);
    expect(outcomes({ tries: [] })).toEqual(['not-run']);
    expect(outcomes({ status: 'flaky', tries: ['failed', 'passed'] })).toEqual(['passed']);
    expect(aggregate(outcomes({ status: 'expected', tries: ['passed'] }, { status: 'skipped', tries: ['skipped'] }))).toBe('not-run');
  });

  it('gives failed for a test marked to fail whose last try failed, and takes the outcome from the last try', () => {
    // The report objects are invented and built here, not cut from a real run. Playwright gives the test status expected
    // to a test marked with test.fail() when its last try failed.
    const outcomes = (...tests: Parameters<typeof report>) => playwrightAdapter.read(report(...tests), options('r.json')).results.map((r) => r.outcome);
    expect(outcomes({ status: 'expected', tries: ['failed'] })).toEqual(['failed']);
    expect(outcomes({ status: 'expected', tries: ['timedOut'] })).toEqual(['failed']);
    expect(outcomes({ status: 'expected', tries: ['interrupted'] })).toEqual(['failed']);
    expect(outcomes({ status: 'expected', tries: ['passed'] })).toEqual(['passed']);
    expect(outcomes({ status: 'expected', tries: ['skipped'] })).toEqual(['not-run']);
    expect(outcomes({ status: 'unexpected', tries: ['failed', 'failed'] })).toEqual(['failed']);
    // A test with no try takes the outcome of its test status.
    expect(outcomes({ status: 'expected', tries: [] }, { status: 'unexpected', tries: [] }, { status: 'skipped', tries: [] }, { tries: [] })).toEqual(['passed', 'failed', 'not-run', 'not-run']);
    // 1 project with the expected failure fails the joined key.
    const read = playwrightAdapter.read(report({ status: 'expected', tries: ['passed'], project: 'one' }, { status: 'expected', tries: ['failed'], project: 'two' }), options('r.json'));
    expect(joinCheck({ file: 'a.spec.js', name: 'works' }, read.results, { rule: 'file-name' })).toBe('failed');
  });

  it('makes the file relative to the rootDir of the report, also when the testDir of a project differs', () => {
    const read = playwrightAdapter.read(fixture('playwright-testdir.json'), options('r.json'));
    // 2 projects with 2 testDirs run the same file. Both give 1 key.
    expect(read.results.map((r) => r.key.file)).toEqual(['tests/a.spec.js', 'tests/a.spec.js']);
    expect(read.results.map((r) => r.key.file)[0]).not.toContain('tests/tests');
    expect(playwrightAdapter.read(report({ tries: ['passed'] }), { root: '/elsewhere', separator: ' > ', source: 'r.json' }).results[0].key.file).toBe('a.spec.js');
  });

  it('uses the separator of the profile and warns about errors outside of the tests', () => {
    const text = JSON.stringify({ errors: [{ message: 'x' }], suites: [{ title: 'a.spec.js', file: 'a.spec.js', suites: [{ title: 'g', file: 'a.spec.js', specs: [{ title: 't', file: 'a.spec.js', tests: [{ status: 'expected', results: [] }] }] }] }] });
    const read = playwrightAdapter.read(text, options('r.json', '/'));
    expect(read.results[0].key).toEqual({ file: 'a.spec.js', name: 't', titlePath: 'g/t' });
    expect(read.warnings).toEqual(['The Playwright run had 1 error outside of the tests.']);
  });

  it('throws a message that names the report for a report that is not valid', () => {
    expect(() => playwrightAdapter.read('not json', options('a.json'))).toThrow('The Playwright report a.json is not valid JSON.');
    expect(() => playwrightAdapter.read('{}', options('b.json'))).toThrow('The Playwright report b.json has no suites list.');
    expect(() => playwrightAdapter.read('{"suites":[{"title":"a","specs":[{"title":"x"}]}]}', options('c.json'))).toThrow('The Playwright report c.json has a spec with no title, file or tests list.');
    expect(() => playwrightAdapter.read('{"suites":[{"title":"a","specs":[{"title":"x","file":"a.js","tests":[{}]}]}]}', options('d.json'))).toThrow('The Playwright report d.json has a test with no results list in the spec "x".');
    expect(() => playwrightAdapter.read('{"suites":[{"title":"a","suites":{}}]}', options('e.json'))).toThrow('The Playwright report e.json has a suite with a suites value that is not a list.');
  });
});
