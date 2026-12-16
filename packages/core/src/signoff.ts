// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Requirement sign-off. A person reviews a node and signs it off. The sign-off is an entry in a list
// field of the node. The entry holds the person, the date and the fingerprint of the node. The signed
// git commit that adds the entry proves who signed. The cli checks that commit.
// The fingerprint is a change detector. It is not a security feature. This module does no I/O.
// Semspec has no rule for how many sign-offs a node needs. 1 current sign-off makes a node signed off.
import { textHash } from './embed.js';
import { evidenceOf, keyFields } from './evidence.js';
import { allLinkFields, getPath, kindOf, refsOf } from './profile.js';
import { provenanceFields } from './provenance.js';
import { reviewMarkerProblems } from './signoff-page.js';
import type { Graph, NodeSignoff, Profile, ReturnEntryState, SignoffAction, SignoffDecision, SignoffEntryFields, SignoffEntryState, SignoffSpec } from './types.js';

// The names of the fields of 1 entry that a profile leaves out.
export const DEFAULT_SIGNOFF_ENTRY_FIELDS: Required<SignoffEntryFields> = { name: 'name', email: 'email', date: 'date', fingerprint: 'fingerprint', comment: 'comment' };

// The name of the list field of the returns for revision, when a profile leaves it out.
export const DEFAULT_SIGNOFF_RETURN_FIELD = 'returns';

// The key of the graph that holds the hash of each test file, by file. The cli sets it when the profile asks for the hashes.
export const SIGNOFF_FILE_HASHES_KEY = 'signoffFileHashes';

// The names of the fields of 1 entry, with the defaults filled in.
export const signoffEntryFields = (spec: SignoffSpec): Required<SignoffEntryFields> => ({ ...DEFAULT_SIGNOFF_ENTRY_FIELDS, ...spec.entry });

// The name of the list field that holds the returns for revision.
export const signoffReturnField = (spec: SignoffSpec): string => spec.returnField ?? DEFAULT_SIGNOFF_RETURN_FIELD;

// The node fields that go into the fingerprint. The default is the statement fields of the profile.
export const signoffFingerprintFields = (p: Profile, spec: SignoffSpec): string[] => spec.fingerprint?.fields ?? p.fields.statement;

// The kind of a node as the model has it: the value of the kind field, or the default kind of the profile.
export const nodeKind = (p: Profile, node: Record<string, unknown>): string => {
  const v = node[p.source.kind];
  return v === undefined || v === null || v === '' ? String(p.source.defaultKind ?? v) : String(v);
};

// True when the profile has the key `signoff` and the kind takes a sign-off.
export const takesSignoff = (p: Profile, kind: string): boolean => p.signoff?.kinds.includes(kind) === true;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---------- the profile ----------

// The node fields that hold something other than a text or a list of texts, so they cannot go into a fingerprint.
function structuredFields(p: Profile): Map<string, string> {
  const out = new Map<string, string>();
  const add = (name: string | undefined, what: string) => name !== undefined && !out.has(name) && out.set(name, what);
  add(p.source.id, 'the id key');
  add(p.source.kind, 'the kind key');
  p.parts?.forEach((x) => add(x.field, 'a part field'));
  p.embedded?.forEach((x) => add(x.field.split('.')[0], 'an embedded field'));
  add(p.checks?.field, 'the check field');
  allLinkFields(p).forEach((f) => add(f, 'a link field'));
  refsOf(p).forEach((r) => add(r.field, 'a refs field'));
  add(p.supersededBy, 'the superseded field');
  p.crossLinks?.forEach((c) => add(c.field, 'a cross link field'));
  return out;
}

// The fields that the sign-off field must not share with. Each has a meaning of its own in the profile.
function claimedFields(p: Profile): Map<string, string> {
  const out = structuredFields(p);
  const add = (name: string | undefined, what: string) => name !== undefined && !out.has(name) && out.set(name, what);
  p.fields.title.forEach((f) => add(f, 'a title field'));
  p.fields.statement.forEach((f) => add(f, 'a statement field'));
  add(p.fields.level, 'the level field');
  add(p.fields.delivery, 'the delivery field');
  add(p.fields.decided, 'the decided field');
  add(p.lifecycle.field, 'the lifecycle field');
  add(p.status?.field, 'the status field');
  add(p.status?.detail?.field, 'the status detail field');
  add(p.source.origin, 'the origin field');
  add(p.source.markdown?.body, 'the Markdown body field');
  provenanceFields(p.provenance).forEach((f) => add(f, 'a provenance part'));
  add(p.iri?.field, 'the IRI field');
  return out;
}

