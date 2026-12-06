// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The store of the decisions. It reads and appends the event log, and writes the decision node files.
// The log is a JSON Lines file with 1 event for each line. The store only appends to it.
// A node file is YAML in the graph folder: <folder>/<id>.yaml. A later answer rewrites the file.
// 1 writer at a time works on a log, across processes. The writer holds the lock file <log>.lock for the whole read, plan and write.
// The log is the truth. A node file that lacks the last answer of the log is written again from the log.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { buildIndex, buildModel, decisionAnswerEvent, decisionChoiceChecker, decisionEventProblem, decisionNode, decisionNodeFileProblem, decisionNodeIsCurrent, decisionNodeProblems, foldDecisions, SAFE_DECISION_ID, type Decision, type DecisionEvent, type DecisionsSpec, type Graph, type Index, type Profile } from '@semspec/core';
import type { DecisionStore, LoadedGraph } from '@semspec/mcp';
import { parse, stringify } from 'yaml';
import { loadInputs } from './inputs';
import { excludeMatcher, isExcluded } from './yaml';

// What the store needs to know about 1 graph.
export interface DecisionTarget {
  // The graph folder.
  graphPath: string;
  // The folder of the profile file. The log path is relative to it.
  profileDir: string;
  profile: Profile;
  // The exclude patterns of the graph. The store refuses a node file that a pattern matches.
  exclude?: string[];
  // Changes the wait for the lock. A test sets it.
  lock?: Partial<LockOptions>;
}

// How a writer waits for the lock of a log.
export interface LockOptions {
  // The time that a writer waits for the lock, in ms. 0 tries once.
  timeoutMs: number;
  // The pause between 2 tries, in ms.
  pollMs: number;
  // A lock file older than this is stale, in ms.
  staleMs: number;
  // The clock, in ms.
  now: () => number;
  // True when the process with this id runs.
  alive: (pid: number) => boolean;
  // What the lock protects, for the message of a lock that stays. The default is the decision log.
  what: string;
}

const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

const LOCK_DEFAULTS: LockOptions = { timeoutMs: 5000, pollMs: 10, staleMs: 30_000, now: () => Date.now(), alive: processAlive, what: 'decision log' };

// Waits without a busy loop.
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// The lock files that this process holds, so a nested call does not wait for its own lock.
const held = new Set<string>();

