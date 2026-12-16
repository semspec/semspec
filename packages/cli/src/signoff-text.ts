// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Adds the entries of a review to the text of a node file. The YAML Document API finds the node and its list field.
// Then the function inserts the lines of the new entries into the source text and removes the lines of the entries that a
// new entry replaces. The other lines stay as they are: the comments, the order of the keys, the quotes and the spaces.
// A shape that the splice cannot handle (a flow mapping, a flow list, an empty field) falls back to the writer of the
// YAML library for the whole file. That writer keeps the comments and the order of the keys, and it can change the layout.
import { Scalar, isMap, isScalar, isSeq, parse, parseDocument, stringify, type Document, type YAMLMap, type YAMLSeq } from 'yaml';
import { samePerson, type Profile, type SignoffEntryFields } from '@semspec/core';

export type Path = (string | number)[];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// The path of a node in the parsed text of a graph file: the whole mapping, an item of a list, or an item of the list below the nodes key.
export function nodePath(root: unknown, profile: Profile, id: string): Path | undefined {
  const idKey = profile.source.id;
  const has = (v: unknown) => isObject(v) && String(v[idKey]) === id;
  if (has(root)) return [];
  if (Array.isArray(root)) {
    const i = root.findIndex(has);
    return i < 0 ? undefined : [i];
  }
  const list = isObject(root) ? root[profile.source.nodes] : undefined;
  if (Array.isArray(list)) {
    const i = list.findIndex(has);
    return i < 0 ? undefined : [profile.source.nodes, i];
  }
  return undefined;
}

export const valueAt = (root: unknown, path: Path): Record<string, unknown> => path.reduce<any>((v, k) => v[k], root);

// The text of a file as parsed JavaScript values.
export const readRoot = (text: string): unknown => parse(text);

// 1 entry to add to the list field of 1 node.
export interface EntryOp {
  path: Path;
  field: string;
  entry: Record<string, string>;
  // A sign-off replaces the earlier entries of the same person. A return replaces none.
  replace?: { name: string; email: string };
  names: Required<SignoffEntryFields>;
}

interface Edit {
  start: number;
  end: number;
  insert: string;
}

const range = (node: unknown): [number, number, number] | undefined => (node as { range?: [number, number, number] } | null | undefined)?.range;

// The lines of an entry as a block mapping. The date is a quoted text, as the guide shows it.
function entryLines(entry: Record<string, string>, dateField: string): string[] {
  return Object.entries(entry).flatMap(([k, v]) => (k === dateField ? [`${k}: ${JSON.stringify(v)}`] : stringify({ [k]: v }, { lineWidth: 0 }).trimEnd().split('\n')));
}

// The position of the start of the line that holds a position.
const lineStart = (text: string, at: number): number => text.lastIndexOf('\n', at - 1) + 1;

// The position after the line break that ends the line of a position, and whether the text has that line break.
function lineEnd(text: string, at: number): { at: number; broken: boolean } {
  // A range of a block scalar can end after its last line break. The position is then the start of the next line.
  if (at > 0 && text[at - 1] === '\n') return { at, broken: true };
  const i = text.indexOf('\n', at);
  return i < 0 ? { at: text.length, broken: false } : { at: i + 1, broken: true };
}

