// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The check command. It reads the inputs with the rules of build, adds the gates of the profile
// and returns 1 finding for each problem. It never throws for a problem of the inputs.
import { realpathSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildModel, checkCrossLinks, countText, gateFindings, indexGraphs, ruleWarnings, validateGraph, type Graph, type Model, type Profile, type WorkspaceGraph } from '@semspec/core';
import { gateKey } from './check-baseline';
import { readInput } from './input';
import { validateProfile } from './validate';
import { resolveVocabularyFiles } from './vocabulary';
import { readGraphFolder } from './yaml';
import { validateWorkspace, viewGraphProblem, type ViewFile } from './workspace';
import { verifiedGraph } from './test-record';
import { withSignoffHashes } from './signoff';
import { verifySignoffs } from './signoff-verify';

export interface Finding {
  level: 'error' | 'warning';
  subject: string;
  message: string;
  // The gate kind, for a finding that a gate of the profile makes.
  gate?: string;
  // The stable key of a gate finding. It is set only when the command has a baseline option.
  key?: string;
}

export interface CheckArgs {
  graph?: string;
  profile?: string;
  workspace?: string;
  exclude: string[];
  // The files that changed. Undefined means all files.
  changed?: string[];
  json: boolean;
  strict: boolean;
  // The baseline file to compare with.
  baseline?: string;
  // The baseline file to write.
  writeBaseline?: string;
}

// A wrong use of the command. The command exits with code 2.
export class UsageError extends Error {}

const message = (e: unknown) => (e as Error).message.replace(/\s*\n\s*/g, ' ');

// Reads the arguments after `check`. `--changed` takes all values up to the next option, and can take none.
export function parseCheckArgs(args: string[]): CheckArgs {
  const out: CheckArgs = { exclude: [], json: false, strict: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') out.json = true;
    else if (a === '--strict') out.strict = true;
    else if (a === '--changed') {
      out.changed ??= [];
      while (i + 1 < args.length && !args[i + 1].startsWith('--')) out.changed.push(args[++i]);
    } else if (a === '--graph' || a === '--profile' || a === '--workspace' || a === '--exclude' || a === '--baseline' || a === '--write-baseline') {
      const value = args[++i];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`The option ${a} needs a value.`);
      if (a === '--exclude') out.exclude.push(value);
      else if (a === '--write-baseline') out.writeBaseline = value;
      else out[a.slice(2) as 'graph' | 'profile' | 'workspace' | 'baseline'] = value;
    } else throw new UsageError(a.startsWith('--') ? `Unknown option "${a}".` : `Unexpected argument "${a}".`);
  }
  if (out.baseline !== undefined && out.writeBaseline !== undefined) throw new UsageError('The option --baseline cannot combine with --write-baseline.');
  if (out.workspace !== undefined) {
    if (out.graph !== undefined || out.profile !== undefined || out.exclude.length) throw new UsageError('The option --workspace cannot combine with --graph, --profile or --exclude.');
  } else if (!out.graph || !out.profile) throw new UsageError('The options --graph and --profile are required, or the option --workspace.');
  return out;
}

// The absolute path with no symbolic link, so that 2 spellings of 1 file are equal.
const canonical = (path: string): string => {
  try {
    return realpathSync(resolve(path));
  } catch {
    return resolve(path);
  }
};

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

// The file of a message that starts with a file label, for example `File "a.yaml", node 1 has no "id"`.
const labelFile = (text: string): string | undefined => /^File "([^"]+)"/.exec(text)?.[1];

interface Loaded {
  graph: Graph;
  profile: Profile;
  model: Model;
  // The absolute path of the file of each node. An embedded node has the file of its owner.
  files: Map<string, string>;
}

