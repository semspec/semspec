// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The TRX adapter of the evidence port. It reads the Visual Studio test reports that `dotnet test --logger trx` writes.
// A result (UnitTestResult) names its test by id. The definition (UnitTest) of that id holds the class and the method.
// The key holds the full class name, the method without its argument list, and the test name with the arguments.
import { API_VERSION, definePlugin, type AdapterResult, type EvidenceAdapter, type EvidenceOutcome, type EvidenceResult } from '@semspec/plugin-api';
import { scanXml } from '@semspec/plugin-api/xml';

const OUTCOMES: Record<string, EvidenceOutcome> = { Passed: 'passed', Failed: 'failed', Error: 'failed', Timeout: 'failed', Aborted: 'failed' };
const FAILING = ['failed', 'error', 'timeout', 'aborted'];
const COUNTS = ['total', 'passed', ...FAILING];

// A method name has no "(" of its own. A theory row can carry its arguments in the name.
const noArguments = (method: string): string => method.replace(/\([\s\S]*\)$/, '');

// An older writer can add the assembly after a comma. A comma inside the type arguments of a generic class stays.
// A comma inside the arguments of a parameterized fixture, such as Acme.CartTests(1,2), also stays.
// A bracket inside a quoted string argument does not change the depth.
const noAssembly = (className: string): string => {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < className.length; i++) {
    const ch = className[i];
    if (quoted) {
      if (ch === '\\') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '<' || ch === '[' || ch === '(') depth++;
    else if (ch === '>' || ch === ']' || ch === ')') depth--;
    else if (ch === ',' && depth === 0) return className.slice(0, i).trim();
  }
  return className.trim();
};

interface Definition { name: string; className?: string; method?: string }
interface Row { testId: string; testName: string; outcome: string }
export interface TrxReport { rows: Row[]; definitions: Map<string, Definition>; at?: string; summary?: string; counters: Record<string, string>; inner: boolean }

// A strict reader. The rows are the UnitTestResult elements of the Results list. Inner results of a data driven test are not rows.
export function readTrx(text: string): TrxReport {
  const rows: Row[] = [];
  const definitions = new Map<string, Definition>();
  const counters: Record<string, string> = {};
  let current: Definition | undefined;
  let at: string | undefined;
  let summary: string | undefined;
  let inner = false;
  const under = (parents: string[], ...path: string[]) => parents.length === path.length && path.every((p, i) => parents[i] === p);
  // The reader drops 1 byte order mark. Visual Studio and dotnet write it.
  scanXml(text.replace(/^\uFEFF/, ''), 'TRX', ['TestRun'], {
    open(name, attrs, parents) {
      if (name === 'Times' && under(parents, 'TestRun')) {
        const start = attrs.start ? Date.parse(attrs.start) : NaN;
        if (Number.isFinite(start)) at = new Date(start).toISOString();
      } else if (name === 'UnitTestResult' && under(parents, 'TestRun', 'Results')) {
        if (!attrs.testId || !attrs.testName || !attrs.outcome) throw new Error('Invalid TRX result: it needs testId, testName and outcome.');
        rows.push({ testId: attrs.testId, testName: attrs.testName, outcome: attrs.outcome });
      } else if (name === 'UnitTestResult' && parents.includes('InnerResults')) {
        inner = true;
      } else if (name === 'UnitTest' && under(parents, 'TestRun', 'TestDefinitions')) {
        if (!attrs.id || !attrs.name || definitions.has(attrs.id)) throw new Error('Invalid TRX test definition.');
        current = { name: attrs.name };
        definitions.set(attrs.id, current);
      } else if (name === 'TestMethod' && under(parents, 'TestRun', 'TestDefinitions', 'UnitTest')) {
        if (!attrs.className || !attrs.name) throw new Error('Invalid TRX test method: it needs className and name.');
        current!.className = noAssembly(attrs.className);
        current!.method = attrs.name;
      } else if (name === 'ResultSummary' && under(parents, 'TestRun')) summary = attrs.outcome ?? '';
      else if (name === 'Counters' && under(parents, 'TestRun', 'ResultSummary')) Object.assign(counters, attrs);
    },
    close(name, parents) {
      if (name === 'UnitTest' && under(parents, 'TestRun', 'TestDefinitions')) current = undefined;
    },
  });
  return { rows, definitions, counters, inner, ...(at ? { at } : {}), ...(summary === undefined ? {} : { summary }) };
}

// A counter that the report writes must match the results. A counter that the report leaves out is not checked.
// The counters of a report with inner results of a data driven test also count those inner results, so they are not checked.
function checkCounters(report: TrxReport, outcomes: EvidenceOutcome[]): void {
  if (report.inner) return;
  const c = report.counters;
  for (const key of COUNTS) if (c[key] !== undefined && !/^\d+$/.test(c[key])) throw new Error('Invalid TRX counter.');
  const count = (...keys: string[]) => keys.reduce((sum, k) => sum + Number(c[k] ?? 0), 0);
  if (c.total !== undefined && Number(c.total) !== outcomes.length) throw new Error('TRX result count does not match its total.');
  if (c.passed !== undefined && Number(c.passed) !== report.rows.filter((r) => r.outcome === 'Passed').length) throw new Error('TRX passed count does not match its results.');
  if (FAILING.some((k) => c[k] !== undefined) && count(...FAILING) !== outcomes.filter((o) => o === 'failed').length) throw new Error('TRX failure count does not match its results.');
}

export const trxAdapter: EvidenceAdapter = {
  id: 'trx',
  normalise: (key) => (key.method === undefined ? key : { ...key, method: noArguments(key.method) }),
  read(text, options): AdapterResult {
    const report = readTrx(text);
    const results: EvidenceResult[] = report.rows.map((row) => {
      const test = report.definitions.get(row.testId);
      if (!test) throw new Error(`A TRX result refers to a test with no definition: ${row.testId}`);
      if (!test.className || !test.method) throw new Error(`A TRX test has no method: ${test.name}`);
      // An outcome that the map does not know did not pass. It stays not-run.
      return { key: { class: test.className, method: noArguments(test.method), name: row.testName }, outcome: OUTCOMES[row.outcome] ?? 'not-run' };
    });
    checkCounters(report, results.map((r) => r.outcome));
    const warnings = !results.length && report.summary && ['Failed', 'Error'].includes(report.summary) ? [`The TRX report has the outcome ${report.summary} and no results: ${options.source}`] : [];
    return { results, run: { tool: 'trx', source: options.source, ...(report.at ? { at: report.at } : {}) }, warnings };
  },
};

export const plugin = definePlugin({
  manifest: { name: '@semspec/adapter-trx', port: 'evidence', apiVersion: API_VERSION, formats: ['.trx'], keyParts: ['class', 'method', 'name'] },
  adapter: trxAdapter,
});
export default plugin;
