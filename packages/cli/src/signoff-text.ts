// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Adds the entries of a review to the text of a node file. The YAML Document API finds the node and its list field.
// Then the function inserts the lines of the new entries into the source text and removes the lines of the entries that a
// new entry replaces. The other lines stay as they are: the comments, the order of the keys, the quotes and the spaces.
// A shape that the splice cannot handle (a flow mapping, a flow list, an empty field) falls back to the writer of the
// YAML library for the whole file. That writer keeps the comments and the order of the keys, and it can change the layout.
import { isMap, isScalar, isSeq, parse, parseDocument, stringify, type Document, type YAMLMap, type YAMLSeq } from 'yaml';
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
    for (const item of items) {
      if (!isMap(item)) continue;
      const earlier = { name: String(item.get(op.names.name) ?? ''), email: String(item.get(op.names.email) ?? '') };
      const at = range(item);
      if (!samePerson(earlier, op.replace)) continue;
      if (!at) return undefined;
      const start = lineStart(text, text.lastIndexOf('-', at[0] - 1));
      edits.push({ start, end: lineEnd(text, at[1]).at, insert: '' });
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

// Adds the entries to the text of a node file. It throws a message when the text is not valid YAML.
export function applyEntryOps(text: string, ops: EntryOp[], rel: string): string {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(`The committed file "${rel}" is not valid YAML: ${doc.errors[0].message}`);
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const all: { edit: Edit; order: number }[] = [];
  for (const [order, op] of ops.entries()) {
    const edits = editsFor(text, doc, op, nl);
    if (!edits) return reserialize(doc, ops);
    edits.forEach((edit) => all.push({ edit, order }));
  }
  return applyEdits(text, all);
}
