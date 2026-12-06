// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Invented fixtures of the sign-off tests. The 2 variants hold the same shape with different names for the
// kinds, the fields, the sign-off field and the fields of an entry, so a hard-coded term fails a test.
import { buildModel, type Graph, type Model, type Profile } from '@semspec/core';

export interface SignoffVariant {
  label: string;
  // The profile as a profile file holds it.
  input: Record<string, any>;
  profile: Profile;
  names: {
    nodes: string;
    id: string;
    kind: string;
    owner: string;
    statement: string;
    extra: string;
    parts: string;
    partId: string;
    partText: string;
    checks: string;
    typeField: string;
    checkType: string;
    fileField: string;
    titleField: string;
    sign: string;
    name: string;
    email: string;
    date: string;
    print: string;
  };
}

const color = { light: '#3366aa', dark: '#99bbee' };
const kind = (id: string, role: string) => ({ id, label: id, plural: `${id}s`, role, color });

function alpha(extra: Record<string, any> = {}): SignoffVariant {
  const input = {
    project: 'Alpha',
    source: { nodes: 'nodes', id: 'id', kind: 'kind' },
    fields: { title: ['title'], statement: ['statement', 'summary'] },
    lifecycle: { field: 'state', fallback: 'draft' },
    kinds: [kind('requirement', 'hierarchy'), kind('condition', 'part'), kind('test', 'check'), kind('note', 'linked')],
    edges: { conditionOf: { labels: ['Condition of', 'Has condition'], down: true }, tested: { labels: ['Tested by', 'Tests'] } },
    parts: [{ kind: 'condition', owner: 'requirement', field: 'acceptance', id: 'id', text: 'text', edge: 'conditionOf' }],
    checks: { kind: 'test', field: 'tests', edge: 'tested', typeField: 'type', detail: { name: ['title'], file: 'file' }, types: { unit: { key: ['file', 'title'], title: ['title'] }, manual: { key: ['plan'], title: ['plan'] } } },
    signoff: { kinds: ['requirement'], field: 'signoffs' },
    ...extra,
  };
  return {
    label: 'alpha',
    input,
    profile: input as unknown as Profile,
    names: { nodes: 'nodes', id: 'id', kind: 'kind', owner: 'requirement', statement: 'statement', extra: 'rationale', parts: 'acceptance', partId: 'id', partText: 'text', checks: 'tests', typeField: 'type', checkType: 'unit', fileField: 'file', titleField: 'title', sign: 'signoffs', name: 'name', email: 'email', date: 'date', print: 'fingerprint' },
  };
}

function beta(extra: Record<string, any> = {}): SignoffVariant {
  const input = {
    project: 'Beta',
    source: { nodes: 'items', id: 'ref', kind: 'sort' },
    fields: { title: ['label'], statement: ['summary'] },
    lifecycle: { field: 'phase', fallback: 'planned' },
    kinds: [kind('story', 'hierarchy'), kind('scenario', 'part'), kind('probe', 'check'), kind('epic', 'hierarchy')],
    edges: { scenarioOf: { labels: ['Scenario of', 'Has scenario'], down: true }, probedBy: { labels: ['Probed by', 'Probes'] } },
    parts: [{ kind: 'scenario', owner: 'story', field: 'scenarios', id: 'key', text: 'body', edge: 'scenarioOf' }],
    checks: { kind: 'probe', field: 'probes', edge: 'probedBy', typeField: 'form', detail: { name: ['case'], file: 'path' }, types: { spec: { key: ['path', 'case'], title: ['case'] } } },
    signoff: { kinds: ['story'], field: 'approvals', entry: { name: 'who', email: 'mail', date: 'on', fingerprint: 'print' }, fingerprint: { fields: ['summary', 'remarks'] } },
    ...extra,
  };
  return {
    label: 'beta',
    input,
    profile: input as unknown as Profile,
    names: { nodes: 'items', id: 'ref', kind: 'sort', owner: 'story', statement: 'summary', extra: 'remarks', parts: 'scenarios', partId: 'key', partText: 'body', checks: 'probes', typeField: 'form', checkType: 'spec', fileField: 'path', titleField: 'case', sign: 'approvals', name: 'who', email: 'mail', date: 'on', print: 'print' },
  };
}

// The 2 variants. `extra` replaces or adds keys of the profile, for example a changed `signoff` key.
export const signoffVariants = (extra: (v: string) => Record<string, any> = () => ({})): SignoffVariant[] => [alpha(extra('alpha')), beta(extra('beta'))];

export const ALICE = { name: 'Alice Example', email: 'alice@example.org' };
export const BOB = { name: 'Bob Example', email: 'bob@example.org' };

// A node of the owner kind with 2 parts. The second part has a test and a manual check or a spec check.
export function ownerNode(v: SignoffVariant, id = 'node-1', over: Record<string, unknown> = {}): Record<string, any> {
  const n = v.names;
  return {
    [n.id]: id,
    [n.kind]: n.owner,
    [n.statement]: 'The system keeps a record of each change.',
    [n.extra]: 'Auditors need the history.',
    [n.parts]: [
      { [n.partId]: 'first', [n.partText]: 'A change adds a line to the record.' },
      { [n.partId]: 'second', [n.partText]: 'A line cannot be removed.', [n.checks]: [{ [n.typeField]: n.checkType, [n.fileField]: 'tests/record.test.ts', [n.titleField]: 'keeps the lines' }] },
    ],
    ...over,
  };
}

export const graphOf = (v: SignoffVariant, nodes: Record<string, unknown>[]): Graph => ({ [v.names.nodes]: nodes });

export const modelOf = (v: SignoffVariant, nodes: Record<string, unknown>[], extra: Record<string, unknown> = {}): Model => buildModel({ ...graphOf(v, nodes), ...extra }, v.profile);
