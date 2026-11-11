// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the JUnit adapter: the conformance kit and the reading of the reports of several runners.
// The fixtures in fixtures/evidence are shared with the tests of the core. node-test.xml is a real run of node --test --test-reporter=junit.
// nextest.xml and playwright.xml are written by hand.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConformance } from '@semspec/plugin-api/kit';
import { joinCheck, type EvidenceResult } from '@semspec/core';
import plugin, { junitAdapter, junitKey, parseJUnit, readJUnit } from '../src/index';

const repo = new URL('../../../../', import.meta.url).pathname;
const fixtureFile = (name: string) => readFileSync(join(repo, 'fixtures', 'evidence', name), 'utf8');
const options = (source: string, separator = ' > ') => ({ root: '/work/cart', separator, source });

describe('the package @semspec/adapter-junit', () => {
  it('passes the conformance kit of the plugin API', () => {
    checkConformance({
      plugin,
      valid: '<testsuite><testcase classname="example.RulesTest" name="works()" file="src/rules.test.ts"/><testcase classname="example.RulesTest" name="breaks()" file="src/rules.test.ts"><failure message="bad"/></testcase></testsuite>',
      expected: [
        { key: { class: 'example.RulesTest', method: 'works()', name: 'works()', file: 'src/rules.test.ts', titlePath: 'works()' }, outcome: 'passed' },
        { key: { class: 'example.RulesTest', method: 'breaks()', name: 'breaks()', file: 'src/rules.test.ts', titlePath: 'breaks()' }, outcome: 'failed' },
      ],
      invalid: '<testsuite><testcase classname="a" name="b"></testsuite>',
    });
  });

  it('exports a manifest for the evidence port that reads the extension .xml', () => {
    expect(plugin.manifest).toEqual({ name: '@semspec/adapter-junit', port: 'evidence', apiVersion: '1.0.0', formats: ['.xml'], keyParts: ['class', 'method', 'name', 'file', 'titlePath'] });
    expect(plugin.adapter).toBe(junitAdapter);
  });

  it('removes the empty parameter list and the index of a method name', () => {
    expect(junitKey({ class: 'a', method: 'works()' })).toEqual({ class: 'a', method: 'works' });
    expect(junitKey({ class: 'a', method: 'case[2]' })).toEqual({ class: 'a', method: 'case' });
    expect(junitKey({ file: 'a.ts' })).toEqual({ file: 'a.ts' });
    expect(parseJUnit('<testsuite><testcase classname="a" name="b"/></testsuite>')).toEqual([{ class: 'a', method: 'b', outcome: 'passed', name: 'b', titlePath: ['b'] }]);
  });

  it('reads the reports of node test and cargo nextest and Playwright with each key rule', () => {
    // node-test.xml is a real run of node --test --test-reporter=junit. nextest.xml and playwright.xml are written by hand.
    const node = junitAdapter.read(fixtureFile('node-test.xml'), options('node-test.xml'));
    const join1 = (c: Record<string, string>, r: EvidenceResult[], rule: Parameters<typeof joinCheck>[2]) => joinCheck(c, r, rule, junitAdapter.normalise);
    expect(node.results.map((r) => r.key.file)).toEqual(['sample.test.js', 'sample.test.js', 'sample.test.js', 'sample.test.js']);
    expect(node.run).toMatchObject({ tool: 'junit', source: 'node-test.xml', at: '2026-11-03T23:47:47.469Z' });
    expect(join1({ file: 'sample.test.js', name: 'reads a number' }, node.results, { rule: 'file-name' })).toBe('passed');
    expect(join1({ file: 'sample.test.js', name: 'reports a failure' }, node.results, { rule: 'file-name' })).toBe('failed');
    expect(join1({ file: 'sample.test.js', name: 'skips this case' }, node.results, { rule: 'file-name' })).toBe('not-run');
    expect(join1({ file: 'sample.test.js', name: 'Parser > with errors > reports a failure' }, node.results, { rule: 'file-titlepath' })).toBe('failed');
    expect(join1({ file: 'sample.test.js', name: 'runs at the top level' }, node.results, { rule: 'file-titlepath' })).toBe('passed');
    expect(join1({ class: 'Parser.with errors', method: 'reports a failure' }, node.results, { rule: 'class-method' })).toBe('failed');
    // A case of the top level is a child of testsuites.
    expect(readJUnit(fixtureFile('node-test.xml')).cases.map((c) => c.class)).toContain('test');

    const nextest = junitAdapter.read(fixtureFile('nextest.xml'), options('nextest.xml'));
    expect(join1({ class: 'cart-core', method: 'totals::adds_an_item' }, nextest.results, { rule: 'class-method' })).toBe('passed');
    expect(join1({ class: 'cart-core', method: 'totals::rejects_an_old_coupon' }, nextest.results, { rule: 'class-method' })).toBe('failed');
    expect(join1({ class: 'cart-core', method: 'totals::keeps_a_skipped_case' }, nextest.results, { rule: 'class-method' })).toBe('not-run');
    expect(join1({ file: 'cart-core', name: 'totals::adds_an_item' }, nextest.results, { rule: 'file-name' })).toBe('none');

    const playwright = junitAdapter.read(fixtureFile('playwright.xml'), options('playwright.xml', ' › '));
    expect(playwright.results[0].key).toMatchObject({ file: 'cart.spec.ts', name: 'Cart › adds an item', titlePath: 'Cart › adds an item' });
    expect(join1({ file: 'cart.spec.ts', name: 'Cart › adds an item' }, playwright.results, { rule: 'file-name' })).toBe('passed');
    expect(join1({ file: 'cart.spec.ts', name: 'Cart › with a coupon › rejects an old coupon' }, playwright.results, { rule: 'file-titlepath', separator: ' › ' })).toBe('failed');
    expect(join1({ file: 'cart.spec.ts', name: 'Cart › keeps a skipped case' }, playwright.results, { rule: 'file-titlepath', separator: ' › ' })).toBe('not-run');
    expect(playwright.run.at).toBe('2026-11-03T10:00:00.000Z');

    // The JUnit reporter of Vitest writes the file as classname and joins the titles with " > ".
    const vitestXml = '<testsuites><testsuite name="test/cart.test.ts" tests="2" failures="0" errors="0" skipped="0"><testcase classname="test/cart.test.ts" name="Cart &gt; adds an item"/><testcase classname="test/cart.test.ts" name="runs at the top level"/></testsuite></testsuites>';
    const viaVitest = junitAdapter.read(vitestXml, options('v.xml'));
    expect(join1({ file: 'test/cart.test.ts', name: 'Cart > adds an item' }, viaVitest.results, { rule: 'file-titlepath' })).toBe('passed');
    expect(join1({ file: 'test/cart.test.ts', name: 'runs at the top level' }, viaVitest.results, { rule: 'file-name' })).toBe('passed');
    // The class and method rule still reads Java names.
    const java = junitAdapter.read('<testsuite><testcase classname="example.RulesTest" name="works()"/></testsuite>', options('j.xml'));
    expect(join1({ class: 'RulesTest', method: 'works' }, java.results, { rule: 'class-method' })).toBe('passed');
  });
});
