// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The Mermaid diagrams of the profile key `diagrams`. A function reads the graph and writes the Mermaid text of 1 diagram for 1 owner node.
// The page, the spec command and the MCP server call the same function, so they show the same text.
// The text holds no text of the graph that is not escaped, and no id of the graph. The ids of the text come from the node ids.
// The module reads no file and knows no kind, field or edge. The profile names them.
import { linkTargetKey } from './edges.js';
import { allLinkFields, getPath, refsOf } from './profile.js';
import { DIAGRAM_TYPES, EVENT_LANES, ROW_KEYS, type DiagramSpec, type EventLane, type Index, type Profile, type RowLabels, type VNode } from './types.js';

// The result of 1 diagram for 1 owner node.
export interface DiagramText {
  id: string;
  label: string;
  type: DiagramSpec['type'];
  // The id of the owner node.
  owner: string;
  // The Mermaid text, with no code fence.
  mermaid: string;
  // The `data-id` of a box in the SVG of pele, and the id of the node that the box stands for.
  boxes: Record<string, string>;
  // The `data-id` of a transition label in the SVG of pele, and the id of the node that the label names.
  labels: Record<string, string>;
  // The name of a box in the Mermaid text of an event model, and the title of its node. The page shows the title in place of the name.
  // A state diagram has no entry.
  titles: Record<string, string>;
  // The names that the profile gives to the rows of an event model. A state diagram has none.
  rowLabels: RowLabels;
  // The problems of the map and the owner. An event model lists a step that it cannot draw.
  problems: string[];
  // The same problems with their parts. The owner node is in `owner`.
  issues: Omit<DiagramFinding, 'node'>[];
}

// The kinds of problem of an event model: a step names a node that is not in the graph, a step has no node key,
// a step names a node whose kind has no lane, or the diagram leaves out the steps after the limit.
export type StepProblemKind = 'missing-node' | 'no-node' | 'no-lane' | 'cut';

// A problem of a step of an event model, as the check reports it.
export interface DiagramFinding {
  // The id of the owner node.
  node: string;
  // The id of the diagram.
  diagram: string;
  // The number of the step in the list, from 1.
  step: number;
  problem: StepProblemKind;
  // The id that the step names, or an empty text when the step names none.
  target: string;
  message: string;
}

// What tells the findings of 1 owner node apart: the diagram, the step, the kind of problem and the node that the step names.
export const stepFindingDetail = (f: DiagramFinding): string[] => [f.diagram, String(f.step), f.problem, f.target ?? ''];

// The most steps of an event model. The frame number has 3 digits.
export const MAX_STEPS = 999;

// The diagrams that a kind owns.
export const diagramsOfKind = (p: Profile, kind: string): DiagramSpec[] => (p.diagrams ?? []).filter((d) => d.owner === kind);

// ---------- text ----------

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