// The splice edits for 1 operation, or undefined when the shape needs the writer of the library.
function editsFor(text: string, doc: Document, op: EntryOp, nl: string): Edit[] | undefined {
  const map = (op.path.length ? doc.getIn(op.path, true) : doc.contents) as YAMLMap | null;
  if (!isMap(map) || map.flow || !range(map) || !map.items.length) return undefined;
  const list = map.get(op.field, true);
  const lines = entryLines(op.entry, op.names.date);
  const insertAt = (after: number, indent: number, content: string[]): Edit => {
    const end = lineEnd(text, after);
    const body = content.map((l) => ' '.repeat(indent) + l).join(nl);
    return end.broken ? { start: end.at, end: end.at, insert: `${body}${nl}` } : { start: end.at, end: end.at, insert: `${nl}${body}` };
  };
  if (list === undefined) {
    // The field is new. It goes after the last line of the node, with the indent of the keys of the node.
    const first = map.items[0].key as unknown;
    const at = range(first)?.[0];
    if (at === undefined) return undefined;
    const indent = at - lineStart(text, at);
    const body = [`${op.field}:`, ...lines.map((l, i) => `  ${i === 0 ? '- ' : '  '}${l}`)];
    return [insertAt(range(map)![1], indent, body)];
  }
  if (!isSeq(list) || (list as YAMLSeq).flow || !(list as YAMLSeq).items.length || !range(list)) return undefined;
  const items = (list as YAMLSeq).items;
  const firstAt = range(items[0])?.[0];
  if (firstAt === undefined) return undefined;
  const dash = text.lastIndexOf('-', firstAt - 1);
  const first = lineStart(text, firstAt);
  // The item starts after the dash and the white space, on the line of the dash.
  if (dash < first || text.slice(dash + 1, firstAt).trim() !== '') return undefined;
  const dashColumn = dash - first;
  const contentColumn = firstAt - first;
  const edits: Edit[] = [];
  if (op.replace) {
    for (const [i, item] of items.entries()) {
      if (!isMap(item)) continue;
      const earlier = { name: String(item.get(op.names.name) ?? ''), email: String(item.get(op.names.email) ?? '') };
      const at = range(item);
      if (!samePerson(earlier, op.replace)) continue;
      if (!at) return undefined;
      // The marker of the item is the first dash at the start of a line after the end of the item before it.
      // A dash in a comment between the marker and the mapping is not the marker.
      const from = i === 0 ? lineStart(text, range(list)![0]) : lineEnd(text, range(items[i - 1])![1]).at;
      const marker = /^[ \t]*-(?=[ \t\r\n])/m.exec(text.slice(from));
      if (!marker || from + marker.index >= at[0]) return undefined;
      edits.push({ start: from + marker.index, end: lineEnd(text, at[1]).at, insert: '' });
    }
  }
  const body = lines.map((l, i) => (i === 0 ? `- ${l}` : `${' '.repeat(contentColumn - dashColumn)}${l}`));
  edits.push(insertAt(range(list)![1], dashColumn, body));
  return edits;
}

// Applies the edits from the end of the text to the start. Insertions at the same place keep their order.
function applyEdits(text: string, edits: { edit: Edit; order: number }[]): string {
  let out = text;
  for (const { edit } of [...edits].sort((a, b) => b.edit.start - a.edit.start || b.order - a.order)) out = out.slice(0, edit.start) + edit.insert + out.slice(edit.end);
  return out;
}

// The writer of the library, for the shapes that the splice does not handle.
function reserialize(doc: Document, ops: EntryOp[]): string {
  for (const op of ops) {
    const map = (op.path.length ? doc.getIn(op.path, true) : doc.contents) as YAMLMap | null;
    if (!isMap(map)) throw new Error('The node is not a mapping in its file.');
    const list = map.get(op.field, true);
    const item = doc.createNode(op.entry) as YAMLMap;
    const date = item.get(op.names.date, true);
    if (isScalar(date)) date.type = 'QUOTE_DOUBLE';
    if (isSeq(list)) {
      if (op.replace) list.items = list.items.filter((x) => !(isMap(x) && samePerson({ name: String(x.get(op.names.name) ?? ''), email: String(x.get(op.names.email) ?? '') }, op.replace!)));
      if (!list.items.length) list.flow = false;
      list.add(item);
    } else if (list === undefined || (isScalar(list) && list.value === null)) {
      const created = doc.createNode([op.entry]) as YAMLSeq;
      const first = created.items[0] as YAMLMap;
      const d = first.get(op.names.date, true);
      if (isScalar(d)) d.type = 'QUOTE_DOUBLE';
      map.set(op.field, created);
    } else throw new Error(`The field "${op.field}" is not a list in its file.`);
  }
  return doc.toString({ lineWidth: 0 });
}

// The value with the keys of each mapping in order, as text. 2 values with the same content give the same text.
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

// The parsed content that the text must have after the operations: the old content, the replaced entries removed and the new entries added.
function expectedContent(text: string, ops: EntryOp[]): string {
  const root = parse(text) as unknown;
  for (const op of ops) {
    const node = valueAt(root, op.path);
    const list = Array.isArray(node[op.field]) ? (node[op.field] as unknown[]) : [];
    const kept = op.replace ? list.filter((x) => !(isObject(x) && samePerson({ name: String(x[op.names.name] ?? ''), email: String(x[op.names.email] ?? '') }, op.replace!))) : list;
    node[op.field] = [...kept, op.entry];
  }
  return canonical(root);
}

