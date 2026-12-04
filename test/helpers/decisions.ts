// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Invented fixtures of the decision tests. 2 variants hold the same shape with different names for
// the kinds, the fields, the link field and the decision node fields, so a hard-coded term fails a test.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { buildIndex, buildModel, normalise, type DecisionEvent, type Graph, type Index, type Profile, type ProfileInput } from '@semspec/core';

export interface Variant {
  label: string;
  // The profile as a profile file holds it.
  input: Record<string, unknown>;
  profile: Profile;
  graph: Graph;
  index: Index;
  // The graph nodes as a list.
  nodes: Record<string, unknown>[];
  // The names that the variant uses.
  names: {
    nodes: string;
    id: string;
    kind: string;
    title: string;
    statement: string;
    areaField: string;
    decisionKind: string;
    links: string;
    // The node field names that an answer writes.
    options: string;
    choice: string;
    reason: string;
    takenBy: string;
    by: string;
    at: string;
    askedBy: string;
    topic: string;
    // The provenance field names.
    marker: string;
    source: string;
    retrieved: string;
    agent: string;
    note: string;
    log: string;
    folder: string;
    prefix: string;
  };
  // The ids of the nodes.
  ids: { top1: string; top2: string; low1: string; low2: string; low3: string };
  // The kinds of decision that the rules match.
  kinds: { style: string; wording: string };
  // The person, the role and the marker codes of the rules.
  people: { person: string; role: string };
  markers: { agent: string; person: string };
}

interface Shape {
  label: string;
  nodes: string;
  id: string;
  kind: string;
  title: string;
  statement: string;
  lifecycle: string;
  topKind: string;
  topPlural: string;
  lowKind: string;
  lowPlural: string;
  decisionKind: string;
  decisionPrefix: string;
  parentEdge: string;
  links: string;
  area: string;
  fields?: Record<string, string>;
  provenance: { marker: string; source: string; retrieved: string; agent: string; note: string; vocabulary: string };
  codes: { agent: string; person: string };
  log: string;
  folder: string;
  topics: { style: string; wording: string };
  person: string;
  role: string;
}

const SHOP: Shape = {
  label: 'shop',
  nodes: 'nodes',
  id: 'id',
  kind: 'kind',
  title: 'title',
  statement: 'statement',
  lifecycle: 'state',
  topKind: 'epic',
  topPlural: 'epics',
  lowKind: 'story',
  lowPlural: 'stories',
  decisionKind: 'decision',
  decisionPrefix: 'dec-',
  parentEdge: 'epics',
  links: 'governs',
  area: 'area',
  provenance: { marker: 'how', source: 'source', retrieved: 'taken', agent: 'owner', note: 'remark', vocabulary: 'how' },
  codes: { agent: 'by-agent', person: 'by-person' },
  log: 'decisions/log.jsonl',
  folder: 'decisions',
  topics: { style: 'style', wording: 'wording' },
  person: 'Dana',
  role: 'design-lead',
};

const LIBRARY: Shape = {
  label: 'library',
  nodes: 'items',
  id: 'key',
  kind: 'type',
  title: 'name',
  statement: 'text',
  lifecycle: 'phase',
  topKind: 'theme',
  topPlural: 'themes',
  lowKind: 'task',
  lowPlural: 'tasks',
  decisionKind: 'ruling',
  decisionPrefix: 'rul_',
  parentEdge: 'themes',
  links: 'affects',
  area: 'zone',
  fields: { options: 'choices', choice: 'picked', reason: 'why', takenBy: 'actorType', by: 'actor', at: 'when', askedBy: 'requester', decisionKind: 'topic' },
  provenance: { marker: 'basis', source: 'origin', retrieved: 'seen', agent: 'by_who', note: 'comment', vocabulary: 'basis' },
  codes: { agent: 'machine', person: 'human' },
  log: 'meta/rulings.jsonl',
  folder: 'rulings/open',
  topics: { style: 'naming', wording: 'copy' },
  person: 'Sam',
  role: 'editor',
};