// The visible text of a title or a label. Every character that is not a letter, a digit, a space or one of . , ' ! ? becomes an
// entity of the form #code;. Mermaid and pele read the entity as text, so no text closes a block, starts a statement, adds a link or adds markup.
export function mermaidText(text: string): string {
  return oneLine(text).replace(/[^\p{L}\p{N} .,'!?]/gu, (c) => `#${c.codePointAt(0)};`);
}

// The words that the lexer of an event model reads as keywords. An entity name that equals one fails to parse.
const RESERVED = new Set([
  'eventmodeling', 'resetframe', 'readmodel', 'processor', 'timeframe', 'command', 'entity', 'event', 'jsobj', 'figma', 'given', 'json', 'salt', 'html', 'text', 'data', 'note', 'when', 'then', 'rmo', 'cmd', 'evt', 'pcr', 'uri', 'gwt', 'ui', 'md', 'tf', 'rf', 'end', 'title', 'accTitle', 'accDescr',
]);

// Gives each node id an id for the Mermaid text, in the order of the calls. The id keeps the letters, the digits and the
// underscores of the node id and replaces every other character by `_`. Every id gets `prefix`, so no id is a keyword. An id that starts
// with a digit gets a `_` in front. A reserved word and an id that another node already has get a suffix. The same node id always gets the same id.
// An id that matches `avoid` gets a suffix too.
function safeIds(prefix: string, avoid?: RegExp): (id: string) => string {
  const byNode = new Map<string, string>();
  const taken = new Set<string>();
  return (id) => {
    const known = byNode.get(id);
    if (known) return known;
    let base = `${prefix}${id.replace(/[^A-Za-z0-9_]/g, '_')}`;
    if (base === '') base = '_';
    if (/^[0-9]/.test(base)) base = `_${base}`;
    let name = RESERVED.has(base) ? `${base}_` : base;
    for (let i = 2; taken.has(name) || avoid?.test(name); i++) name = `${base}_${i}`;
    taken.add(name);
    byNode.set(id, name);
    return name;
  };
}

const isTrue = (v: unknown): boolean => v === true || v === 'true' || v === 'yes';

// ---------- state diagram ----------

// The node ids below `root` along the scope parents, with the nodes of the kind `kind`, in the order of the model.
function below(index: Index, root: string, kind: string): VNode[] {
  const seen = new Set<string>([root]);
  const stack = [root];
  while (stack.length) {
    for (const c of index.scopeChildren.get(stack.pop()!) ?? []) {
      if (seen.has(c)) continue;
      seen.add(c);
      stack.push(c);
    }
  }
  return index.model.nodes.filter((n) => n.kind === kind && seen.has(n.id));
}

// Reads a field of a node. The model reads a field that the profile declares as a link field or a refs field by its exact name,
// so a name with a dot is no path. The diagrams read such a field the same way. Any other field is a dotted path.
function fieldOf(p: Profile, d: Record<string, any>, field: string): unknown {
  const declared = allLinkFields(p).includes(field) || refsOf(p).some((r) => r.field === field);
  return declared ? d[field] : getPath(d, field);
}

// The key that holds the node id in an item of a field. A refs field and a link field name it in the profile. Any other field uses `id`.
function targetKeyOf(p: Profile, field: string): string {
  const refs = refsOf(p).find((r) => r.field === field);
  if (refs) return refs.target;
  return allLinkFields(p).includes(field) ? linkTargetKey(p.edges, field) : 'id';
}

// The id that a node field names: a text, or a list whose first item is a text or an object with the target key.
function idOf(value: unknown, key: string): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first === 'string' && first) return first;
  if (first && typeof first === 'object' && typeof (first as Record<string, unknown>)[key] === 'string') return (first as Record<string, string>)[key];
  return undefined;
}

const labelText = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : '');

function stateDiagram(index: Index, spec: DiagramSpec, owner: VNode): DiagramText {
  const m = spec.state!;
  const states = below(index, owner.id, m.kind);
  const ids = new Set(states.map((s) => s.id));
  // The parent state of each state. A name that is no state of the diagram, the state itself and a cycle give no parent.
  const parentOf = new Map<string, string>();
  if (m.parent) {
    const key = targetKeyOf(index.profile, m.parent);
    for (const s of states) {
      const p = idOf(fieldOf(index.profile, s.d, m.parent), key);
      if (p && p !== s.id && ids.has(p)) parentOf.set(s.id, p);
    }
    for (const s of states) {
      const chain = new Set<string>([s.id]);
      for (let at = parentOf.get(s.id); at !== undefined; at = parentOf.get(at)) {
        if (chain.has(at)) {
          parentOf.delete(s.id);
          break;
        }
        chain.add(at);
      }
    }
  }
  // Pele names the marks inside a composite state `<id>_start` and `<id>_end`. No state id ends like that, so no state takes the name of a mark.
  const stateId = safeIds('n_', /_(start|end)$/);
  const boxes: Record<string, string> = {};
  const labels: Record<string, string> = {};
  const lines: string[] = ['stateDiagram-v2'];
  // Each relation statement is 1 edge of pele. The edges are numbered in the order of the statements, so the counter finds the label of a statement.
  let relations = 0;
  const relation = (indent: string, text: string, labelNode?: string) => {
    lines.push(`${indent}${text}`);
    if (labelNode) labels[`edge${relations}`] = labelNode;
    relations++;
  };
  const transitions = states.flatMap((s) => (index.out.get(s.id) ?? []).filter((e) => e.k === m.edge && ids.has(e.t)));
  const block = (parent: string | undefined, indent: string) => {
    const here = states.filter((s) => parentOf.get(s.id) === parent);
    for (const s of here) {
      const sid = stateId(s.id);
      boxes[sid] = s.id;
      lines.push(`${indent}state "${mermaidText(s.title) || mermaidText(s.id)}" as ${sid}`);
      if (states.some((c) => parentOf.get(c.id) === s.id)) {
        lines.push(`${indent}state ${sid} {`);
        block(s.id, `${indent}  `);
        lines.push(`${indent}}`);
      }
    }
    for (const s of here) if (isTrue(s.d[m.start])) relation(indent, `[*] --> ${stateId(s.id)}`);
    // A transition sits in the block of the parent that its 2 states share. Any other transition sits at the top.
    const scopeOf = (e: { s: string; t: string }) => (parentOf.get(e.s) === parentOf.get(e.t) ? parentOf.get(e.s) : undefined);
    for (const e of transitions.filter((x) => scopeOf(x) === parent)) {
      const raw = labelText(e.p?.[m.label]);
      const named = raw !== '' ? index.byId.get(raw) : undefined;
      const text = mermaidText(named ? named.title || named.id : raw);
      relation(indent, `${stateId(e.s)} --> ${stateId(e.t)}${text ? ` : ${text}` : ''}`, text && named ? named.id : undefined);
    }
    for (const s of here) if (isTrue(s.d[m.end])) relation(indent, `${stateId(s.id)} --> [*]`);
  };
  block(undefined, '  ');
  return { id: spec.id, label: spec.label, type: spec.type, owner: owner.id, mermaid: lines.join('\n'), boxes, labels, titles: {}, rowLabels: {}, problems: [], issues: [] };
}