// The problems of the `signoff` key of a profile. A profile with no key has none.
export function profileSignoffProblems(p: Profile): string[] {
  const s = p.signoff;
  if (!s) return [];
  const out: string[] = [];
  for (const k of s.kinds) {
    const kind = kindOf(p, k);
    if (!kind) out.push(`profile signoff kinds names the unknown kind "${k}"`);
    else if (kind.role === 'check') out.push(`profile signoff kinds names the kind "${k}", which has the role "check". A check takes no sign-off.`);
  }
  const claimed = claimedFields(p);
  if (claimed.has(s.field)) out.push(`profile signoff field "${s.field}" is also ${claimed.get(s.field)}. Use a different field for the sign-offs.`);
  const names = signoffEntryFields(s);
  const used = new Map<string, string>();
  for (const [part, name] of Object.entries(names)) {
    const other = used.get(name);
    if (other) out.push(`profile signoff entry uses the field "${name}" for "${other}" and for "${part}". Use a different field for each.`);
    else used.set(name, part);
  }
  const returnField = signoffReturnField(s);
  if (returnField === s.field) out.push(`profile signoff returnField "${returnField}" is also the sign-off field. Use a different field for the returns.`);
  else if (claimed.has(returnField)) out.push(`profile signoff returnField "${returnField}" is also ${claimed.get(returnField)}. Use a different field for the returns.`);
  if (signoffFingerprintFields(p, s).includes(returnField)) out.push(`profile signoff returnField "${returnField}" is also a fingerprint field. A return cannot be part of the fingerprint.`);
  const structured = structuredFields(p);
  const seen = new Set<string>();
  for (const f of signoffFingerprintFields(p, s)) {
    if (seen.has(f)) out.push(`profile signoff fingerprint fields names "${f}" twice`);
    seen.add(f);
    if (f === s.field) out.push(`profile signoff fingerprint fields names "${f}", which is the sign-off field. The sign-off cannot be part of its own fingerprint.`);
    else if (structured.has(f)) out.push(`profile signoff fingerprint fields names "${f}", which is ${structured.get(f)}. A fingerprint field holds a text or a list of texts.`);
  }
  if (s.fingerprint?.testFiles && !p.parts?.length) out.push('profile signoff fingerprint testFiles needs parts, because the test files belong to the checks of the parts');
  if (s.fingerprint?.testFiles && !evidenceOf(p) && !p.checks?.detail?.file) out.push('profile signoff fingerprint testFiles needs evidence with a file key rule, or a checks detail file, so Semspec knows which field holds the test file');
  out.push(...reviewMarkerProblems(p));
  return out;
}

// The problems of the sign-off data of 1 node of the graph. Each text starts with `has`. A node of a kind that takes no sign-off has none.
export function signoffNodeProblems(p: Profile, node: Record<string, unknown>): string[] {
  const s = p.signoff;
  if (!s || !takesSignoff(p, nodeKind(p, node))) return [];
  const out: string[] = [];
  for (const f of signoffFingerprintFields(p, s)) {
    const v = node[f];
    const text = (x: unknown) => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean';
    if (v !== undefined && v !== null && !text(v) && !(Array.isArray(v) && v.every(text))) out.push(`has the fingerprint field "${f}" with a value that is not a text or a list of texts`);
  }
  const names = signoffEntryFields(s);
  const entryProblems = (field: string, what: string, parts: readonly (keyof SignoffEntryFields)[]) => {
    const list = node[field];
    if (list === undefined || list === null) return;
    if (!Array.isArray(list)) return void out.push(`has the ${what} field "${field}", which is not a list`);
    list.forEach((entry, i) => {
      if (!isObject(entry)) return out.push(`has the ${what} ${i + 1} in "${field}", which is not an object`);
      for (const part of parts) {
        const v = entry[names[part]];
        if (typeof v !== 'string' || !v.trim()) out.push(`has the ${what} ${i + 1} in "${field}" with no text in "${names[part]}"`);
      }
    });
  };
  entryProblems(s.field, 'sign-off', ['name', 'email', 'date', 'fingerprint']);
  entryProblems(signoffReturnField(s), 'return', ['name', 'email', 'date', 'fingerprint', 'comment']);
  return out;
}