// Runs `fn` while it holds the lock file `<path>`. The file is created with the exclusive flag and removed at the end.
// A waiter tries again until the time limit and then throws. A stale lock is taken over: its file is older than the time limit, or its process no longer exists.
export function withLockFile<T>(path: string, fn: () => T, options: Partial<LockOptions> = {}): T {
  if (held.has(path)) return fn();
  const o = { ...LOCK_DEFAULTS, ...options };
  const start = o.now();
  for (;;) {
    try {
      writeFileSync(path, JSON.stringify({ pid: process.pid, time: new Date(o.now()).toISOString() }), { flag: 'wx' });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    if (takeOverStale(path, o)) continue;
    if (o.now() - start >= o.timeoutMs) {
      throw new Error(`Another process holds the lock "${path}" of the ${o.what}. It did not finish in ${o.timeoutMs} ms. Try again. If no process runs a decision tool, delete the lock file.`);
    }
    pause(o.pollMs);
  }
  held.add(path);
  try {
    return fn();
  } finally {
    held.delete(path);
    rmSync(path, { force: true });
  }
}

// Removes the lock file when it is stale. It returns true when the file is gone, so the caller tries to take the lock at once.
function takeOverStale(path: string, o: LockOptions): boolean {
  let text: string;
  let age: number;
  try {
    text = readFileSync(path, 'utf8');
    age = o.now() - statSync(path).mtimeMs;
  } catch {
    return true;
  }
  let pid: unknown;
  try {
    pid = (JSON.parse(text) as { pid?: unknown }).pid;
  } catch {
    pid = undefined;
  }
  const dead = typeof pid === 'number' && !o.alive(pid);
  if (!dead && age <= o.staleMs) return false;
  // Another waiter can take over first. The file must still hold the same text.
  try {
    if (readFileSync(path, 'utf8') === text) rmSync(path, { force: true });
  } catch {
    // The file is gone.
  }
  return true;
}

// Runs `fn` as the only writer of the log of a target.
export function withDecisionLock<T>(target: DecisionTarget, fn: () => T): T {
  const log = decisionLogPath(target);
  mkdirSync(dirname(log), { recursive: true });
  return withLockFile(`${log}.lock`, fn, target.lock);
}

export const NO_DECISIONS_KEY = 'The profile has no key "decisions", so the decisions are off. Add the key "decisions" to the profile to turn them on. See docs/guide/decisions.md.';

function specOf(target: DecisionTarget): DecisionsSpec {
  if (!target.profile.decisions) throw new Error(NO_DECISIONS_KEY);
  return target.profile.decisions;
}

// Throws unless `path` is inside `root`. A path that exists must also be inside after the links are resolved.
function assertInside(root: string, path: string, what: string): string {
  const full = resolve(root, path);
  const rel = relative(resolve(root), full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`The ${what} "${path}" is outside its folder "${root}". The store refuses it.`);
  let near = full;
  while (!existsSync(near) && dirname(near) !== near) near = dirname(near);
  const real = relative(realpathSync(root), realpathSync(near));
  if (real.startsWith('..') || isAbsolute(real)) throw new Error(`The ${what} "${path}" leads outside its folder "${root}" through a link. The store refuses it.`);
  return full;
}

// The path of the event log. It is inside the folder of the profile.
export const decisionLogPath = (target: DecisionTarget): string => assertInside(target.profileDir, specOf(target).log, 'decision log');

// The path of the node file of a decision. It is inside the graph folder. The id must be safe as a file name.
export function decisionNodePath(target: DecisionTarget, id: string): string {
  if (!SAFE_DECISION_ID.test(id)) throw new Error(`The decision id "${id}" is not safe as a file name. An id has only the characters a-z, 0-9 and "-".`);
  const folder = assertInside(target.graphPath, specOf(target).folder, 'decision folder');
  const file = assertInside(target.graphPath, join(folder, `${id}.yaml`), 'decision node file');
  const problem = excludeProblem(relative(resolve(target.graphPath), file).split(sep).join('/'), target.exclude);
  if (problem) throw new Error(problem);
  return file;
}

// The message of the first exclude pattern that matches a node file of the decision folder, or undefined. `rel` is relative to the graph folder, with `/` separators.
function excludeProblem(rel: string, exclude: string[] = []): string | undefined {
  const pattern = exclude.find((p) => isExcluded(rel, [excludeMatcher(p)]));
  return pattern === undefined ? undefined : `The decision node file "${rel}" matches the exclude pattern "${pattern}", so the graph would skip it. Change the pattern or the key "folder" of the profile key "decisions".`;
}

// The message of an exclude pattern of a graph that matches the decision folder, or undefined. The profile has no key "decisions" or the patterns leave the folder alone.
export function decisionFolderExcluded(profile: Profile, exclude: string[] = []): string | undefined {
  if (!profile.decisions) return undefined;
  return excludeProblem(`${profile.decisions.folder.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '')}/x.yaml`, exclude);
}

// Reads the events of the log. A missing log has no events. A line that is not an event is an error that names the line.
export function readDecisionEvents(target: DecisionTarget): DecisionEvent[] {
  const path = decisionLogPath(target);
  if (!existsSync(path)) return [];
  const events: DecisionEvent[] = [];
  const choiceProblem = decisionChoiceChecker();
  readFileSync(path, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (!line.trim()) return;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new Error(`Line ${i + 1} of the decision log "${path}" is not valid JSON.`);
      }
      const problem = decisionEventProblem(value) ?? choiceProblem(value as DecisionEvent);
      if (problem) throw new Error(`Line ${i + 1} of the decision log "${path}" ${problem}.`);
      events.push(value as DecisionEvent);
    });
  return events;
}

// The decisions of a graph, in the order of their first request.
export const readDecisions = (target: DecisionTarget): Decision[] => foldDecisions(readDecisionEvents(target));

