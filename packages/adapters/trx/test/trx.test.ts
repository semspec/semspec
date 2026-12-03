// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the TRX adapter: the conformance kit and the reading of the reports of dotnet test.
// The fixtures in fixtures/evidence are shared with the tests of the core. dotnet-cart.trx and dotnet-orders.trx are cut copies of a real run of dotnet test.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConformance } from '@semspec/plugin-api/kit';
import { joinCheck } from '@semspec/core';
import plugin, { readTrx, trxAdapter } from '../src/index';

const repo = new URL('../../../../', import.meta.url).pathname;
const fixtureFile = (name: string) => readFileSync(join(repo, 'fixtures', 'evidence', name), 'utf8');
const options = (source: string, separator = ' > ') => ({ root: '/work/cart', separator, source });

// A small TRX report with the structure that dotnet test writes. Each row is [outcome]. The options change the definitions and the summary.
function synthetic(rows: string[][], o: { className?: string; method?: string; summary?: string; counters?: Record<string, string | number>; innerRows?: number } = {}): string {
  const cls = o.className ?? 'Acme.Cart.Tests.CartTests';
  const inner = (i: number) => o.innerRows ? `<InnerResults>${Array.from({ length: o.innerRows }, () => `<UnitTestResult testId="t${i}" testName="Acme.Cart.Tests.CartTests.M${i}" outcome="Passed" />`).join('')}</InnerResults>` : '';
  const results = rows.map(([outcome], i) => `<UnitTestResult testId="t${i}" testName="Acme.Cart.Tests.CartTests.M${i}" outcome="${outcome}">${inner(i)}</UnitTestResult>`).join('');
  const definitions = rows.map((_, i) => `<UnitTest name="Acme.Cart.Tests.CartTests.M${i}" id="t${i}"><TestMethod className="${cls}" name="${o.method ?? `M${i}`}" /></UnitTest>`).join('');
  const counters = o.counters ? `<Counters ${Object.entries(o.counters).map(([k, v]) => `${k}="${v}"`).join(' ')} />` : '';
  return `<?xml version="1.0" encoding="utf-8"?>\n<TestRun id="r" name="run" xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010"><Times start="2026-01-02T03:04:05.000Z" /><Results>${results}</Results><TestDefinitions>${definitions}</TestDefinitions><ResultSummary outcome="${o.summary ?? 'Completed'}">${counters}</ResultSummary></TestRun>`;
}