// ---------- event model ----------

// The characters of a JSON text that become an escape of the form \uXXXX. They never end a block, start a comment or open a tag.
const JSON_ESCAPES = /[<>&%`\u2028\u2029]/g;
// A hash that starts an entity such as `#65;`. Pele decodes the entity in a data block, so the hash becomes the entity `#35;`. Pele decodes once, so the text shows as written.
const ENTITY_HASH = /#(?=[A-Za-z0-9]+;)/g;

const jsonText = (value: unknown, indent: number): string =>
  (JSON.stringify(value, null, 2) ?? '').replace(ENTITY_HASH, '#35;').replace(JSON_ESCAPES, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).split('\n').map((l, i) => (i === 0 ? l : ' '.repeat(indent) + l)).join('\n');

// The lines of the content of a data block for a value. Every line has an indent, so no line starts with `}` in column 0.
// An object gives 1 line for each member. Any other value gives its own text. An empty object, an empty list and no value give no block.
function dataLines(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value) && !value.length) return undefined;
  if (typeof value === 'object' && !Array.isArray(value)) {
    if (!Object.keys(value as object).length) return undefined;
    const lines = jsonText(value, 0).split('\n');
    return lines.slice(1, -1);
  }
  return jsonText(value, 2).split('\n').map((l, i) => (i === 0 ? `  ${l}` : l));
}