// ---------- the fingerprint ----------

// A value in its normal form: runs of white space and line breaks in a text become 1 space, and the keys of an object are sorted.
function canonical(v: unknown): unknown {
  if (typeof v === 'string') return v.replace(/\s+/g, ' ').trim();
  if (Array.isArray(v)) return v.map(canonical);
  if (isObject(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
  return v;
}

const present = (v: unknown): boolean => v !== undefined && v !== null && v !== '';

// The field of a check that holds its test file, for each check type that an adapter or the detail of the profile names.
function testFileField(p: Profile, type: string): string | undefined {
  for (const a of evidenceOf(p)?.adapters ?? []) {
    if (a.checkTypes && !a.checkTypes.includes(type)) continue;
    if (a.key.rule !== 'class-method') return keyFields(a.key)[0];
  }
  return p.checks?.detail?.file;
}

// The test files of the checks of 1 node, as the checks write them. Used to ask the cli for the hash of each file.
export function signoffTestFiles(p: Profile, node: Record<string, unknown>): string[] {
  const found = new Set<string>();
  if (!p.checks || !takesSignoff(p, nodeKind(p, node))) return [];
  for (const part of p.parts ?? []) {
    if (part.owner !== nodeKind(p, node)) continue;
    for (const item of Array.isArray(node[part.field]) ? (node[part.field] as unknown[]) : []) {
      for (const check of Array.isArray((item as Record<string, unknown>)?.[p.checks.field]) ? ((item as Record<string, unknown[]>)[p.checks.field]) : []) {
        const field = testFileField(p, String(getPath(check, p.checks.typeField)));
        const file = field === undefined ? undefined : getPath(check, field);
        if (typeof file === 'string' && file) found.add(file);
      }
    }
  }
  return [...found].sort();
}

// The test files of all nodes of a graph that takes sign-offs.
export function graphTestFiles(p: Profile, graph: Graph): string[] {
  const nodes = graph[p.source.nodes];
  const found = new Set<string>();
  if (p.signoff?.fingerprint?.testFiles && Array.isArray(nodes)) for (const n of nodes) if (isObject(n)) signoffTestFiles(p, n).forEach((f) => found.add(f));
  return [...found].sort();
}

// The identity of 1 linked check: its type and the key fields that the profile gives the check type.
// A check type with no key gives the whole check.
function checkIdentity(p: Profile, check: unknown): string {
  const checks = p.checks!;
  const type = String(getPath(check, checks.typeField));
  const spec = checks.types?.[type];
  const rest = spec ? spec.key.map((f) => canonical(getPath(check, f) ?? '')) : [canonical(check)];
  return JSON.stringify([type, ...rest]);
}

// The fingerprint of a node. `node` is the node as the graph file holds it. It reads only authored values.
// `fileHashes` maps a test file to its hash. The profile asks for it with `fingerprint.testFiles`.
// A change of white space only does not change the result. The order of the keys of the node does not change it.
export function signoffFingerprint(p: Profile, node: Record<string, unknown>, fileHashes?: Record<string, string>): string {
  const s = p.signoff;
  if (!s) throw new Error('The profile has no key "signoff".');
  const fields: Record<string, unknown> = {};
  for (const f of [...new Set(signoffFingerprintFields(p, s))].sort()) {
    const c = canonical(node[f]);
    if (present(c) && !(Array.isArray(c) && !c.length)) fields[f] = c;
  }
  const parts: unknown[] = [];
  if (s.fingerprint?.parts !== false) {
    for (const part of p.parts ?? []) {
      if (part.owner !== nodeKind(p, node)) continue;
      const items = Array.isArray(node[part.field]) ? (node[part.field] as Record<string, unknown>[]) : [];
      parts.push(
        ...items.map((item) => {
          const checks = p.checks && Array.isArray(item[p.checks.field]) ? (item[p.checks.field] as unknown[]) : [];
          const files = s.fingerprint?.testFiles
            ? [...new Set(checks.flatMap((c) => { const field = testFileField(p, String(getPath(c, p.checks!.typeField))); const f = field === undefined ? undefined : getPath(c, field); return typeof f === 'string' && f ? [f] : []; }))].sort().map((f) => [f, fileHashes?.[f] ?? ''])
            : [];
          return { field: part.field, id: canonical(item[part.id] ?? ''), text: canonical(item[part.text] ?? ''), checks: [...new Set(checks.map((c) => checkIdentity(p, c)))].sort(), files };
        }),
      );
    }
  }
  return textHash(JSON.stringify({ fields, parts }));
}

// ---------- the entries ----------

// The data of 1 entry as the node file holds it. The state is not part of the file.
export interface SignoffRecord {
  name: string;
  email: string;
  date: string;
  fingerprint: string;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

// The key that tells 2 entries of the same person apart from others: the email without case, or the name when there is no email.
const personKey = (r: SignoffRecord): string => (r.email.trim() ? r.email.trim().toLowerCase() : `\u0000${r.name.trim().toLowerCase()}`);

// The entries of the sign-off field of a node. An entry of the same person replaces the earlier entry of that person.
// A replaced entry leaves the list, and the new entry takes the place of the last one.
export function readSignoffRecords(p: Profile, node: Record<string, unknown>): SignoffRecord[] {
  const s = p.signoff;
  const list = s ? node[s.field] : undefined;
  if (!s || !Array.isArray(list)) return [];
  const names = signoffEntryFields(s);
  const byPerson = new Map<string, SignoffRecord>();
  for (const item of list) {
    if (!isObject(item)) continue;
    const record: SignoffRecord = { name: text(item[names.name]), email: text(item[names.email]), date: text(item[names.date]), fingerprint: text(item[names.fingerprint]) };
    byPerson.delete(personKey(record));
    byPerson.set(personKey(record), record);
  }
  return [...byPerson.values()];
}

// The data of 1 entry of a return for revision as the node file holds it.
export interface ReturnRecord extends SignoffRecord {
  comment: string;
}

// The entries of the return field of a node, in the order of the file. A return does not replace an earlier return.
export function readReturnRecords(p: Profile, node: Record<string, unknown>): ReturnRecord[] {
  const s = p.signoff;
  const list = s ? node[signoffReturnField(s)] : undefined;
  if (!s || !Array.isArray(list)) return [];
  const names = signoffEntryFields(s);
  return list.filter(isObject).map((item) => ({ name: text(item[names.name]), email: text(item[names.email]), date: text(item[names.date]), fingerprint: text(item[names.fingerprint]), comment: text(item[names.comment]) }));
}

// The sign-offs of a node with their state, or undefined when the profile has no key or the kind takes no sign-off.
// An entry is current when its fingerprint equals the fingerprint of the node, and outdated when not.
// The node is signed off when at least 1 entry is current.
export function nodeSignoff(p: Profile, node: Record<string, unknown>, fileHashes?: Record<string, string>): NodeSignoff | undefined {
  if (!p.signoff || !takesSignoff(p, nodeKind(p, node))) return undefined;
  const fingerprint = signoffFingerprint(p, node, fileHashes);
  const entries: SignoffEntryState[] = readSignoffRecords(p, node).map((r) => ({ ...r, state: r.fingerprint === fingerprint ? 'current' : 'outdated' }));
  const returns: ReturnEntryState[] = readReturnRecords(p, node).map((r) => ({ ...r, state: r.fingerprint === fingerprint ? 'open' : 'answered' }));
  return { fingerprint, entries, returns, signed: entries.some((e) => e.state === 'current') };
}

// The entry that a sign-off writes into the sign-off field of a node. A person is a name and an email.
// `date` is a date or a timestamp. A Date becomes a UTC timestamp with seconds, for example 2026-01-31T09:30:00Z.
export function buildSignoffEntry(p: Profile, node: Record<string, unknown>, person: { name: string; email: string }, date: Date | string, fileHashes?: Record<string, string>): Record<string, string> {
  const s = p.signoff;
  if (!s) throw new Error('The profile has no key "signoff".');
  if (!takesSignoff(p, nodeKind(p, node))) throw new Error(`The kind "${nodeKind(p, node)}" takes no sign-off.`);
  if (!person.name.trim() || !person.email.trim()) throw new Error('A sign-off needs the name and the email of the person.');
  const names = signoffEntryFields(s);
  return {
    [names.name]: person.name.trim(),
    [names.email]: person.email.trim(),
    [names.date]: typeof date === 'string' ? date : `${date.toISOString().slice(0, 19)}Z`,
    [names.fingerprint]: signoffFingerprint(p, node, fileHashes),
  };
}

// The entry that a return for revision writes into the return field of a node. The comment is required.
export function buildReturnEntry(p: Profile, node: Record<string, unknown>, person: { name: string; email: string }, date: Date | string, comment: string, fileHashes?: Record<string, string>): Record<string, string> {
  if (!comment.trim()) throw new Error('A return for revision needs a comment.');
  const entry = buildSignoffEntry(p, node, person, date, fileHashes);
  return { ...entry, [signoffEntryFields(p.signoff!).comment]: comment.trim() };
}

// The text of a state for a message: the name, the email and the date of an entry.
export const signoffPerson = (e: SignoffRecord): string => `${e.name || e.email}${e.name && e.email ? ` <${e.email}>` : ''}${e.date ? ` on ${e.date}` : ''}`;

// ---------- the decisions of a review ----------

// A UTC time with seconds, for example 2026-01-31T09:30:00Z. The input is a Date or the text of a time.
export function signoffTimestamp(time: Date | string): string {
  const d = typeof time === 'string' ? new Date(time) : time;
  if (Number.isNaN(d.getTime())) throw new Error(`The time "${String(time)}" is not valid.`);
  return `${d.toISOString().slice(0, 19)}Z`;
}

// True when 2 people are the same person: the same email without case, or the same name when both have no email.
export const samePerson = (a: { name: string; email: string }, b: { name: string; email: string }): boolean =>
  personKey({ ...a, date: '', fingerprint: '' }) === personKey({ ...b, date: '', fingerprint: '' });

// The action and the comment of a decision, checked. A return needs a comment. A sign-off keeps none.
export function checkDecision(action: unknown, comment: unknown): { action: SignoffAction; comment?: string } {
  if (action !== 'signoff' && action !== 'return') throw new Error('The action must be "signoff" or "return".');
  if (comment !== undefined && typeof comment !== 'string') throw new Error('The comment must be a text.');
  if (action === 'return') {
    const text = (comment ?? '').trim();
    if (!text) throw new Error('A return for revision needs a comment.');
    return { action, comment: text };
  }
  return { action };
}

// True when the decision is a change of the lifecycle state. It has its own place for a node, apart from a sign-off or a return.
export const isStateDecision = (d: Pick<SignoffDecision, 'action'>): boolean => d.action === 'state';

// The decisions with a new decision. A decision of the same person for the same node of the same graph replaces the earlier one.
// A state change replaces an earlier state change only. A sign-off and a return replace each other only.
export function addDecision(list: SignoffDecision[], decision: SignoffDecision): SignoffDecision[] {
  return [...list.filter((d) => !(d.graph === decision.graph && d.node === decision.node && samePerson(d, decision) && isStateDecision(d) === isStateDecision(decision))), decision];
}

// The decisions without the decisions for 1 node of 1 graph. `removed` is the number of decisions that left.
// With `action` 'state', only the state change of the node leaves. Without it, the sign-off and the return of the node leave.
export function withdrawDecisions(list: SignoffDecision[], graph: string, node: string, action?: 'state'): { list: SignoffDecision[]; removed: number } {
  const kept = list.filter((d) => !(d.graph === graph && d.node === node && isStateDecision(d) === (action === 'state')));
  return { list: kept, removed: list.length - kept.length };
}

// The version of the format of the pending file.
export const SIGNOFF_PENDING_VERSION = 1;

// The text of the pending file.
export const pendingText = (list: SignoffDecision[]): string => `${JSON.stringify({ version: SIGNOFF_PENDING_VERSION, decisions: list }, null, 2)}\n`;

// The decisions of the text of a pending file. An empty text gives no decision. It throws a message for a text that is not valid.
export function parsePendingText(text: string): SignoffDecision[] {
  if (!text.trim()) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new Error(`The pending file is not valid JSON: ${(e as Error).message}`);
  }
  if (!isObject(value) || value.version !== SIGNOFF_PENDING_VERSION || !Array.isArray(value.decisions)) throw new Error(`The pending file must be an object with "version": ${SIGNOFF_PENDING_VERSION} and a list "decisions".`);
  return value.decisions.map((item, i) => {
    if (!isObject(item)) throw new Error(`The decision ${i + 1} of the pending file is not an object.`);
    for (const key of ['graph', 'node', 'name', 'email', 'time', 'fingerprint'] as const) if (typeof item[key] !== 'string' || !item[key]) throw new Error(`The decision ${i + 1} of the pending file has no text in "${key}".`);
    if (item.action === 'state') {
      if (typeof item.state !== 'string' || !item.state) throw new Error(`The decision ${i + 1} of the pending file has no text in "state".`);
      if (typeof item.from !== 'string' || !item.from) throw new Error(`The decision ${i + 1} of the pending file has no text in "from".`);
      return { graph: item.graph as string, node: item.node as string, action: 'state', state: item.state, from: item.from, name: item.name as string, email: item.email as string, time: item.time as string, fingerprint: item.fingerprint as string };
    }
    const { action, comment } = checkDecision(item.action, item.comment);
    return { graph: item.graph as string, node: item.node as string, action, ...(comment !== undefined ? { comment } : {}), name: item.name as string, email: item.email as string, time: item.time as string, fingerprint: item.fingerprint as string };
  });
}

// The entry that a decision writes into its node. `node` is the node as the committed file holds it.
// It throws when the fingerprint of the node differs from the fingerprint that the person saw.
export function decisionEntry(p: Profile, node: Record<string, unknown>, d: SignoffDecision, fileHashes?: Record<string, string>): Record<string, string> {
  if (d.action === 'state') throw new Error('A state change has no entry.');
  const person = { name: d.name, email: d.email };
  const entry = d.action === 'return' ? buildReturnEntry(p, node, person, d.time, d.comment ?? '', fileHashes) : buildSignoffEntry(p, node, person, d.time, fileHashes);
  if (entry[signoffEntryFields(p.signoff!).fingerprint] !== d.fingerprint) throw new Error(`The node "${d.node}" changed after the decision of ${d.name}. Withdraw the decision and decide again.`);
  return entry;
}

// The message of the review commit. It names the nodes and ends with the Signed-off-by line of the person.
// `states` are the lifecycle changes. Each line names the node, the old state and the new state.
export function signoffCommitMessage(person: { name: string; email: string }, signedOff: string[], returned: string[], states: { node: string; from: string; to: string }[] = []): string {
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const parts = [
    ...(signedOff.length ? [`sign off ${count(signedOff.length, 'node')}`] : []),
    ...(returned.length ? [`return ${count(returned.length, 'node')} for revision`] : []),
    ...(states.length ? [`set the state of ${count(states.length, 'node')}`] : []),
  ];
  const subject = parts.length ? `${parts[0][0].toUpperCase()}${parts[0].slice(1)}${parts.length > 1 ? ` and ${parts.slice(1).join(' and ')}` : ''}` : 'Review nodes';
  const lines = [subject, ''];
  if (signedOff.length) lines.push('Signed off:', ...signedOff.map((id) => `- ${id}`), '');
  if (returned.length) lines.push('Returned for revision:', ...returned.map((id) => `- ${id}`), '');
  if (states.length) lines.push('State changed:', ...states.map((s) => `- ${s.node}: ${s.from} to ${s.to}`), '');
  lines.push(`Signed-off-by: ${person.name} <${person.email}>`);
  return lines.join('\n');
}
