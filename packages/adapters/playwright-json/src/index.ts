// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The Playwright JSON adapter of the evidence port. It reads the report of the JSON reporter of Playwright.
// The report nests suites. A suite holds specs and suites. A spec holds 1 test for each project. A test holds 1 result for each try.
// A file is the first level of suites. The groups below it (`test.describe`) and the title of the spec make the title path.
// The adapter gives 1 result for each test of a project, and it takes the outcome from the last try:
//   a test that passed on a retry (flaky) is passed, a test that failed on its last try is failed, a skipped test is not-run.
// The key has no project. The tests of all projects with the same file and title join into 1 key, and the port gives
// failed when 1 project failed, passed when all projects passed, and not-run in all other cases.
import { isAbsolute, relative, resolve } from 'node:path';
import { API_VERSION, definePlugin, type AdapterResult, type EvidenceAdapter, type EvidenceOutcome, type EvidenceResult } from '@semspec/plugin-api';

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

// The status of a test in the report: expected, unexpected, flaky or skipped.
const BY_TEST_STATUS: Record<string, EvidenceOutcome> = { expected: 'passed', flaky: 'passed', unexpected: 'failed', skipped: 'not-run' };
// The status of 1 try.
const BY_TRY_STATUS: Record<string, EvidenceOutcome> = { passed: 'passed', failed: 'failed', timedOut: 'failed', interrupted: 'failed', skipped: 'not-run' };

export const playwrightAdapter: EvidenceAdapter = {
  id: 'playwright-json',
  read(text, options): AdapterResult {
    const bad = (problem: string): never => { throw new Error(`The Playwright report ${options.source} ${problem}`); };
    let report: unknown;
    try { report = JSON.parse(text); } catch { return bad('is not valid JSON.'); }
    if (!isObject(report) || !Array.isArray(report.suites)) return bad('has no suites list.');
    // The folder that the files of a project are relative to: the testDir of the project, or the rootDir of the report.
    const config = isObject(report.config) ? report.config : {};
    const rootDir = typeof config.rootDir === 'string' ? config.rootDir : undefined;
    const dirOfProject = new Map<string, string>();
    for (const p of Array.isArray(config.projects) ? config.projects : []) {
      if (isObject(p) && typeof p.testDir === 'string') for (const id of [p.id, p.name]) if (typeof id === 'string') dirOfProject.set(id, p.testDir);
    }
    const fileOf = (file: string, project: unknown): string => {
      const dir = (typeof project === 'string' ? dirOfProject.get(project) : undefined) ?? rootDir;
      const absolute = isAbsolute(file) ? file : dir && isAbsolute(dir) ? resolve(dir, file) : undefined;
      if (!absolute) return file;
      const inside = relative(options.root, absolute);
      return !inside.startsWith('..') && !isAbsolute(inside) ? inside.split('\\').join('/') : file;
    };
    const results: EvidenceResult[] = [];
    const warnings: string[] = [];
    const visit = (suite: unknown, groups: string[], depth: number): void => {
      if (!isObject(suite) || typeof suite.title !== 'string') return bad('has a suite with no title.');
      if (suite.specs !== undefined && !Array.isArray(suite.specs)) return bad('has a suite with a specs value that is not a list.');
      if (suite.suites !== undefined && !Array.isArray(suite.suites)) return bad('has a suite with a suites value that is not a list.');
      // The suite at the first level is the file. Its title is the file name, so it is no group.
      const here = depth === 0 ? groups : [...groups, suite.title];
      for (const spec of suite.specs ?? []) {
        if (!isObject(spec) || typeof spec.title !== 'string' || typeof spec.file !== 'string' || !spec.file || !Array.isArray(spec.tests)) return bad('has a spec with no title, file or tests list.');
        for (const test of spec.tests) {
          if (!isObject(test) || !Array.isArray(test.results)) return bad(`has a test with no results list in the spec "${spec.title}".`);
          const last = test.results.at(-1);
          let outcome: EvidenceOutcome | undefined = typeof test.status === 'string' ? BY_TEST_STATUS[test.status] : undefined;
          // A report with no status of the test: the last try decides. A test with no try did not run.
          if (outcome === undefined) outcome = isObject(last) && typeof last.status === 'string' ? BY_TRY_STATUS[last.status] ?? 'not-run' : 'not-run';
          results.push({
            key: { file: fileOf(spec.file, test.projectId ?? test.projectName), name: spec.title, titlePath: [...here, spec.title].join(options.separator) },
            outcome,
          });
        }
      }
      for (const child of suite.suites ?? []) visit(child, here, depth + 1);
    };
    for (const suite of report.suites) visit(suite, [], 0);
    if (Array.isArray(report.errors) && report.errors.length) warnings.push(`The Playwright run had ${report.errors.length} error${report.errors.length === 1 ? '' : 's'} outside of the tests.`);
    const stats = isObject(report.stats) ? report.stats : {};
    const at = typeof stats.startTime === 'string' && !Number.isNaN(Date.parse(stats.startTime)) ? new Date(stats.startTime).toISOString() : undefined;
    return { results, run: { tool: 'playwright', source: options.source, ...(at ? { at } : {}) }, warnings };
  },
};

export const plugin = definePlugin({
  manifest: { name: '@semspec/adapter-playwright-json', port: 'evidence', apiVersion: API_VERSION, formats: ['.json'], keyParts: ['file', 'name', 'titlePath'] },
  adapter: playwrightAdapter,
});
export default plugin;