function endsWithNewline(path: string): boolean {
  const size = statSync(path).size;
  if (size === 0) return true;
  const fd = openSync(path, 'r');
  try {
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
}

// Throws when the node file exists and does not hold the decision node of this id.
function assertReplaceable(target: DecisionTarget, file: string, id: string): void {
  if (!existsSync(file)) return;
  const spec = specOf(target);
  let content: unknown;
  try {
    content = parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`The file "${file}" exists and cannot be read as YAML: ${(e as Error).message.split('\n')[0]} The store does not replace it.`);
  }
  const problem = decisionNodeFileProblem(content, target.profile, spec, id);
  if (problem) throw new Error(`The file "${file}" exists and ${problem}. The store does not replace it and writes nothing.`);
}

// Appends events to the log. With `node`, it also writes the node file.
// It checks the paths, the graph folder, the node file and the choices before it writes, so a refusal leaves the log and the folder as they were.
// The node goes to a temporary file first. The log gets its events next, and the rename comes last. When the append fails, the old node stays and no temporary file stays.
// The function holds the lock of the log. A caller that holds it already does not wait.
export function appendDecisionEvents(target: DecisionTarget, events: DecisionEvent[], node?: { id: string; data: Record<string, unknown> }): void {
  const log = decisionLogPath(target);
  const file = node ? decisionNodePath(target, node.id) : undefined;
  for (const e of events) if (!SAFE_DECISION_ID.test(e.id)) throw new Error(`The decision id "${e.id}" is not safe as a file name. An id has only the characters a-z, 0-9 and "-".`);
  if (!existsSync(target.graphPath) || !statSync(target.graphPath).isDirectory()) {
    throw new Error(`The graph "${target.graphPath}" is a file, not a folder. Decisions need a graph folder, because each answer is a node file in it.`);
  }
  if (!file && !events.length) return;
  withDecisionLock(target, () => {
    const check = decisionChoiceChecker();
    for (const e of readDecisionEvents(target)) check(e);
    for (const e of events) {
      const problem = check(e);
      if (problem) throw new Error(`The event ${problem}. The store writes nothing.`);
    }
    const temp = file ? `${file}.tmp` : undefined;
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      assertInside(target.graphPath, file, 'decision node file');
      assertReplaceable(target, file, node!.id);
    }
    try {
      if (file) writeFileSync(temp!, stringify(node!.data, { lineWidth: 0 }));
      if (events.length) {
        const lead = existsSync(log) && !endsWithNewline(log) ? '\n' : '';
        appendFileSync(log, `${lead}${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
      }
      if (file) renameSync(temp!, file);
    } finally {
      if (temp) rmSync(temp, { force: true });
    }
  });
}

// Writes the node file of a decision to a temporary file and renames it. The caller holds the lock and has checked the file.
function writeNodeFile(target: DecisionTarget, id: string, data: Record<string, unknown>): void {
  const file = decisionNodePath(target, id);
  mkdirSync(dirname(file), { recursive: true });
  assertReplaceable(target, file, id);
  const temp = `${file}.tmp`;
  try {
    writeFileSync(temp, stringify(data, { lineWidth: 0 }));
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

// The content of the node file of a decision, or undefined when the file is missing or cannot be read.
function readNodeFile(file: string): unknown {
  try {
    return parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

// The path of the node file of a decision, or undefined when the store refuses the path. A refused path cannot be repaired.
function nodePathOrUndefined(target: DecisionTarget, id: string): string | undefined {
  try {
    return decisionNodePath(target, id);
  } catch {
    return undefined;
  }
}

// The answered decisions whose node file is missing or holds an older answer than the log. The function only reads.
export function staleDecisionNodes(target: DecisionTarget, decisions: Decision[] = readDecisions(target)): Decision[] {
  const spec = specOf(target);
  return decisions.filter((d) => {
    const file = d.answer ? nodePathOrUndefined(target, d.id) : undefined;
    return file !== undefined && !decisionNodeIsCurrent(readNodeFile(file), spec, d);
  });
}

// Writes the node file again from the log for each answered decision whose node file is missing or older.
// The caller holds the lock. A decision whose node cannot be written is left and named in the returned list of problems.
export function repairDecisionNodes(target: DecisionTarget, graph: Graph, index?: Index): string[] {
  const spec = specOf(target);
  const problems: string[] = [];
  const stale = staleDecisionNodes(target);
  if (!stale.length) return problems;
  const known = index ?? buildIndex(buildModel(graph, target.profile));
  for (const d of stale) {
    try {
      const data = decisionNode(target.profile, spec, d, known);
      const bad = decisionNodeProblems(graph, target.profile, spec, data, d.answer!.time.slice(0, 10));
      if (bad.length) throw new Error(bad.join(' '));
      writeNodeFile(target, d.id, data);
    } catch (e) {
      problems.push(`The node of the decision "${d.id}" cannot be written again from the log: ${(e as Error).message}`);
    }
  }
  return problems;
}

export interface AnswerInput {
  // The graph folder and the profile file.
  graphPath: string;
  profilePath: string;
  exclude?: string[];
  id: string;
  // The name of the person.
  person: string;
  // The id of an option, or an answer as text in `other`. Give 1 of them.
  choice?: string;
  other?: string;
  reason?: string;
  // The time of the answer, as an ISO 8601 text. The store reads no clock.
  time: string;
  // Changes the wait for the lock. A test sets it.
  lock?: Partial<LockOptions>;
}

// The answer of a person. It replaces the answer of an agent or of a person, and the old answer stays in the history of the decision.
// The function holds the lock of the log. It repairs the node files from the log, reads the log, builds the node and checks it against the graph before it writes anything.
// It writes the node file and appends the event to the log. It returns the decision and the path of the node file.
export function answerDecision(input: AnswerInput): { decision: Decision; nodeFile: string } {
  const { graph, profile } = loadInputs(input.graphPath, input.profilePath, input.exclude ?? [], { evidenceErrors: 'warn' });
  const target: DecisionTarget = { graphPath: resolve(input.graphPath), profileDir: dirname(resolve(input.profilePath)), profile, exclude: input.exclude, lock: input.lock };
  const spec = specOf(target);
  return withDecisionLock(target, () => {
    repairDecisionNodes(target, graph);
    const events = readDecisionEvents(target);
    const event = decisionAnswerEvent(foldDecisions(events), input.id, { by: { type: 'person', name: input.person }, choice: input.choice, other: input.other, reason: input.reason }, input.time);
    const decision = foldDecisions([...events, event]).find((d) => d.id === input.id)!;
    const data = decisionNode(profile, spec, decision, buildIndex(buildModel(graph, profile)));
    const problems = decisionNodeProblems(graph, profile, spec, data, input.time.slice(0, 10));
    if (problems.length) throw new Error(`The decision node of "${input.id}" is not valid, so the store writes nothing. ${problems.join(' ')}`);
    appendDecisionEvents(target, [event], { id: input.id, data });
    return { decision, nodeFile: decisionNodePath(target, input.id) };
  });
}

// Reads the decisions of a graph for the server. It writes the node files again from the log when one is missing or older, if the lock is free.
// A failure of the repair is not an error of the read.
export function readDecisionsRepaired(target: DecisionTarget, profilePath: string): Decision[] {
  const decisions = readDecisions(target);
  if (!staleDecisionNodes(target, decisions).length) return decisions;
  try {
    const { graph } = loadInputs(target.graphPath, profilePath, target.exclude ?? [], { evidenceErrors: 'warn' });
    withDecisionLock({ ...target, lock: { timeoutMs: 0, ...target.lock } }, () => repairDecisionNodes(target, graph));
  } catch {
    // The graph does not load, or another writer holds the lock. The next read tries again.
  }
  return decisions;
}

function targetOf(g: LoadedGraph): DecisionTarget {
  if (!g.location) throw new Error(`The graph "${g.id}" has no known place on disk, so the store cannot hold its decisions.`);
  return { ...g.location, profile: g.profile };
}

// The store for the MCP tools. `now` is the clock. A test passes a fixed clock.
export function decisionStore(now: () => string = () => new Date().toISOString(), lock?: Partial<LockOptions>): DecisionStore {
  const targetWith = (g: LoadedGraph): DecisionTarget => ({ ...targetOf(g), ...(lock ? { lock } : {}) });
  return {
    now,
    read: (g) => readDecisionEvents(targetOf(g)),
    append: (g, events, node) => appendDecisionEvents(targetWith(g), events, node),
    locked: (g, fn) => {
      const target = targetWith(g);
      return withDecisionLock(target, () => {
        repairDecisionNodes(target, g.graph, buildIndex(g.model));
        return fn();
      });
    },
  };
}
