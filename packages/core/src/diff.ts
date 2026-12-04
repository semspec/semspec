// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The change report: what a change of the graph adds, changes and removes. It compares the graph of a base version with the
// current graph, and writes a Mermaid diagram of the affected part and a table of the affected conditions.
// The diagram convention is in `.github/pull_request_template.md`. This module does no I/O. The command line package reads the base.
import { buildModel } from './model.js';
import { embeddedObjects, kindOf, normalise, withDefaultKind } from './profile.js';
import { escapeMd } from './spec.js';
import { DIAGRAM_SHAPES, type ConditionChange, type DiagramShape, type FieldChange, type Graph, type GraphDiff, type Model, type NodeChange, type Profile, type ProfileInput, type Role, type VEdge, type VNode } from './types.js';

export type DiffChange = 'added' | 'changed' | 'removed';

export interface DiffNode {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  change: DiffChange;
}

export interface DiffCondition {
  // The id of the condition node: the owner id, `#` and the id of the part.
  id: string;
  owner: string;
  // The id of the part in its owner.
  name: string;
  text: string;
  // The titles of the checks.
  checks: string[];
  // The status value and its label. The status is the derived status when the current graph has evidence.
  status: string | null;
  statusLabel: string | null;
  // With evidence: the outcome (passed, failed or not-run) and the stale flag.
  outcome?: string;
  stale?: boolean;
  change: DiffChange;
}

export interface DiffDiagram {
  // The bold title line above the diagram.
  title: string;
  // The Mermaid source, without the code fence.
  mermaid: string;
  // The ids of the nodes in the diagram.
  nodes: string[];
}

export interface DiffResult {
  // True when the change adds, changes and removes no node.
  none: boolean;
  nodes: DiffNode[];
  conditions: DiffCondition[];
  diagrams: DiffDiagram[];
}

// The most boxes in one row of a diagram.
export const DIAGRAM_ROW = 4;

const ROLE_SHAPE: Record<Role, DiagramShape> = { hierarchy: 'box', linked: 'parallelogram', part: 'box', check: 'box' };

// The shape of the box of a kind: the setting of the kind, or the default of its role.
export function shapeOf(profile: Profile, kind: string): DiagramShape {
  const k = kindOf(profile, kind);
  if (k?.shape && DIAGRAM_SHAPES.includes(k.shape)) return k.shape;
  return ROLE_SHAPE[k?.role ?? 'hierarchy'];
}

const CLASS_DEFS = [
  'classDef new fill:#d4f7d4,stroke:#2a7a2a',
  'classDef changed fill:#fff2c2,stroke:#a07a00',
  'classDef removed fill:#f7d4d4,stroke:#a02a2a',
];
const CLASS_OF: Record<DiffChange, string> = { added: 'new', changed: 'changed', removed: 'removed' };
const CHANGE_ORDER: DiffChange[] = ['added', 'changed', 'removed'];
const RESERVED = new Set(['end', 'graph', 'subgraph', 'flowchart', 'class', 'classdef', 'style', 'click', 'default', 'direction', 'linkstyle', 'interpolate', 'call', 'href', 'callback']);

// ---------- compare ----------

// The text of a value with sorted keys, so that equal values give equal text.
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

// The evidence adds these 2 fields to a condition. They are no part of the authored graph.
const EVIDENCE_FIELDS = ['verification', 'derivedStatus'];

const withoutEvidence = (item: unknown): unknown => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  const copy = { ...(item as Record<string, unknown>) };
  for (const f of EVIDENCE_FIELDS) delete copy[f];
  return copy;
};

interface Side {
  model: Model;
  // The text of each node of the graph file, by id, without the evidence fields.
  raw: Map<string, string>;
  // The node of the graph file, by id, without the evidence fields.
  fields: Map<string, Record<string, any>>;
  boxes: Map<string, VNode>;
  conditions: Map<string, VNode>;
  // The text of each condition as authored in the graph file, by condition id, without the evidence fields.
  authored: Map<string, string>;
}