// Checks 1 graph and its profile. `loaded` is set only when the inputs have no error.
function checkGraph(graphPath: string, profilePath: string, exclude: string[]): { findings: Finding[]; loaded?: Loaded } {
  const findings: Finding[] = [];
  const error = (subject: string, text: string) => findings.push({ level: 'error', subject, message: text });
  let profile: Profile;
  try {
    const read = resolveVocabularyFiles(readInput(profilePath, 'profile'), profilePath);
    const problems = read.errors.length ? read.errors : validateProfile(read.profile, undefined, dirname(resolve(profilePath)));
    if (problems.length) {
      problems.forEach((p) => error(profilePath, p));
      return { findings };
    }
    profile = read.profile as Profile;
  } catch (e) {
    error(profilePath, message(e));
    return { findings };
  }
  let graph: Graph;
  let labels: string[] | undefined;
  try {
    if (isDirectory(graphPath)) {
      const folder = readGraphFolder(graphPath, profile, exclude);
      ({ graph, labels } = folder);
      folder.warnings.forEach((w) => findings.push({ level: 'warning', subject: graphPath, message: w }));
    } else {
      graph = readInput(graphPath, 'graph') as Graph;
      if (exclude.length) findings.push({ level: 'warning', subject: graphPath, message: 'The option --exclude has no effect because the graph is a file, not a folder.' });
    }
  } catch (e) {
    error(graphPath, message(e));
    return { findings };
  }
  const checked = validateGraph(graph, profile, labels);
  checked.errors.forEach((m) => error(labelFile(m) ?? graphPath, m));
  checked.warnings.forEach((m) => findings.push({ level: 'warning', subject: labelFile(m) ?? graphPath, message: m }));
  if (checked.errors.length) return { findings };
  try {
    const verified = verifiedGraph(graph, profile, profilePath, graphPath);
    graph = verified.graph;
    verified.warnings.forEach((warning) => findings.push({ level: 'warning', subject: graphPath, message: warning }));
  } catch (e) {
    error(graphPath, message(e));
    return { findings };
  }
  graph = withSignoffHashes(graph, profile, profilePath);
  const model = buildModel(graph, profile);
  const files = new Map<string, string>();
  const list = graph[profile.source.nodes] as Record<string, unknown>[];
  list.forEach((n, i) => {
    const file = labels ? labelFile(labels[i]) : graphPath;
    if (file !== undefined && typeof n[profile.source.id] === 'string') files.set(n[profile.source.id] as string, canonical(file));
  });
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  for (const n of model.nodes) {
    let id: string | undefined = n.id;
    for (let hops = 0; id !== undefined && !files.has(id) && hops < byId.size; hops++) id = byId.get(id)?.parents[0];
    if (id !== undefined && id !== n.id && files.has(id)) files.set(n.id, files.get(id)!);
  }
  return { findings, loaded: { graph, profile, model, files } };
}

export interface CheckRun {
  // What the check reports. `changed` limits the gate findings to the nodes of those files.
  findings: Finding[];
  // Every gate finding of the whole graph, with its key, whatever `changed` says. It is empty when the command has no baseline option.
  all: Finding[];
}

// Runs the check. `changed` limits the gate findings to the nodes of those files. A rule error always counts.
export function checkInputs(args: CheckArgs): Finding[] {
  return checkRun(args).findings;
}

