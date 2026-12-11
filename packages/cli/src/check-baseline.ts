// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The baseline of the check command: a JSON file with the keys of the gate findings that a project accepts for now.
// The file is an object of lists: the gate kind is the name of a list, and the keys of its findings are the items.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Finding } from './check';

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// The key of a gate finding. It holds the gate kind, the graph id in a workspace, the node id and the parts of the detail.
// Each part is percent-encoded, so a `:` or a `%` in an id cannot join 2 parts. 2 different findings never share a key.
// It holds no file path, no line number and no title, so a move of a node or an edit of its title does not change it.
export function gateKey(gate: string, graph: string | undefined, node: string, detail: string[]): string {
  return [gate, ...(graph === undefined ? [] : [graph]), node, ...(detail.length ? detail : [''])].map(encodeURIComponent).join(':');
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// The text of the baseline file for these findings: the keys, sorted, in 1 list for each gate kind, with the gate kinds sorted too.
// A Map groups the findings, so a gate kind such as `constructor` or `__proto__` is a plain name.
export function baselineText(findings: Finding[]): string {
  const lists = new Map<string, Set<string>>();
  for (const f of findings) {
    if (f.gate === undefined || f.key === undefined) continue;
    if (!lists.has(f.gate)) lists.set(f.gate, new Set());
    lists.get(f.gate)!.add(f.key);
  }
  const entries = [...lists.keys()].sort(order).map((gate) => `  ${JSON.stringify(gate)}: [\n${[...lists.get(gate)!].sort(order).map((k) => `    ${JSON.stringify(k)}`).join(',\n')}\n  ]`);
  return entries.length ? `{\n${entries.join(',\n')}\n}\n` : '{}\n';
}

// The keys of a baseline file. It throws an error with a message for the user.
export function readBaseline(path: string): Set<string> {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`Cannot read the baseline "${path}": ${(e as Error).message}`);
  }
  if (!isObject(data)) throw new Error(`The baseline "${path}" must be an object of lists of keys.`);
  const keys = new Set<string>();
  for (const [gate, list] of Object.entries(data)) {
    if (!Array.isArray(list) || list.some((k) => typeof k !== 'string')) throw new Error(`The baseline "${path}" must hold a list of text keys for the gate "${gate}".`);
    for (const k of list as string[]) keys.add(k);
  }
  return keys;
}

const readOrEmpty = (file: string): Set<string> => {
  try {
    return readBaseline(file);
  } catch {
    return new Set();
  }
};

// Writes the baseline file for the findings. It returns the number of keys in the file,
// and the number of keys that the old file held and the new file does not.
export function writeBaseline(path: string, findings: Finding[]): { written: number; removed: number } {
  const file = resolve(path);
  const before = existsSync(file) ? readOrEmpty(file) : new Set<string>();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, baselineText(findings));
  const now = new Set(findings.flatMap((f) => (f.key === undefined ? [] : [f.key])));
  return { written: now.size, removed: [...before].filter((k) => !now.has(k)).length };
}

export interface BaselineResult {
  // The findings with the known gate findings removed.
  findings: Finding[];
  // The number of gate findings that the baseline holds.
  known: number;
  // The keys that the baseline holds and the check no longer finds, sorted.
  fixed: string[];
}

// Removes the gate findings that the baseline holds. `all` holds every gate finding, also the findings that `--changed` left out,
// so a key of a file that did not change is not reported as fixed.
export function applyBaseline(findings: Finding[], all: Finding[], baseline: Set<string>): BaselineResult {
  const current = new Set(all.flatMap((f) => (f.key === undefined ? [] : [f.key])));
  const kept = findings.filter((f) => f.key === undefined || !baseline.has(f.key));
  return { findings: kept, known: findings.length - kept.length, fixed: [...baseline].filter((k) => !current.has(k)).sort() };
}
