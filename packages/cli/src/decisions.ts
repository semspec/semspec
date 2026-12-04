// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The store of the decisions. It reads and appends the event log, and writes the decision node files.
// The log is a JSON Lines file with 1 event for each line. The store only appends to it.
// A node file is YAML in the graph folder: <folder>/<id>.yaml. A later answer rewrites the file.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { buildIndex, buildModel, decisionAnswerEvent, decisionEventProblem, decisionNode, decisionNodeProblems, foldDecisions, SAFE_DECISION_ID, type Decision, type DecisionEvent, type DecisionsSpec, type Profile } from '@semspec/core';
import type { DecisionStore, LoadedGraph } from '@semspec/mcp';
import { stringify } from 'yaml';
import { loadInputs } from './inputs';

// What the store needs to know about 1 graph.
export interface DecisionTarget {
  // The graph folder.
  graphPath: string;
  // The folder of the profile file. The log path is relative to it.
  profileDir: string;
  profile: Profile;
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
  return assertInside(target.graphPath, join(folder, `${id}.yaml`), 'decision node file');
}

// Reads the events of the log. A missing log has no events. A line that is not an event is an error that names the line.
export function readDecisionEvents(target: DecisionTarget): DecisionEvent[] {
  const path = decisionLogPath(target);
  if (!existsSync(path)) return [];
  const events: DecisionEvent[] = [];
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
      const problem = decisionEventProblem(value);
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

// Appends events to the log. With `node`, it writes the node file first.
// It checks the paths and the graph folder before it writes, so a refusal leaves the log and the folder as they were.
export function appendDecisionEvents(target: DecisionTarget, events: DecisionEvent[], node?: { id: string; data: Record<string, unknown> }): void {
  const log = decisionLogPath(target);
  const file = node ? decisionNodePath(target, node.id) : undefined;
  for (const e of events) if (!SAFE_DECISION_ID.test(e.id)) throw new Error(`The decision id "${e.id}" is not safe as a file name. An id has only the characters a-z, 0-9 and "-".`);
  if (!existsSync(target.graphPath) || !statSync(target.graphPath).isDirectory()) {
    throw new Error(`The graph "${target.graphPath}" is a file, not a folder. Decisions need a graph folder, because each answer is a node file in it.`);
  }
  if (file) {
    mkdirSync(dirname(file), { recursive: true });
    assertInside(target.graphPath, file, 'decision node file');
    const temp = `${file}.tmp`;
    writeFileSync(temp, stringify(node!.data, { lineWidth: 0 }));
    renameSync(temp, file);
  }
  if (!events.length) return;
  mkdirSync(dirname(log), { recursive: true });
  const lead = existsSync(log) && !endsWithNewline(log) ? '\n' : '';
  appendFileSync(log, `${lead}${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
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
}

// The answer of a person. It replaces the answer of an agent or of a person, and the old answer stays in the history of the decision.
// The function builds the node and checks it against the graph before it writes anything.
// It writes the node file and appends the event to the log. It returns the decision and the path of the node file.
export function answerDecision(input: AnswerInput): { decision: Decision; nodeFile: string } {
  const { graph, profile } = loadInputs(input.graphPath, input.profilePath, input.exclude ?? [], { evidenceErrors: 'warn' });
  const target: DecisionTarget = { graphPath: resolve(input.graphPath), profileDir: dirname(resolve(input.profilePath)), profile };
  const spec = specOf(target);
  const events = readDecisionEvents(target);
  const event = decisionAnswerEvent(foldDecisions(events), input.id, { by: { type: 'person', name: input.person }, choice: input.choice, other: input.other, reason: input.reason }, input.time);
  const decision = foldDecisions([...events, event]).find((d) => d.id === input.id)!;
  const data = decisionNode(profile, spec, decision, buildIndex(buildModel(graph, profile)));
  const problems = decisionNodeProblems(graph, profile, spec, data, input.time.slice(0, 10));
  if (problems.length) throw new Error(`The decision node of "${input.id}" is not valid, so the store writes nothing. ${problems.join(' ')}`);
  appendDecisionEvents(target, [event], { id: input.id, data });
  return { decision, nodeFile: decisionNodePath(target, input.id) };
}

function targetOf(g: LoadedGraph): DecisionTarget {
  if (!g.location) throw new Error(`The graph "${g.id}" has no known place on disk, so the store cannot hold its decisions.`);
  return { ...g.location, profile: g.profile };
}

// The store for the MCP tools. `now` is the clock. A test passes a fixed clock.
export function decisionStore(now: () => string = () => new Date().toISOString()): DecisionStore {
  return {
    now,
    read: (g) => readDecisionEvents(targetOf(g)),
    append: (g, events, node) => appendDecisionEvents(targetOf(g), events, node),
  };
}
