// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The node:test adapter of the evidence port. It reads the TAP output of `node --test --test-reporter=tap`.
// A TAP line `ok` or `not ok` ends 1 test. The subtests of a test come before its line and have a deeper indent.
// The YAML block after a line holds `type` (test or suite) and `location` (file:line:column).
// Node prints a location only for a failed test and for a failed suite. A passed test gets the file of the failed
// test or suite in the same top-level block. A block with no location has no file, so the adapter skips its tests and warns.
import { isAbsolute, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_VERSION, definePlugin, type AdapterResult, type EvidenceAdapter, type EvidenceOutcome, type EvidenceResult } from '@semspec/plugin-api';

interface Entry {
  indent: number;
  ok: boolean;
  name: string;
  directive?: 'SKIP' | 'TODO';
  type?: string;
  failureType?: string;
  location?: string;
  children: Entry[];
}

const RESULT = /^(\s*)(not ok|ok)(?:\s+\d+)?(?:\s+-)?(?:\s+(.*))?$/;
const DIRECTIVE = /(?:^|\s)#\s*(skip|todo)\b.*$/i;

// The value of a scalar in the YAML block. Node writes single quotes. A scalar with no quotes stays as it is.
function scalar(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) { try { return JSON.parse(value) as string; } catch { return value.slice(1, -1); } }
  return value;
}

// The file of a location `path:line:column`, relative to the root when the path is inside it.
function fileOf(location: string, root: string): string | undefined {
  const m = /^(.*?)(?::\d+){1,2}$/.exec(location);
  let path = m ? m[1] : location;
  if (path.startsWith('file://')) { try { path = fileURLToPath(path); } catch { return undefined; } }
  if (!path) return undefined;
  const inside = isAbsolute(path) ? relative(root, path) : path;
  return !inside.startsWith('..') && !isAbsolute(inside) ? inside.split('\\').join('/') : path;
}

export const nodeTestAdapter: EvidenceAdapter = {
  id: 'node-test',
  read(text, options): AdapterResult {
    const lines = text.split(/\r?\n/);
    if (!lines.some((l) => /^TAP version \d+\s*$/.test(l))) throw new Error(`The node:test report ${options.source} is not TAP output: it has no line "TAP version".`);
    const stack: Entry[] = [];
    // The line after a result that opens a YAML block, and the indent of its keys.
    let current: Entry | undefined;
    let yamlIndent: number | undefined;
    let sawResult = false;
    const subtests: Record<number, string> = {};
    for (const [index, line] of lines.entries()) {
      if (current && yamlIndent === undefined && /^\s*---\s*$/.test(line)) { yamlIndent = line.length - line.trimStart().length; continue; }
      if (current && yamlIndent !== undefined) {
        if (/^\s*\.\.\.\s*$/.test(line)) { current = undefined; yamlIndent = undefined; continue; }
        const key = new RegExp(`^ {${yamlIndent}}(type|location|failureType):\\s*(.*)$`).exec(line);
        if (key) (current as any)[key[1]] = scalar(key[2]);
        continue;
      }
      current = undefined;
      const sub = /^(\s*)# Subtest:\s?(.*)$/.exec(line);
      if (sub) { subtests[sub[1].length] = sub[2]; continue; }
      const m = RESULT.exec(line);
      if (!m) continue;
      sawResult = true;
      const rest = m[3] ?? '';
      const directive = DIRECTIVE.exec(rest);
      const raw = directive ? rest.slice(0, directive.index) : rest;
      // TAP escapes a backslash and a hash sign in a name.
      const written = raw.trim().replace(/\\([\\#])/g, '$1');
      const entry: Entry = { indent: m[1].length, ok: m[2] === 'ok', name: written || subtests[m[1].length] || '', children: [] };
      if (directive) entry.directive = directive[1].toUpperCase() as 'SKIP' | 'TODO';
      if (!entry.name) throw new Error(`The node:test report ${options.source} has a test with no name: line ${index + 1}.`);
      // The entries that are deeper than this one and still free are its subtests.
      const children: Entry[] = [];
      while (stack.length && stack[stack.length - 1].indent > entry.indent) children.unshift(stack.pop() as Entry);
      entry.children = children;
      stack.push(entry);
      current = entry;
    }
    if (!sawResult && !lines.some((l) => /^1\.\.0\b/.test(l))) throw new Error(`The node:test report ${options.source} has no test line (ok or not ok).`);
    // The entries left on the stack are the top-level tests.
    const top = stack;
    const results: EvidenceResult[] = [];
    let skipped = 0;
    const firstFile = (e: Entry): string | undefined => {
      const own = e.location ? fileOf(e.location, options.root) : undefined;
      if (own) return own;
      for (const c of e.children) { const f = firstFile(c); if (f) return f; }
      return undefined;
    };
    const walk = (e: Entry, titles: string[], blockFile: string | undefined): void => {
      const path = [...titles, e.name];
      const suite = e.type === 'suite' || (e.type === undefined && e.children.length > 0);
      if (!suite) {
        const file = (e.location ? fileOf(e.location, options.root) : undefined) ?? blockFile;
        if (!file) skipped += 1;
        else {
          let outcome: EvidenceOutcome = e.ok ? 'passed' : 'failed';
          if (e.directive || e.failureType === 'cancelledByParent') outcome = 'not-run';
          results.push({ key: { file, name: e.name, titlePath: path.join(options.separator) }, outcome });
        }
      }
      for (const c of e.children) walk(c, path, blockFile);
    };
    for (const e of top) walk(e, [], firstFile(e));
    const warnings = skipped ? [`The node:test report has ${skipped} test${skipped === 1 ? '' : 's'} with no file, so the adapter skipped ${skipped === 1 ? 'it' : 'them'}. Node prints a location only for a failed test.`] : [];
    return { results, run: { tool: 'node:test', source: options.source }, warnings };
  },
};

export const plugin = definePlugin({
  manifest: { name: '@semspec/adapter-node-test', port: 'evidence', apiVersion: API_VERSION, formats: ['.tap', '.txt'], keyParts: ['file', 'name', 'titlePath'] },
  adapter: nodeTestAdapter,
});
export default plugin;