function build(s: Shape): Variant {
  const tone = { light: '#1971c2', dark: '#74c0fc' };
  const input = {
    project: `Invented ${s.label}`,
    source: { nodes: s.nodes, id: s.id, kind: s.kind },
    fields: { title: [s.title], statement: [s.statement] },
    lifecycle: { field: s.lifecycle, fallback: 'active', states: { draft: {}, retired: { muted: true } } },
    kinds: [
      { id: s.topKind, label: s.topKind, plural: s.topPlural, prefix: `${s.topKind.slice(0, 2)}-`, role: 'hierarchy', color: tone },
      { id: s.lowKind, label: s.lowKind, plural: s.lowPlural, role: 'hierarchy', parents: [[s.parentEdge]], color: tone },
      { id: s.decisionKind, label: s.decisionKind, plural: `${s.decisionKind}s`, prefix: s.decisionPrefix, role: 'linked', color: tone },
    ],
    edges: { [s.parentEdge]: { labels: ['In', 'Contains'], down: true }, [s.links]: { labels: ['Concerns', 'Concerned by'] } },
    links: [s.links],
    linkedScopeEdges: [s.links],
    provenance: {
      marker: { field: s.provenance.marker, vocabulary: s.provenance.vocabulary },
      source: { field: s.provenance.source },
      retrieved: s.provenance.retrieved,
      agent: s.provenance.agent,
      note: s.provenance.note,
    },
    vocabularies: {
      [s.provenance.vocabulary]: {
        label: 'How taken',
        concepts: [
          { code: s.codes.agent, label: 'Taken by an agent' },
          { code: s.codes.person, label: 'Taken by a person' },
        ],
      },
    },
    gates: { fail: ['no-source', 'unplaced', 'unresolved-link'] },
    decisions: {
      kind: s.decisionKind,
      log: s.log,
      folder: s.folder,
      links: s.links,
      ...(s.fields ? { fields: s.fields } : {}),
      marker: s.codes,
      routing: [
        { match: { kind: s.topics.style }, to: 'agent' },
        { match: { field: { name: s.area, value: 'billing' } }, to: { person: s.person } },
        { match: { node: 'top2' }, to: { role: s.role } },
        { match: { kind: s.topics.wording, lifecycle: 'draft' }, to: 'agent' },
      ],
    },
  };
  const profile = normalise(input as unknown as ProfileInput);
  const node = (id: string, kind: string, extra: Record<string, unknown>) => ({ [s.id]: id, [s.kind]: kind, [s.title]: `Node ${id}`, [s.provenance.source]: 'Invented note', ...extra });
  const nodes = [
    node('top1', s.topKind, {}),
    node('top2', s.topKind, {}),
    node('low1', s.lowKind, { [s.parentEdge]: ['top1'], [s.area]: ['billing', 'core'] }),
    node('low2', s.lowKind, { [s.parentEdge]: ['top2'], [s.area]: 'ui', [s.lifecycle]: 'draft' }),
    node('low3', s.lowKind, { [s.parentEdge]: ['top1'], [s.area]: 'ui', [s.lifecycle]: 'draft' }),
  ];
  const graph: Graph = { [s.nodes]: nodes };
  const f = { options: 'options', choice: 'choice', reason: 'reason', takenBy: 'takenBy', by: 'by', at: 'at', askedBy: 'askedBy', decisionKind: 'decisionKind', ...s.fields };
  return {
    label: s.label,
    input,
    profile,
    graph,
    index: buildIndex(buildModel(graph, profile)),
    nodes,
    names: {
      nodes: s.nodes,
      id: s.id,
      kind: s.kind,
      title: s.title,
      statement: s.statement,
      areaField: s.area,
      decisionKind: s.decisionKind,
      links: s.links,
      options: f.options,
      choice: f.choice,
      reason: f.reason,
      takenBy: f.takenBy,
      by: f.by,
      at: f.at,
      askedBy: f.askedBy,
      topic: f.decisionKind,
      marker: s.provenance.marker,
      source: s.provenance.source,
      retrieved: s.provenance.retrieved,
      agent: s.provenance.agent,
      note: s.provenance.note,
      log: s.log,
      folder: s.folder,
      prefix: s.decisionPrefix.replace(/[^a-z]/g, ''),
    },
    ids: { top1: 'top1', top2: 'top2', low1: 'low1', low2: 'low2', low3: 'low3' },
    kinds: s.topics,
    people: { person: s.person, role: s.role },
    markers: s.codes,
  };
}

export const VARIANTS: Variant[] = [build(SHOP), build(LIBRARY)];

// A request of an agent. The tests change the parts.
export function request(over: Record<string, unknown> = {}) {
  return {
    agent: 'agent-1',
    question: 'Which way do we write the labels?',
    options: [
      { id: 'short', label: 'Short labels' },
      { id: 'long', label: 'Long labels', description: 'Full words' },
    ],
    recommended: { option: 'short', reason: 'Short labels fit the narrow table.' },
    concerns: ['low1'],
    blocking: false,
    ...over,
  };
}

// Fixed times. No test reads the clock.
export const T1 = '2026-03-02T10:00:00.000Z';
export const T2 = '2026-03-02T11:30:00.000Z';
export const T3 = '2026-03-03T09:15:00.000Z';

// An in-memory log for the tools, with a clock that the test sets.
export function memoryStore(times: string[] = [T1, T2, T3]) {
  const log = new Map<string, DecisionEvent[]>();
  const nodes = new Map<string, { id: string; data: Record<string, unknown> }>();
  let tick = 0;
  return {
    log,
    nodes,
    // The number of calls of `locked`, and whether a call runs now.
    locks: { calls: 0, inside: false },
    now: () => times[Math.min(tick++, times.length - 1)],
    read: (g: { id: string }) => [...(log.get(g.id) ?? [])],
    append: (g: { id: string }, events: DecisionEvent[], node?: { id: string; data: Record<string, unknown> }) => {
      log.set(g.id, [...(log.get(g.id) ?? []), ...events]);
      if (node) nodes.set(`${g.id}/${node.id}`, node);
    },
    locked<T>(_g: { id: string }, fn: () => T): T {
      this.locks.calls++;
      this.locks.inside = true;
      try {
        return fn();
      } finally {
        this.locks.inside = false;
      }
    },
  };
}

// Writes the variant as a graph folder, a profile file and an empty place for the log into a new temporary folder.
export function writeVariant(v: Variant): { dir: string; graphPath: string; profilePath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'semspec-decisions-'));
  const graphPath = join(dir, 'graph');
  mkdirSync(graphPath);
  for (const n of v.nodes) writeFileSync(join(graphPath, `${String(n[v.names.id])}.yaml`), stringify(n));
  const profilePath = join(dir, 'profile.yaml');
  writeFileSync(profilePath, stringify(v.input));
  return { dir, graphPath, profilePath };
}