export function checkRun(args: CheckArgs): CheckRun {
  const findings: Finding[] = [];
  const all: Finding[] = [];
  const keyed = args.baseline !== undefined || args.writeBaseline !== undefined;
  const graphs: { id: string; label: string; loaded: Loaded; profilePath: string; graphPath: string }[] = [];
  let failed = false;
  let sources: string[];
  if (args.workspace !== undefined) {
    sources = [canonical(args.workspace)];
    let file: unknown;
    try {
      file = readInput(args.workspace, 'workspace');
    } catch (e) {
      return { findings: [{ level: 'error', subject: args.workspace, message: message(e) }], all };
    }
    const base = dirname(resolve(args.workspace));
    const problems = validateWorkspace(file, undefined, base);
    if (problems.length) return { findings: problems.map((m) => ({ level: 'error' as const, subject: args.workspace!, message: m })), all };
    for (const g of (file as { graphs: { id: string; label: string; graph: string; profile: string; exclude?: string[] }[] }).graphs) {
      const profilePath = resolve(base, g.profile);
      const result = checkGraph(resolve(base, g.graph), profilePath, g.exclude ?? []);
      findings.push(...result.findings);
      if (result.loaded) graphs.push({ id: g.id, label: g.label, loaded: result.loaded, profilePath, graphPath: resolve(base, g.graph) });
      else failed = true;
    }
    // A graph must fit the profile of each view, as in the build.
    for (const v of (file as { views?: ViewFile[] }).views ?? []) {
      const loaded = graphs.find((g) => g.id === v.graph)?.loaded;
      if (!loaded) continue;
      const problem = viewGraphProblem(v, loaded.graph, base);
      if (problem !== undefined) {
        findings.push({ level: 'error', subject: args.workspace!, message: `View "${v.id}": ${problem}` });
        failed = true;
      }
    }
    if (!failed) {
      const workspaceGraphs: WorkspaceGraph[] = graphs.map((g) => ({ id: g.id, label: g.label, model: g.loaded.model }));
      const cross = checkCrossLinks(workspaceGraphs);
      cross.errors.forEach((m) => findings.push({ level: 'error', subject: args.workspace!, message: m }));
      cross.warnings.forEach((m) => findings.push({ level: 'warning', subject: args.workspace!, message: m }));
    }
  } else {
    const result = checkGraph(args.graph!, args.profile!, args.exclude);
    findings.push(...result.findings);
    sources = [canonical(args.profile!)];
    if (result.loaded) graphs.push({ id: 'graph', label: result.loaded.profile.project, loaded: result.loaded, profilePath: args.profile!, graphPath: args.graph! });
  }
  // A graph with an error has no gate findings, because its model is not reliable.
  if (findings.some((f) => f.level === 'error') || !graphs.length) return { findings, all };
  const changed = args.changed && new Set(args.changed.map(canonical));
  const everything = !changed || sources.concat(graphs.map((g) => canonical(g.profilePath))).some((s) => changed.has(s));
  const single = args.workspace === undefined;
  const indexes = indexGraphs(graphs.map((g) => ({ id: g.id, label: g.label, model: g.loaded.model })));
  for (const f of gateFindings(indexes)) {
    const file = graphs.find((g) => g.id === f.graph)?.loaded.files.get(f.node);
    const found: Finding = { level: 'error', subject: single ? f.node : `${f.graph}:${f.node}`, message: f.message, gate: f.gate, ...(keyed ? { key: gateKey(f.gate, single ? undefined : f.graph, f.node, f.detail) } : {}) };
    if (keyed) all.push(found);
    if (!everything && (file === undefined || !changed!.has(file))) continue;
    findings.push(found);
  }
  // The commit of each sign-off entry. A finding about 1 node counts for the changed files like a gate finding.
  for (const g of graphs) {
    if (!g.loaded.profile.signoff) continue;
    for (const f of verifySignoffs({ profile: g.loaded.profile, model: g.loaded.model, files: g.loaded.files })) {
      if (f.node !== undefined && !everything && !changed!.has(g.loaded.files.get(f.node) ?? '')) continue;
      findings.push({ level: f.level, subject: f.node === undefined ? g.graphPath : single ? f.node : `${g.id}:${f.node}`, message: f.message });
    }
  }
  // A finding of a rule that `gates.fail` does not list is a warning.
  for (const f of ruleWarnings(indexes)) {
    const file = graphs.find((g) => g.id === f.graph)?.loaded.files.get(f.node);
    if (!everything && (file === undefined || !changed!.has(file))) continue;
    findings.push({ level: 'warning', subject: single ? f.node : `${f.graph}:${f.node}`, message: f.message });
  }
  return { findings, all };
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function sortFindings(findings: Finding[]): Finding[] {
  const rank = (f: Finding) => (f.level === 'error' ? 0 : 1);
  return [...findings].sort((a, b) => rank(a) - rank(b) || compare(a.subject, b.subject) || compare(a.message, b.message));
}

export const exitCode = (findings: Finding[], strict: boolean): number => (findings.some((f) => f.level === 'error' || (strict && f.level === 'warning')) ? 1 : 0);

// What a comparison with a baseline file found.
export interface BaselineInfo {
  file: string;
  // The number of gate findings that the baseline holds.
  known: number;
  // The keys that the baseline holds and the check no longer finds.
  fixed: string[];
}

// The text of the result: 1 line for each finding, the lines of the baseline and a summary line.
export function formatFindings(findings: Finding[], strict: boolean, baseline?: BaselineInfo): string {
  const errors = findings.filter((f) => f.level === 'error').length;
  const warnings = findings.length - errors;
  const lines = findings.map((f) => `${f.level} ${f.subject}: ${f.message.replace(/\s*\n\s*/g, ' ')}`);
  if (baseline) {
    lines.push(`baseline ${baseline.file}: ${countText(baseline.known, 'known finding', 'known findings')} skipped, ${countText(baseline.fixed.length, 'finding', 'findings')} fixed.`);
    lines.push(...baseline.fixed.map((k) => `fixed ${k}`));
    if (baseline.fixed.length) lines.push('Run the check with --write-baseline to remove the fixed findings from the baseline.');
  }
  lines.push(`${exitCode(findings, strict) ? 'check failed' : 'check passed'}: ${countText(errors, 'error', 'errors')}, ${countText(warnings, 'warning', 'warnings')}`);
  return lines.join('\n');
}

export function formatJson(findings: Finding[], strict: boolean, baseline?: BaselineInfo): string {
  const errors = findings.filter((f) => f.level === 'error').length;
  return JSON.stringify({ ok: exitCode(findings, strict) === 0, strict, errors, warnings: findings.length - errors, findings, ...(baseline ? { baseline } : {}) });
}
