// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the Vitest JSON adapter: the conformance kit and the reading of the report.
// vitest-cart.json is a real run of Vitest on an invented spec. vitest-semspec-cut.json is a cut copy of a real run of this repository.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConformance } from '@semspec/plugin-api/kit';
import { joinCheck } from '@semspec/core';
import plugin, { vitestAdapter } from '../src/index';

const repo = new URL('../../../../', import.meta.url).pathname;
const fixtureFile = (name: string) => readFileSync(join(repo, 'fixtures', 'evidence', name), 'utf8');
const options = (source: string, separator = ' > ') => ({ root: '/work/cart', separator, source });

describe('the package @semspec/adapter-vitest-json', () => {
  it('passes the conformance kit of the plugin API', () => {
    checkConformance({
      plugin,
      valid: JSON.stringify({ startTime: 0, testResults: [{ name: '/work/project/a.test.ts', status: 'passed', assertionResults: [
        { ancestorTitles: ['Cart'], title: 'adds', status: 'passed' },
        { ancestorTitles: [], title: 'breaks', status: 'failed' },
        { ancestorTitles: [], title: 'waits', status: 'pending' },
      ] }] }),
      expected: [
        { key: { file: 'a.test.ts', name: 'adds', titlePath: 'Cart > adds' }, outcome: 'passed' },
        { key: { file: 'a.test.ts', name: 'breaks', titlePath: 'breaks' }, outcome: 'failed' },
        { key: { file: 'a.test.ts', name: 'waits', titlePath: 'waits' }, outcome: 'not-run' },
      ],
      invalid: '{"testResults":[{"name":"a.ts"}]}',
      invalidMessage: /Vitest report/,
    });
  });

  it('exports a manifest for the evidence port that reads the extension .json', () => {
    expect(plugin.manifest).toEqual({ name: '@semspec/adapter-vitest-json', port: 'evidence', apiVersion: '1.0.0', formats: ['.json'], keyParts: ['file', 'name', 'titlePath'] });
    expect(plugin.adapter).toBe(vitestAdapter);
  });

  it('reads a Vitest JSON report with the title array in the key', () => {
    // vitest-cart.json is a real run of Vitest on an invented spec. vitest-semspec-cut.json is a cut copy of a real run of this repository.
    const cart = vitestAdapter.read(fixtureFile('vitest-cart.json'), { root: '/work/cart', separator: ' > ', source: 'vitest.json' });
    expect(cart.run).toEqual({ tool: 'vitest', source: 'vitest.json', at: '2026-11-03T23:57:33.950Z' });
    expect(cart.results.map((r) => `${r.outcome} ${r.key.titlePath}`)).toEqual([
      'passed Cart > adds an item', 'passed Cart > with a coupon > lowers the total', 'failed Cart > with a coupon > rejects an old coupon',
      'not-run Cart > keeps a skipped case', 'not-run Cart > handles gift cards', 'passed runs at the top level',
    ]);
    expect(cart.results[1].key).toEqual({ file: 'shapes.test.ts', name: 'lowers the total', titlePath: 'Cart > with a coupon > lowers the total' });
    // A title with the separator inside it is no problem, because the key holds the title itself.
    const odd = JSON.stringify({ testResults: [{ name: '/work/cart/a.test.ts', status: 'passed', assertionResults: [{ ancestorTitles: ['a > b'], title: 'c', status: 'passed' }] }] });
    expect(vitestAdapter.read(odd, options('o.json')).results[0].key).toMatchObject({ name: 'c', titlePath: 'a > b > c' });
    const cut = vitestAdapter.read(fixtureFile('vitest-semspec-cut.json'), { root: '/work/semspec', separator: ' > ', source: 'cut.json' });
    expect(cut.results).toHaveLength(4);
    expect(cut.results.every((r) => r.outcome === 'passed' && r.key.file === 'test/core.test.ts' && r.key.titlePath.startsWith('titles > '))).toBe(true);
    expect(joinCheck({ type: 'unit', file: 'test/core.test.ts', name: 'derives a sentence from an id' }, cut.results, { rule: 'file-name' })).toBe('passed');
    for (const bad of ['not json', '[]', '{"testResults":[{"name":"a.ts"}]}', '{"testResults":[{"name":"a.ts","assertionResults":[{"title":"x","ancestorTitles":[1],"status":"passed"}]}]}']) expect(() => vitestAdapter.read(bad, options('b.json'))).toThrow(/Vitest report/);
    const failedLoad = vitestAdapter.read(JSON.stringify({ testResults: [{ name: '/work/cart/b.test.ts', status: 'failed', assertionResults: [] }] }), options('f.json'));
    expect(failedLoad.warnings).toEqual(['The Vitest file failed to load: b.test.ts']);
  });
});