// Adds the entries to the text of a node file. It throws a message when the text is not valid YAML.
// The result must hold the same nodes with the expected entries. The function checks it by reading the result again.
// A splice that fails the check falls back to the writer of the library. When that fails too, the function throws and the caller writes nothing.
export function applyEntryOps(text: string, ops: EntryOp[], rel: string): string {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(`The committed file "${rel}" is not valid YAML: ${doc.errors[0].message}`);
  const expected = expectedContent(text, ops);
  const holds = (out: string): boolean => {
    try {
      return canonical(parse(out)) === expected;
    } catch {
      return false;
    }
  };
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const all: { edit: Edit; order: number }[] = [];
  let spliced = true;
  for (const [order, op] of ops.entries()) {
    const edits = editsFor(text, doc, op, nl);
    if (!edits) {
      spliced = false;
      break;
    }
    edits.forEach((edit) => all.push({ edit, order }));
  }
  if (spliced) {
    const out = applyEdits(text, all);
    if (holds(out)) return out;
  }
  const out = reserialize(parseDocument(text), ops);
  if (!holds(out)) throw new Error(`The entries cannot be written into "${rel}" without a change of its other content, so Semspec writes nothing. Add the entries by hand.`);
  return out;
}

// ---------- the set of a field ----------

// 1 value to set in 1 field of a node. The field holds a text.
export interface FieldOp {
  path: Path;
  field: string;
  value: string;
}

// The words that a reader of YAML 1.1 reads as a boolean or as null. A value with 1 of these words gets quotes, so every reader reads a text.
const YAML_1_1_WORDS = /^(y|n|yes|no|on|off|true|false|null|~)$/i;

// The text of a value in a YAML file: plain when it is safe, else in quotes.
function valueText(value: string): string {
  const text = stringify(value, { lineWidth: 0 }).trimEnd();
  return YAML_1_1_WORDS.test(value) || text.includes('\n') ? JSON.stringify(value) : text;
}

// The edits that set 1 field, or undefined when the shape needs the writer of the library.
// A field that exists gets the new text in place of its value, so a comment after the value stays. A missing field gets a new line after the last line of the node.
function fieldEdits(text: string, doc: Document, op: FieldOp, nl: string): Edit[] | undefined {
  const map = (op.path.length ? doc.getIn(op.path, true) : doc.contents) as YAMLMap | null;
  if (!isMap(map) || map.flow || !range(map) || !map.items.length) return undefined;
  const pair = map.items.find((p) => isScalar(p.key) && p.key.value === op.field);
  if (pair) {
    const value = pair.value;
    const at = range(value);
    if (!isScalar(value) || !at || value.value === null || at[0] === at[1]) return undefined;
    if (value.type !== 'PLAIN' && value.type !== 'QUOTE_DOUBLE' && value.type !== 'QUOTE_SINGLE') return undefined;
    return [{ start: at[0], end: at[1], insert: valueText(op.value) }];
  }
  const first = range(map.items[0].key as unknown)?.[0];
  if (first === undefined) return undefined;
  const indent = first - lineStart(text, first);
  const end = lineEnd(text, range(map)![1]);
  const line = `${' '.repeat(indent)}${op.field}: ${valueText(op.value)}`;
  return [end.broken ? { start: end.at, end: end.at, insert: `${line}${nl}` } : { start: end.at, end: end.at, insert: `${nl}${line}` }];
}

// Sets the fields in the text of a node file. The other lines stay as they are: the comments, the order of the keys, the quotes and the spaces.
// The function checks the result by reading it again. A splice that fails the check falls back to the writer of the library.
// It throws a message when the text is not valid YAML or no way keeps the other content.
export function applyFieldOps(text: string, ops: FieldOp[], rel: string): string {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(`The committed file "${rel}" is not valid YAML: ${doc.errors[0].message}`);
  const root = parse(text) as unknown;
  for (const op of ops) valueAt(root, op.path)[op.field] = op.value;
  const expected = canonical(root);
  const holds = (out: string): boolean => {
    try {
      return canonical(parse(out)) === expected;
    } catch {
      return false;
    }
  };
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const all: { edit: Edit; order: number }[] = [];
  let spliced = true;
  for (const [order, op] of ops.entries()) {
    const edits = fieldEdits(text, doc, op, nl);
    if (!edits) {
      spliced = false;
      break;
    }
    edits.forEach((edit) => all.push({ edit, order }));
  }
  if (spliced) {
    const out = applyEdits(text, all);
    if (holds(out)) return out;
  }
  const again = parseDocument(text);
  // The writer prints a word like `on` as a plain value. A reader of YAML 1.1 reads it as a boolean, so the value gets quotes.
  for (const op of ops) {
    const scalar = new Scalar(op.value);
    if (YAML_1_1_WORDS.test(op.value)) scalar.type = 'QUOTE_DOUBLE';
    again.setIn([...op.path, op.field], scalar);
  }
  const out = again.toString({ lineWidth: 0 });
  if (!holds(out)) throw new Error(`The state cannot be written into "${rel}" without a change of its other content, so Semspec writes nothing. Set the state by hand.`);
  return out;
}
