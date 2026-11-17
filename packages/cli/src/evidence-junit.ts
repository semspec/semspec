// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The JUnit adapter of the evidence port. It reads the XML of JUnit, of node test with the JUnit reporter,
// of cargo nextest and of the JUnit reporters of Playwright and Vitest.
import { isAbsolute, relative } from 'node:path';
import { scanXml } from './xml-strict';
import { junitKey, type AdapterResult, type EvidenceAdapter, type EvidenceResult, type TestCase } from '@semspec/core';

// A suite name that looks like a source file is no title.
const FILE_LIKE = /[\\/]|\.(?:[cm]?[jt]sx?|rs|py|go|rb|php)$/;
// The reporters of Playwright and Vitest join the titles of a case in its name.
const NAME_SEPARATORS = / › | > /;

interface Suite { start: number; name: string; attrs: Record<string, string> }
export interface JUnitReport { cases: TestCase[]; at?: string }

// A strict reader for JUnit reports. DTDs and custom entities are forbidden.
export function readJUnit(xml: string): JUnitReport {
  const cases: TestCase[] = [];
  const suites: Suite[] = [];
  let current: TestCase | undefined;
  let at: number | undefined;
  const finishSuite = () => {
    const suite = suites.pop()!;
    const members = cases.slice(suite.start);
    for (const key of ['tests', 'failures', 'errors', 'skipped']) if (suite.attrs[key] !== undefined && !/^\d+$/.test(suite.attrs[key])) throw new Error('Invalid JUnit suite count.');
    if (suite.attrs.tests !== undefined && Number(suite.attrs.tests) !== members.length) throw new Error('JUnit testcase count does not match its suite.');
    if ((suite.attrs.failures !== undefined || suite.attrs.errors !== undefined) && Number(suite.attrs.failures ?? 0) + Number(suite.attrs.errors ?? 0) !== members.filter((c) => c.outcome === 'failed').length) throw new Error('JUnit failure count does not match its cases.');
    if (suite.attrs.skipped !== undefined && Number(suite.attrs.skipped) !== members.filter((c) => c.outcome === 'not-run').length) throw new Error('JUnit skip count does not match its cases.');
  };
  scanXml(xml, 'JUnit', ['testsuite', 'testsuites'], {
    open(name, attrs, parents) {
      if (name === 'testcase') {
        // node test writes a case of the top level directly in testsuites.
        if (current || !['testsuite', 'testsuites'].includes(parents.at(-1) ?? '') || !attrs.classname || !attrs.name) throw new Error('Invalid JUnit testcase.');
        const titles = suites.map((s) => s.name).filter((t) => t && !FILE_LIKE.test(t));
        current = { class: attrs.classname, method: attrs.name, name: attrs.name, titlePath: NAME_SEPARATORS.test(attrs.name) ? attrs.name.split(NAME_SEPARATORS) : [...titles, attrs.name], outcome: 'passed' };
        if (attrs.file) current.file = attrs.file;
        else {
          // Playwright writes the project before the file: "[chromium] › cart.spec.ts".
          const last = attrs.classname.split(' › ').at(-1)!;
          if (FILE_LIKE.test(last) && !/\s/.test(last)) current.file = last;
        }
        if (['status', 'disabled', 'skipped', 'result'].some((key) => attrs[key] !== undefined)) throw new Error('JUnit testcase status attributes are not supported.');
      }
      if (name === 'testsuite' || name === 'testsuites') {
        if (attrs.disabled !== undefined && attrs.disabled !== '0') throw new Error('JUnit disabled cases are not supported.');
        suites.push({ start: cases.length, name: name === 'testsuite' ? (attrs.name ?? '') : '', attrs });
        const time = attrs.timestamp ? Date.parse(attrs.timestamp) : NaN;
        if (Number.isFinite(time) && (at === undefined || time < at)) at = time;
      }
      if (!current && ['failure', 'error', 'skipped'].includes(name)) throw new Error('JUnit outcome has no testcase.');
      if (current && ['failure', 'error'].includes(name)) current.outcome = 'failed';
      if (current && name === 'skipped' && current.outcome !== 'failed') current.outcome = 'not-run';
    },
    close(name) {
      if (name === 'testcase') { cases.push(current!); current = undefined; }
      if (name === 'testsuite' || name === 'testsuites') finishSuite();
    },
  });
  return { cases, ...(at === undefined ? {} : { at: new Date(at).toISOString() }) };
}

export const parseJUnit = (xml: string): TestCase[] => readJUnit(xml).cases;

// A path in a report is absolute for most tools. The key holds it relative to root.
const relativeTo = (root: string, path: string): string => {
  if (!isAbsolute(path)) return path.replace(/^(\.\/)+/, '');
  const inside = relative(root, path);
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside.split('\\').join('/') : path;
};

export const junitAdapter: EvidenceAdapter = {
  id: 'junit',
  normalise: junitKey,
  read(text, options): AdapterResult {
    const report = readJUnit(text);
    const results: EvidenceResult[] = report.cases.map((c) => ({
      key: {
        class: c.class,
        method: c.method,
        name: c.name ?? c.method,
        ...(c.file ? { file: relativeTo(options.root, c.file) } : {}),
        ...(c.titlePath?.length ? { titlePath: c.titlePath.join(options.separator) } : {}),
      },
      outcome: c.outcome,
    }));
    return { results, run: { tool: 'junit', source: options.source, ...(report.at ? { at: report.at } : {}) }, warnings: [] };
  },
};