describe('the package @semspec/adapter-trx', () => {
  it('passes the conformance kit of the plugin API', () => {
    checkConformance({
      plugin,
      valid: synthetic([['Passed'], ['Failed']]),
      expected: [
        { key: { class: 'Acme.Cart.Tests.CartTests', method: 'M0', name: 'Acme.Cart.Tests.CartTests.M0' }, outcome: 'passed' },
        { key: { class: 'Acme.Cart.Tests.CartTests', method: 'M1', name: 'Acme.Cart.Tests.CartTests.M1' }, outcome: 'failed' },
      ],
      invalid: '<TestRun><Results></TestRun>',
    });
  });

  it('exports a manifest for the evidence port that reads the extension .trx', () => {
    expect(plugin.manifest).toEqual({ name: '@semspec/adapter-trx', port: 'evidence', apiVersion: '1.0.0', formats: ['.trx'], keyParts: ['class', 'method', 'name'] });
    expect(plugin.adapter).toBe(trxAdapter);
    expect(readTrx(synthetic([['Passed']])).rows).toHaveLength(1);
  });

  it('reads the TRX reports of dotnet test with the class and method key', () => {
    // dotnet-cart.trx and dotnet-orders.trx are cut copies of a real run of dotnet test on 2 invented xUnit projects.
    // The paths and the user names are scrubbed. The first file keeps the byte order mark that dotnet writes.
    const cartText = fixtureFile('dotnet-cart.trx');
    expect(cartText.startsWith('﻿')).toBe(true);
    const cart = trxAdapter.read(cartText, options('reports/cart.trx'));
    const orders = trxAdapter.read(fixtureFile('dotnet-orders.trx'), options('reports/orders.trx'));
    expect(cart.run).toEqual({ tool: 'trx', source: 'reports/cart.trx', at: '2026-11-17T23:05:25.071Z' });
    expect(cart.warnings).toEqual([]);
    expect(cart.results).toHaveLength(6);
    expect(cart.results[0]).toEqual({ key: { class: 'Shop.Cart.Tests.TotalsTests', method: 'AppliesCoupon', name: 'Shop.Cart.Tests.TotalsTests.AppliesCoupon' }, outcome: 'failed' });
    // The method has no argument list. The name keeps it.
    expect(cart.results.filter((r) => r.key.method === 'DoublesQuantity').map((r) => `${r.outcome} ${r.key.name}`)).toEqual([
      'passed Shop.Cart.Tests.TotalsTests.DoublesQuantity(qty: 1, expected: 2)', 'passed Shop.Cart.Tests.TotalsTests.DoublesQuantity(qty: 2, expected: 4)', 'failed Shop.Cart.Tests.TotalsTests.DoublesQuantity(qty: 3, expected: 5)',
    ]);
    expect(orders.results.map((r) => r.key.name)).toContain('Shop.Orders.Tests.CheckoutTests.AddsTax(region: "EU", rate: 20)');
    const all = [...cart.results, ...orders.results];
    const vote = (check: Record<string, string>) => joinCheck(check, all, { rule: 'class-method' }, trxAdapter.normalise);
    const full = 'Shop.Cart.Tests.TotalsTests';
    expect(vote({ class: full, method: 'SumsLineItems' })).toBe('passed');
    expect(vote({ class: full, method: 'AppliesCoupon' })).toBe('failed');
    expect(vote({ class: full, method: 'StacksCoupons' })).toBe('not-run');
    // The rows of a theory count together. A failing row fails the method, with or without an argument list in the check.
    expect(vote({ class: full, method: 'DoublesQuantity' })).toBe('failed');
    expect(vote({ class: full, method: 'DoublesQuantity(qty: 1, expected: 2)' })).toBe('failed');
    expect(vote({ class: 'Shop.Orders.Tests.CheckoutTests', method: 'AddsTax' })).toBe('passed');
    expect(vote({ class: 'Shop.Orders.Tests.CheckoutTests', method: 'AddsTax(region: "US", rate: 0)' })).toBe('passed');
    expect(vote({ class: full, method: 'MissingCase' })).toBe('not-run');
    expect(vote({ class: 'Shop.Billing.Tests.InvoiceTests', method: 'SumsLineItems' })).toBe('none');
    // A simple class name matches when exactly 1 full class has it.
    expect(vote({ class: 'TotalsTests', method: 'SumsLineItems' })).toBe('passed');
    expect(vote({ class: 'CheckoutTests', method: 'PlacesOrder' })).toBe('passed');
    const twin = trxAdapter.read(synthetic([['Passed']], { className: 'Shop.Other.Tests.TotalsTests', method: 'SumsLineItems' }), options('twin.trx'));
    expect(joinCheck({ class: 'TotalsTests', method: 'SumsLineItems' }, [...all, ...twin.results], { rule: 'class-method' }, trxAdapter.normalise)).toBe('not-run');
    // The reader drops 1 byte order mark and accepts a file without it.
    const plain = trxAdapter.read(cartText.slice(1), options('plain.trx'));
    expect(plain.results).toEqual(cart.results);
    // The method name of a definition can carry its arguments. The key drops them.
    const named = trxAdapter.read(synthetic([['Passed']], { method: 'Adds(a: 1)' }), options('n.trx'));
    expect(named.results[0].key.method).toBe('Adds');
    // A comma inside the type arguments of a generic class stays. A comma at the top level starts the assembly.
    expect(trxAdapter.read(synthetic([['Passed']], { className: 'Acme.PairTests&lt;Int32,String&gt;' }), options('g.trx')).results[0].key.class).toBe('Acme.PairTests<Int32,String>');
    expect(trxAdapter.read(synthetic([['Passed']], { className: 'Acme.CartTests, Acme.Cart.Tests' }), options('g.trx')).results[0].key.class).toBe('Acme.CartTests');
    // A comma inside the arguments of a parameterized fixture stays. A bracket inside a quoted argument does not hide the assembly.
    expect(trxAdapter.read(synthetic([['Passed']], { className: 'Acme.CartTests(1,2)' }), options('g.trx')).results[0].key.class).toBe('Acme.CartTests(1,2)');
    expect(trxAdapter.read(synthetic([['Passed']], { className: 'Acme.CartTests(&quot;(&quot;,2), Acme.Cart.Tests' }), options('g.trx')).results[0].key.class).toBe('Acme.CartTests("(",2)');
    // Inner results of a data driven test are no rows of their own.
    const inner = synthetic([['Failed']], { innerRows: 2 });
    expect(trxAdapter.read(inner, options('i.trx')).results).toHaveLength(1);
  });

  it('maps the TRX outcomes and rejects a TRX report with a DTD or wrong counters', () => {
    const outcomeOf = (outcome: string) => trxAdapter.read(synthetic([[outcome]]), options('o.trx')).results[0].outcome;
    expect(outcomeOf('Passed')).toBe('passed');
    for (const failing of ['Failed', 'Error', 'Timeout', 'Aborted']) expect(outcomeOf(failing)).toBe('failed');
    // Every other outcome did not run to a pass. An unknown outcome never counts as passed.
    for (const other of ['NotExecuted', 'Inconclusive', 'Pending', 'Disconnected', 'Warning', 'Completed', 'PassedButRunAborted', 'NotRunnable', 'InProgress', 'Passing', 'passed', '']) {
      if (other) expect(outcomeOf(other)).toBe('not-run');
    }
    // A result with no outcome is an error.
    expect(() => trxAdapter.read(synthetic([['Passed']]).replace(' outcome="Passed"', ''), options('o.trx'))).toThrow(/needs testId, testName and outcome/);
    // A failed or error summary with no results gives a warning. Other summaries give none.
    const empty = (summary: string) => trxAdapter.read(synthetic([], { summary }), options('empty.trx')).warnings;
    expect(empty('Failed')).toEqual(['The TRX report has the outcome Failed and no results: empty.trx']);
    expect(empty('Error')).toHaveLength(1);
    expect(empty('Completed')).toEqual([]);
    expect(trxAdapter.read(synthetic([['Passed']], { summary: 'Failed' }), options('x.trx')).warnings).toEqual([]);
    // The time of the run is the start of the run.
    expect(trxAdapter.read(synthetic([['Passed']]), options('t.trx')).run.at).toBe('2026-01-02T03:04:05.000Z');
    // A result with no definition is an error.
    expect(() => trxAdapter.read(synthetic([['Passed']]).replace(/<TestDefinitions>[\s\S]*<\/TestDefinitions>/, '<TestDefinitions />'), options('d.trx'))).toThrow(/no definition/);
    expect(() => trxAdapter.read(synthetic([['Passed']]).replace(/<TestMethod [^>]*\/>/, ''), options('d.trx'))).toThrow(/has no method/);
    // The counters must match the results. The counters that the report leaves out are not checked.
    expect(() => trxAdapter.read(synthetic([['Passed'], ['Failed']], { counters: { total: 3 } }), options('c.trx'))).toThrow(/does not match its total/);
    expect(() => trxAdapter.read(synthetic([['Passed'], ['Failed']], { counters: { passed: 2 } }), options('c.trx'))).toThrow(/passed count/);
    expect(() => trxAdapter.read(synthetic([['Passed'], ['Failed']], { counters: { failed: 0 } }), options('c.trx'))).toThrow(/failure count/);
    expect(() => trxAdapter.read(synthetic([['Passed'], ['Timeout']], { counters: { total: 2, passed: 1, failed: 0, timeout: 0 } }), options('c.trx'))).toThrow(/failure count/);
    expect(() => trxAdapter.read(synthetic([['Passed']], { counters: { total: 'many' } }), options('c.trx'))).toThrow(/Invalid TRX counter/);
    expect(trxAdapter.read(synthetic([['Passed'], ['Failed'], ['NotExecuted'], ['Timeout']], { counters: { total: 4, passed: 1, failed: 1, timeout: 1, notExecuted: 0 } }), options('c.trx')).results).toHaveLength(4);
    expect(trxAdapter.read(synthetic([['Passed']]), options('c.trx')).results).toHaveLength(1);
    // The counters of a data driven test also count its inner results. The reader does not check them, and the inner results are no rows.
    expect(trxAdapter.read(synthetic([['Passed']], { innerRows: 3, counters: { total: 4, passed: 4 } }), options('c.trx')).results).toHaveLength(1);
    // A DTD, an entity declaration or an unknown entity is an error. The text of a report is never expanded.
    const dtd = '<!DOCTYPE TestRun [<!ENTITY x "y">]>';
    expect(() => trxAdapter.read(synthetic([['Passed']]).replace('<TestRun', `${dtd}<TestRun`), options('e.trx'))).toThrow(/entity declarations are forbidden/);
    expect(() => trxAdapter.read(synthetic([['Passed']]).replace('name="M0"', 'name="&x;"'), options('e.trx'))).toThrow(/Unknown XML entity/);
    expect(trxAdapter.read(synthetic([['Passed']], { method: 'A&amp;B' }), options('e.trx')).results[0].key.method).toBe('A&B');
    // The structure must be sound: 1 root named TestRun, balanced tags, no duplicate attribute.
    for (const bad of ['', 'not xml', '<Other />', '<TestRun><Results></TestRun>', '<TestRun /><TestRun />', synthetic([['Passed']]).replace('outcome="Passed"', 'outcome="Passed" outcome="Failed"')]) {
      expect(() => trxAdapter.read(bad, options('b.trx'))).toThrow();
    }
  });
});