function sideOf(graph: Graph, input: ProfileInput): Side {
  const P = normalise(input);
  const model = buildModel(graph, input);
  const raw = new Map<string, string>();
  const fields = new Map<string, Record<string, any>>();
  for (const n of withDefaultKind(P.source, ((graph[P.source.nodes] as Record<string, any>[]) ?? []) as Record<string, any>[])) {
    const copy: Record<string, any> = { ...n };
    for (const part of P.parts!) if (Array.isArray(copy[part.field])) copy[part.field] = copy[part.field].map(withoutEvidence);
    raw.set(String(n[P.source.id]), stable(copy));
    fields.set(String(n[P.source.id]), copy);
  }
  // An embedded object is a node of its own. A node of the graph file with the same id wins.
  const graphNodes = withDefaultKind(P.source, ((graph[P.source.nodes] as Record<string, any>[]) ?? []) as Record<string, any>[]);
  for (const e of P.embedded!) {
    for (const { id, object } of embeddedObjects(e, graphNodes, P.source.id, P.source.kind)) {
      if (fields.has(id)) continue;
      const copy: Record<string, any> = e.id ? (({ [e.id]: _id, ...rest }) => rest)(object) : { ...object };
      raw.set(id, stable(copy));
      fields.set(id, copy);
    }
  }
  const partKinds = new Set(P.parts!.map((p) => p.kind));
  const boxes = new Map<string, VNode>();
  const conditions = new Map<string, VNode>();
  for (const n of model.nodes) {
    if (partKinds.has(n.kind)) conditions.set(n.id, n);
    else if (n.kind !== P.checks!.kind) boxes.set(n.id, n);
  }
  // The conditions of the model come in the order of the parts, the owners and the items of the graph file.
  const items: unknown[] = [];
  for (const part of P.parts!) {
    for (const n of graphNodes) if (n[P.source.kind] === part.owner) for (const a of (n[part.field] as unknown[]) ?? []) items.push(withoutEvidence(a));
  }
  const authored = new Map<string, string>();
  const partNodes = model.nodes.filter((n) => partKinds.has(n.kind));
  if (partNodes.length === items.length) partNodes.forEach((n, i) => authored.set(n.id, stable(items[i])));
  return { model, raw, fields, boxes, conditions, authored };
}

// The text that tells whether a box changed. A node of the graph file counts with all its fields, links and checks.
const boxSignature = (s: Side, n: VNode): string => s.raw.get(n.id) ?? stable({ kind: n.kind, title: n.title, lifecycle: n.lifecycle, d: n.d });

// The text that tells whether a condition changed: the condition as authored in the graph file. The generated title is no part of it.
const conditionSignature = (s: Side, n: VNode): string => s.authored.get(n.id) ?? stable(withoutEvidence(n.d));

// ---------- table ----------

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const cell = (text: string): string => escapeMd(oneLine(text));
const code = (text: string): string => `\`${oneLine(text).replace(/`/g, "'")}\``;

function conditionOf(P: Profile, side: Side, n: VNode, change: DiffChange): DiffCondition {
  const checks = P.checks!;
  const titles = side.model.edges.filter((e) => e.s === n.id && e.k === checks.edge).map((e) => side.model.nodes.find((x) => x.id === e.t)?.title ?? e.t);
  const value = n.status;
  const label = value === undefined ? null : P.status?.values.find((v) => v.value === value)?.label ?? value;
  const verification = side.model.derived ? (n.d.verification as { outcome?: string; stale?: boolean } | undefined) : undefined;
  return {
    id: n.id,
    owner: n.parents[0] ?? '',
    name: String(n.d.id ?? ''),
    text: String(n.d.text ?? ''),
    checks: titles,
    status: value ?? null,
    statusLabel: label,
    ...(verification?.outcome ? { outcome: verification.outcome, stale: !!verification.stale } : {}),
    change,
  };
}

const statusText = (c: DiffCondition): string => {
  if (c.statusLabel === null) return 'none';
  return c.outcome === undefined ? c.statusLabel : `${c.statusLabel} (${c.outcome}${c.stale ? ', stale' : ''})`;
};

function table(headers: string[], rows: string[][]): string[] {
  return [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)];
}

// ---------- diagram ----------

// A short box key: the first letter of the first word of the id in lower case, then the first letters of the other words in upper case.
function keyOf(id: string, taken: Set<string>): string {
  const words = id.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let key = words.map((w, i) => (i === 0 ? w[0].toLowerCase() : w[0].toUpperCase())).join('') || 'n';
  if (!/^[A-Za-z]/.test(key)) key = `n${key}`;
  if (RESERVED.has(key.toLowerCase())) key += 'x';
  let out = key;
  for (let i = 2; taken.has(out) || RESERVED.has(out.toLowerCase()); i++) out = `${key}${i}`;
  taken.add(out);
  return out;
}