// The data of a node with a field list: an object from the name of each field to its type.
function fieldData(spec: NonNullable<DiagramSpec['eventmodeling']>['fields'], node: VNode): Record<string, string> | undefined {
  if (!spec) return undefined;
  const list = getPath(node.d, spec.list);
  if (!Array.isArray(list)) return undefined;
  const entries: [string, string][] = [];
  for (const item of list) {
    if (typeof item === 'string' && item) entries.push([item, '']);
    else if (item && typeof item === 'object') {
      const name = (item as Record<string, unknown>)[spec.name];
      const type = (item as Record<string, unknown>)[spec.type];
      if ((typeof name === 'string' && name) || typeof name === 'number') entries.push([String(name), typeof type === 'string' || typeof type === 'number' ? String(type) : '']);
    }
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

// The row labels of the renderer. A box name never equals one, so the page can tell a row label from a box name.
const ROW_TEXTS = new Set(['UI/Automation', 'Command/Read Model', 'Events']);

// The name of a box for a node. Each run of characters that are not ASCII letters or digits becomes `_`. The renderer reads only
// these characters in a name. A title with no such character gives the name of the node id. A name that a keyword, a row label or
// another node already has gets a suffix. The same node always gets the same name.
function boxNames(): (node: VNode) => string {
  const byNode = new Map<string, string>();
  const taken = new Set<string>();
  return (node) => {
    const known = byNode.get(node.id);
    if (known) return known;
    const clean = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    let base = clean(node.title);
    if (base === '') base = clean(node.id) || '_';
    if (/^[0-9]/.test(base)) base = `_${base}`;
    let name = RESERVED.has(base) || ROW_TEXTS.has(base) ? `${base}_` : base;
    for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
    taken.add(name);
    byNode.set(node.id, name);
    return name;
  };
}

const KEYWORD: Record<EventLane, string> = { ui: 'ui', command: 'command', event: 'event', readmodel: 'readmodel', processor: 'processor' };

function eventModel(index: Index, spec: DiagramSpec, owner: VNode): DiagramText {
  const m = spec.eventmodeling!;
  const dataName = safeIds('');
  const boxName = boxNames();
  const boxes: Record<string, string> = {};
  const titles: Record<string, string> = {};
  const issues: Omit<DiagramFinding, 'node'>[] = [];
  const frames: string[] = [];
  const blocks: string[] = [];
  const nodeData = new Map<string, string>();
  // The problem of the step limit is 1 line, however many steps follow.
  let cut = false;
  const items = fieldOf(index.profile, owner.d, m.steps);
  const steps = Array.isArray(items) ? items : [];
  steps.forEach((item, i) => {
    const step = `Step ${i + 1} of "${owner.id}"`;
    const key = typeof item === 'string' ? item : item && typeof item === 'object' ? (item as Record<string, unknown>)[m.node] : undefined;
    const target = typeof key === 'string' ? index.byId.get(key) : undefined;
    if (!target) {
      const named = typeof key === 'string' ? key : '';
      issues.push({ diagram: spec.id, step: i + 1, problem: named ? 'missing-node' : 'no-node', target: named, message: `${step} names ${named ? `the node "${named}", which is not in the graph` : `no node in the key "${m.node}"`}.` });
      return;
    }
    const lane = Object.prototype.hasOwnProperty.call(m.lanes, target.kind) ? m.lanes[target.kind] : undefined;
    if (!lane) {
      issues.push({ diagram: spec.id, step: i + 1, problem: 'no-lane', target: target.id, message: `${step} names the node "${target.id}" of the kind "${target.kind}", which has no lane in the diagram "${spec.id}".` });
      return;
    }
    if (frames.length >= MAX_STEPS) {
      if (!cut) issues.push({ diagram: spec.id, step: i + 1, problem: 'cut', target: '', message: `The diagram draws the first ${MAX_STEPS} steps. Step ${i + 1} and the steps after it are left out.` });
      cut = true;
      return;
    }
    const number = String(frames.length + 1).padStart(2, '0');
    boxes[number] = target.id;
    // Example data of the step wins over the data of the field list of the node.
    const example = m.data && item && typeof item === 'object' ? dataLines((item as Record<string, unknown>)[m.data]) : undefined;
    let ref = '';
    if (example) {
      ref = ` [[d_${number}]]`;
      blocks.push(`data d_${number} \`json\` {\n${example.join('\n')}\n}`);
    } else {
      const fields = fieldData(m.fields, target);
      if (fields) {
        if (!nodeData.has(target.id)) {
          const id = `f_${dataName(target.id)}`;
          nodeData.set(target.id, id);
          blocks.push(`data ${id} \`json\` {\n${dataLines(fields)!.join('\n')}\n}`);
        }
        ref = ` [[${nodeData.get(target.id)}]]`;
      }
    }
    const box = boxName(target);
    titles[box] = oneLine(target.title) || target.id;
    frames.push(`tf ${number} ${KEYWORD[lane]} ${box}${ref}`);
  });
  // The text has no indent: the closing brace of a data block must stand in column 0.
  const mermaid = ['eventmodeling', ...frames, ...blocks].join('\n');
  const rowLabels: RowLabels = {};
  for (const key of ROW_KEYS) {
    const label = m.rowLabels?.[key];
    if (typeof label === 'string' && oneLine(label)) rowLabels[key] = oneLine(label);
  }
  return { id: spec.id, label: spec.label, type: spec.type, owner: owner.id, mermaid, boxes, labels: {}, titles, rowLabels, problems: issues.map((x) => x.message), issues };
}

// ---------- entry points ----------

// The Mermaid text of 1 diagram for 1 owner node. It returns undefined when the node is not of the owner kind of the diagram
// or when the diagram has no map for its type.
export function diagramText(index: Index, spec: DiagramSpec, ownerId: string): DiagramText | undefined {
  const owner = index.byId.get(ownerId);
  if (!owner || owner.kind !== spec.owner) return undefined;
  if (spec.type === 'state' && spec.state) return stateDiagram(index, spec, owner);
  if (spec.type === 'eventmodeling' && spec.eventmodeling) return eventModel(index, spec, owner);
  return undefined;
}

// The diagrams of a node: 1 for each diagram that its kind owns, in the order of the profile.
export function nodeDiagrams(index: Index, ownerId: string): DiagramText[] {
  const owner = index.byId.get(ownerId);
  if (!owner) return [];
  return diagramsOfKind(index.profile, owner.kind).flatMap((d) => diagramText(index, d, ownerId) ?? []);
}

// The steps of the event models that the check cannot draw: a step that names no node, or a node whose kind has no lane.
export function diagramFindings(index: Index): DiagramFinding[] {
  const found: DiagramFinding[] = [];
  for (const spec of (index.profile.diagrams ?? []).filter((d) => d.type === 'eventmodeling')) {
    for (const n of index.model.nodes.filter((x) => x.kind === spec.owner)) {
      for (const issue of diagramText(index, spec, n.id)?.issues ?? []) found.push({ node: n.id, ...issue });
    }
  }
  return found;
}

// The Mermaid text in a fenced block of Markdown. No line of the text can close the fence (see `mermaidText` and `jsonText`).
export function diagramFence(text: DiagramText): string {
  return ['```mermaid', text.mermaid, '```'].join('\n');
}

// ---------- the profile ----------

// The problems of the `diagrams` key of a profile. Each map must name what the profile defines. A node field such as the
// start mark or the list of steps has no declaration in a profile, so the check cannot look it up.
export function profileDiagramProblems(p: Profile): string[] {
  const out: string[] = [];
  const kinds = new Set(p.kinds.map((k) => k.id));
  const seen = new Set<string>();
  const links = new Set(allLinkFields(p));
  const refs = new Map(refsOf(p).map((r) => [r.field, r.target]));
  (p.diagrams ?? []).forEach((d, i) => {
    const own = `profile diagrams entry ${i + 1}${d.id ? ` "${d.id}"` : ''}`;
    if (seen.has(d.id)) out.push(`${own} repeats the id "${d.id}"`);
    seen.add(d.id);
    if (!(DIAGRAM_TYPES as readonly string[]).includes(d.type)) {
      out.push(`${own} has the unknown type "${String(d.type)}". The types are: ${DIAGRAM_TYPES.join(', ')}.`);
      return;
    }
    if (!kinds.has(d.owner)) out.push(`${own} names the unknown owner kind "${d.owner}"`);
    const other = d.type === 'state' ? 'eventmodeling' : 'state';
    if (!d[d.type]) out.push(`${own} has the type "${d.type}" and needs the key "${d.type}"`);
    if (d[other]) out.push(`${own} has the type "${d.type}" and must not have the key "${other}"`);
    const s = d.state;
    if (d.type === 'state' && s) {
      if (!kinds.has(s.kind)) out.push(`${own} names the unknown state kind "${s.kind}"`);
      const edge = p.edges[s.edge];
      if (!edge) out.push(`${own} names the edge "${s.edge}", which has no entry in edges`);
      else if (edge.properties && !(s.label in edge.properties)) out.push(`${own} names the label property "${s.label}", which the edge "${s.edge}" does not declare. The properties are: ${Object.keys(edge.properties).join(', ') || 'none'}.`);
    }
    const e = d.eventmodeling;
    if (d.type === 'eventmodeling' && e) {
      const lanes = Object.entries(e.lanes ?? {});
      if (!lanes.length) out.push(`${own} has no lane in "lanes"`);
      for (const [kind, lane] of lanes) {
        if (!kinds.has(kind)) out.push(`${own} names the lane of the unknown kind "${kind}"`);
        if (!(EVENT_LANES as readonly string[]).includes(lane)) out.push(`${own} gives the kind "${kind}" the unknown lane "${String(lane)}". The lanes are: ${EVENT_LANES.join(', ')}.`);
      }
      const rows = e.rowLabels as unknown;
      if (rows !== undefined) {
        if (!rows || typeof rows !== 'object' || Array.isArray(rows)) out.push(`${own} has a "rowLabels" that is not a map`);
        else {
          for (const [row, label] of Object.entries(rows)) {
            if (!(ROW_KEYS as readonly string[]).includes(row)) out.push(`${own} names the label of the unknown row "${row}". The rows are: ${ROW_KEYS.join(', ')}.`);
            else if (typeof label !== 'string' || !label.trim()) out.push(`${own} gives the row "${row}" an empty label`);
          }
        }
      }
      // A steps field that is a link field or a refs field holds objects that name the node in the target key.
      const key = refs.get(e.steps) ?? (links.has(e.steps) ? linkTargetKey(p.edges, e.steps) : undefined);
      if (key !== undefined && e.node !== key) out.push(`${own} reads the node of a step from the key "${e.node}", but the field "${e.steps}" holds the node id in the key "${key}"`);
    }
  });
  return out;
}
