// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The Go test adapter of the evidence port. It reads the output of `go test -json` (the format of `go tool test2json`).
// The output has 1 JSON event on each line. An event with a `Test` and the action pass, fail or skip ends 1 test.
// The key holds the package as `class` and `file`, and the test as `method` and `name`.
// A subtest is named `Parent/Sub`. Its title path splits the name at the slashes and joins the parts with the separator.
import { API_VERSION, definePlugin, type AdapterResult, type EvidenceAdapter, type EvidenceOutcome, type EvidenceResult } from '@semspec/plugin-api';

const ENDS: Record<string, EvidenceOutcome> = { pass: 'passed', fail: 'failed', skip: 'not-run' };

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export const goTestAdapter: EvidenceAdapter = {
  id: 'go-test-json',
  read(text, options): AdapterResult {
    const results: EvidenceResult[] = [];
    const warnings: string[] = [];
    // The tests that started and did not end, by package and test.
    const running = new Map<string, { pkg: string; test: string }>();
    let events = 0;
    let at: string | undefined;
    text.split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      let event: unknown;
      try { event = JSON.parse(line); } catch { throw new Error(`The Go test report ${options.source} has a line that is not JSON: line ${index + 1}.`); }
      if (!isObject(event) || typeof event.Action !== 'string' || !event.Action) throw new Error(`The Go test report ${options.source} has a line with no Action: line ${index + 1}.`);
      events += 1;
      if (at === undefined && typeof event.Time === 'string' && !Number.isNaN(Date.parse(event.Time))) at = new Date(event.Time).toISOString();
      if (typeof event.Test !== 'string' || !event.Test) return;
      if (typeof event.Package !== 'string' || !event.Package) throw new Error(`The Go test report ${options.source} has a test event with no Package: line ${index + 1}.`);
      const id = `${event.Package}\n${event.Test}`;
      if (event.Action === 'run') { running.set(id, { pkg: event.Package, test: event.Test }); return; }
      const outcome = ENDS[event.Action];
      if (!outcome) return;
      running.delete(id);
      results.push({
        key: { class: event.Package, method: event.Test, file: event.Package, name: event.Test, titlePath: event.Test.split('/').join(options.separator) },
        outcome,
      });
    });
    if (!events) throw new Error(`The Go test report ${options.source} has no events.`);
    // A test that started and did not end (a panic, a timeout or a cut file) is not-run.
    for (const { pkg, test } of running.values()) {
      warnings.push(`The Go test did not end: ${pkg} ${test}`);
      results.push({ key: { class: pkg, method: test, file: pkg, name: test, titlePath: test.split('/').join(options.separator) }, outcome: 'not-run' });
    }
    return { results, run: { tool: 'go test', source: options.source, ...(at ? { at } : {}) }, warnings };
  },
};

export const plugin = definePlugin({
  manifest: { name: '@semspec/adapter-go-test-json', port: 'evidence', apiVersion: API_VERSION, formats: ['.json', '.jsonl', '.ndjson'], keyParts: ['class', 'method', 'file', 'name', 'titlePath'] },
  adapter: goTestAdapter,
});
export default plugin;