function labelText(text: string): string {
  return oneLine(text).replace(/#/g, '#35;').replace(/"/g, '#quot;').replace(/`/g, '#96;').replace(/</g, '#lt;').replace(/>/g, '#gt;').replace(/&(?!#)/g, '#amp;');
}

const SHAPE_FORMS: Record<DiagramShape, [string, string]> = {
  box: ['[', ']'],
  rounded: ['(', ')'],
  stadium: ['([', '])'],
  subroutine: ['[[', ']]'],
  cylinder: ['[(', ')]'],
  circle: ['((', '))'],
  hexagon: ['{{', '}}'],
  parallelogram: ['[/', '/]'],
  'parallelogram-alt': ['[\\', '\\]'],
  trapezoid: ['[/', '\\]'],
  'trapezoid-alt': ['[\\', '/]'],
  rhombus: ['{', '}'],
};

const relation = (name: string): string => (/^[\w .-]+$/.test(name) ? name : `"${labelText(name)}"`);

interface Drawn {
  node: VNode;
  change?: DiffChange;
}

interface DrawnEdge {
  s: string;
  t: string;
  k: string;
}

function diagramFor(P: Profile, members: Drawn[], edges: DrawnEdge[], order: (n: VNode) => number): DiffDiagram {
  const byId = new Map(members.map((m) => [m.node.id, m]));
  // The rank of a node is the length of the longest path from a node with no edge in. A back edge of a cycle counts for nothing.
  const into = new Map<string, string[]>();
  for (const e of edges) into.set(e.t, [...(into.get(e.t) ?? []), e.s]);
  const rank = new Map<string, number>();
  const visiting = new Set<string>();
  const rankOf = (id: string): number => {
    const known = rank.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const r = Math.max(-1, ...(into.get(id) ?? []).filter((p) => !visiting.has(p)).map(rankOf)) + 1;
    visiting.delete(id);
    rank.set(id, r);
    return r;
  };
  const sorted = [...members].sort((a, b) => order(a.node) - order(b.node) || (a.node.id < b.node.id ? -1 : 1));
  sorted.forEach((m) => rankOf(m.node.id));
  const rows = new Map<number, Drawn[]>();
  for (const m of sorted) rows.set(rank.get(m.node.id)!, [...(rows.get(rank.get(m.node.id)!) ?? []), m]);
  const levels = [...rows.keys()].sort((a, b) => a - b);

  const taken = new Set<string>();
  const keys = new Map<string, string>();
  const ordered: Drawn[] = levels.flatMap((l) => rows.get(l)!);
  for (const m of ordered) keys.set(m.node.id, keyOf(m.node.id, taken));

  const lines = ['flowchart TD'];
  for (const m of ordered) lines.push(`  %% ${keys.get(m.node.id)}: ${oneLine(m.node.id)}`);
  for (const m of ordered) {
    const k = kindOf(P, m.node.kind);
    const [open, close] = SHAPE_FORMS[shapeOf(P, m.node.kind)];
    const label = `${k && k.diagramPrefix !== false ? `${k.label}: ` : ''}${m.node.title}`;
    lines.push(`  ${keys.get(m.node.id)}${open}"${labelText(label)}"${close}`);
  }
  for (const e of edges) lines.push(`  ${keys.get(e.s)} -->|${relation(e.k)}| ${keys.get(e.t)}`);
  // A rank wider than the row stacks in rows of DIAGRAM_ROW boxes. An invisible link puts a box under the box above it.
  for (const l of levels) {
    const row = rows.get(l)!;
    for (let start = DIAGRAM_ROW; start < row.length; start += DIAGRAM_ROW) {
      for (let j = start; j < Math.min(start + DIAGRAM_ROW, row.length); j++) lines.push(`  ${keys.get(row[j - DIAGRAM_ROW].node.id)} ~~~ ${keys.get(row[j].node.id)}`);
    }
  }
  lines.push(...CLASS_DEFS.map((d) => `  ${d}`));
  for (const change of CHANGE_ORDER) {
    const ids = ordered.filter((m) => m.change === change).map((m) => keys.get(m.node.id)!);
    if (ids.length) lines.push(`  class ${ids.join(',')} ${CLASS_OF[change]}`);
  }
  const first = sorted.find((m) => m.change) ?? sorted[0];
  return { title: oneLine(first.node.title), mermaid: lines.join('\n'), nodes: ordered.map((m) => m.node.id) };
}

// ---------- the report ----------

// The changes of the boxes and of the conditions between 2 sides. `change` has the boxes only.
function classify(P: Profile, b: Side, c: Side): { change: Map<string, DiffChange>; nodes: DiffNode[]; conditions: DiffCondition[] } {
  const change = new Map<string, DiffChange>();
  for (const [id, n] of c.boxes) {
    const was = b.boxes.get(id);
    if (!was) change.set(id, 'added');
    else if (boxSignature(b, was) !== boxSignature(c, n)) change.set(id, 'changed');
  }
  for (const id of b.boxes.keys()) if (!c.boxes.has(id)) change.set(id, 'removed');

  const nodes: DiffNode[] = [...change.entries()]
    .map(([id, ch]) => {
      const n = (ch === 'removed' ? b : c).boxes.get(id)!;
      return { id, kind: n.kind, kindLabel: kindOf(P, n.kind)?.label ?? n.kind, title: n.title, change: ch };
    })
    .sort((x, y) => CHANGE_ORDER.indexOf(x.change) - CHANGE_ORDER.indexOf(y.change) || P.kinds.findIndex((k) => k.id === x.kind) - P.kinds.findIndex((k) => k.id === y.kind) || (x.id < y.id ? -1 : 1));

  const conditions: DiffCondition[] = [];
  for (const [id, n] of c.conditions) {
    const was = b.conditions.get(id);
    if (!was) conditions.push(conditionOf(P, c, n, 'added'));
    else if (conditionSignature(b, was) !== conditionSignature(c, n)) conditions.push(conditionOf(P, c, n, 'changed'));
  }
  for (const [id, n] of b.conditions) if (!c.conditions.has(id)) conditions.push(conditionOf(P, b, n, 'removed'));

  return { change, nodes, conditions };
}



// Compares the graph of the base version with the current graph. Both use the profile of the current graph.
// A base graph is read as authored. The current graph can hold evidence, and then its status is the derived status.
export function diffGraphs(base: Graph, current: Graph, input: ProfileInput): DiffResult {
  const P = normalise(input);
  const b = sideOf(base, input);
  const c = sideOf(current, input);
  const kindOrder = (n: VNode) => P.kinds.findIndex((k) => k.id === n.kind);

  const { change, nodes, conditions } = classify(P, b, c);

  // A condition that the change adds, changes or removes is part of the change, even when its owner has no other change.
  if (!nodes.length && !conditions.length) return { none: true, nodes: [], conditions: [], diagrams: [] };

  // The affected boxes, and their direct neighbours. A removed box and its edges come from the base.
  const drawn = new Map<string, Drawn>();
  const edgeSet = new Map<string, DrawnEdge>();
  const addEdge = (e: DrawnEdge) => edgeSet.set(`${e.s}\u0000${e.t}\u0000${e.k}`, { s: e.s, t: e.t, k: e.k });
  const node = (id: string): VNode | undefined => c.boxes.get(id) ?? b.boxes.get(id);
  for (const [id, ch] of change) drawn.set(id, { node: node(id)!, change: ch });
  const neighbourEdges: DrawnEdge[][] = [
    c.model.edges.filter((e) => c.boxes.has(e.s) && c.boxes.has(e.t)),
    b.model.edges.filter((e) => b.boxes.has(e.s) && b.boxes.has(e.t) && (change.get(e.s) === 'removed' || change.get(e.t) === 'removed')),
  ];
  for (const edges of neighbourEdges) {
    for (const e of edges) {
      for (const [near, far] of [[e.s, e.t], [e.t, e.s]]) {
        if (change.has(near) && !drawn.has(far)) drawn.set(far, { node: node(far)! });
      }
    }
  }
  for (const edges of neighbourEdges) for (const e of edges) if (drawn.has(e.s) && drawn.has(e.t)) addEdge(e);
  const allEdges = [...edgeSet.values()].sort((x, y) => (x.s + x.t + x.k < y.s + y.t + y.k ? -1 : 1));

  // 1 diagram for each connected part.
  const parent = new Map<string, string>([...drawn.keys()].map((id) => [id, id]));
  const find = (id: string): string => (parent.get(id) === id ? id : find(parent.get(id)!));
  for (const e of allEdges) parent.set(find(e.s), find(e.t));
  const groups = new Map<string, Drawn[]>();
  for (const [id, d] of drawn) groups.set(find(id), [...(groups.get(find(id)) ?? []), d]);
  const diagrams = [...groups.values()]
    .map((members) => diagramFor(P, members, allEdges.filter((e) => members.some((m) => m.node.id === e.s)), kindOrder))
    .sort((x, y) => (x.nodes[0] < y.nodes[0] ? -1 : 1));

  return { none: false, nodes, conditions, diagrams };
}

// The Markdown of a result: a table of the nodes, 1 diagram for each connected part, and the tables of the conditions.
export function diffMarkdown(result: DiffResult): string {
  if (result.none) return 'None. The change adds, changes and removes no node.\n';
  const out: string[] = [];
  out.push('**Nodes**', '', ...table(['Change', 'Kind', 'Node', 'Title'], result.nodes.map((n) => [n.change, cell(n.kindLabel), code(n.id), cell(n.title)])), '');
  for (const d of result.diagrams) out.push(`**${cell(d.title)}**`, '', '```mermaid', d.mermaid, '```', '');
  const live = result.conditions.filter((c) => c.change !== 'removed');
  const removed = result.conditions.filter((c) => c.change === 'removed');
  const row = (c: DiffCondition) => [code(c.owner), code(c.name || c.id), cell(c.text), c.checks.length ? c.checks.map(cell).join('; ') : 'none', cell(statusText(c))];
  if (live.length) out.push('**Added and changed conditions**', '', ...table(['Owner', 'Condition', 'Text', 'Checks', 'Status', 'Change'], live.map((c) => [...row(c), c.change])), '');
  if (removed.length) out.push('**Removed conditions**', '', ...table(['Owner', 'Condition', 'Text', 'Checks', 'Status'], removed.map(row)), '');
  return out.join('\n').replace(/\n+$/, '\n');
}

// The Markdown of the results of several graphs. A report of 1 graph has no heading.
export function diffMarkdownAll(results: { id: string; label: string; result: DiffResult }[]): string {
  if (results.length === 1) return diffMarkdown(results[0].result);
  return results.map((r) => `### ${cell(r.label)}\n\n${diffMarkdown(r.result)}`).join('\n');
}

// ---------- the diff of the page ----------

const PAGE_CHANGE: Record<DiffChange, NodeChange> = { added: 'new', changed: 'changed', removed: 'removed' };

// The fields that differ between the 2 nodes of the graph file. A condition field has its own list.
function fieldChanges(was: Record<string, any> | undefined, now: Record<string, any> | undefined, skip: Set<string>): FieldChange[] {
  if (!was || !now) return [];
  const out: FieldChange[] = [];
  for (const field of [...new Set([...Object.keys(was), ...Object.keys(now)])].sort()) {
    if (skip.has(field)) continue;
    // A field with the value null differs from a field that is missing.
    if ((was[field] === undefined) === (now[field] === undefined) && stable(was[field]) === stable(now[field])) continue;
    out.push({ field, ...(was[field] === undefined ? {} : { base: was[field] }), ...(now[field] === undefined ? {} : { value: now[field] }) });
  }
  return out;
}

// The diff of 1 graph for the page: the change of each node, the removed nodes with their base fields and edges,
// the changed fields of each changed node, and the condition changes. It holds only the changed items.
// It uses the same comparison as diffGraphs, so the page and the report never differ.
export function graphDiff(base: Graph, current: Graph, input: ProfileInput): GraphDiff {
  const P = normalise(input);
  const b = sideOf(base, input);
  const c = sideOf(current, input);
  const { change, conditions } = classify(P, b, c);
  const nodes: Record<string, NodeChange> = {};
  for (const [id, ch] of change) nodes[id] = PAGE_CHANGE[ch];
  const parts = new Set(P.parts!.map((p) => p.field));
  const fields: Record<string, FieldChange[]> = {};
  for (const [id, ch] of change) {
    if (ch !== 'changed') continue;
    const list = fieldChanges(b.fields.get(id), c.fields.get(id), parts);
    if (list.length) fields[id] = list;
  }
  const byOwner: Record<string, ConditionChange[]> = {};
  for (const cond of conditions) {
    if (cond.change !== 'removed') nodes[cond.id] = PAGE_CHANGE[cond.change];
    const was = cond.change === 'changed' ? b.conditions.get(cond.id) : undefined;
    const before = was ? conditionOf(P, b, was, 'changed') : undefined;
    const item: ConditionChange = {
      id: cond.id,
      name: cond.name,
      change: PAGE_CHANGE[cond.change],
      text: cond.text,
      ...(before ? { baseText: before.text, baseStatus: before.statusLabel } : {}),
      status: cond.statusLabel,
      checks: cond.checks,
    };
    (byOwner[cond.owner] ??= []).push(item);
  }
  // The conditions of an owner are in the order new, changed, removed, then by name.
  const order: NodeChange[] = ['new', 'changed', 'removed'];
  for (const list of Object.values(byOwner)) list.sort((x, y) => order.indexOf(x.change) - order.indexOf(y.change) || (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  const removedIds = [...change].filter(([, ch]) => ch === 'removed').map(([id]) => id);
  const removed = removedIds.map((id) => b.boxes.get(id)!);
  const removedEdges: VEdge[] = b.model.edges.filter((e) => (change.get(e.s) === 'removed' || change.get(e.t) === 'removed') && b.boxes.has(e.s) && b.boxes.has(e.t));
  return { nodes, removed, removedEdges, fields, conditions: byOwner };
}
