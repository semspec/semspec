// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Invented data of the dashboard tests: 2 graphs of a workspace, 1 for each profile of the decision helper, with statements,
// conditions that carry a status, and decisions in the list that `GET /api/decisions` returns.
import { buildModel, normalise, type Decision, type DecisionsPayload, type Graph, type Model, type ProfileInput, type WorkspaceData } from '@semspec/core';
import { T1, T2, T3, VARIANTS, type Variant } from './decisions';

// The variant with a statement for each node, and 2 conditions below `low1` with a status.
export function withContext(v: Variant): { model: Model; graph: Graph } {
  const n = v.names;
  const input = {
    ...v.input,
    kinds: [...(v.input.kinds as object[]), { id: 'cond', label: 'Condition', plural: 'Conditions', role: 'part', color: { light: '#1971c2', dark: '#74c0fc' } }],
    edges: { ...(v.input.edges as object), cond: { labels: ['Condition of', 'Has condition'], down: true } },
    parts: [{ kind: 'cond', owner: (v.input.kinds as { id: string }[])[1].id, field: 'conds', id: 'key', text: 'text', edge: 'cond', sectionTitle: 'Conditions' }],
    status: { label: 'Result', field: 'result', values: [{ value: 'pass', label: 'Pass', tone: 'good' }, { value: 'partial', label: 'Partial', tone: 'warn' }, { value: 'fail', label: 'Fail', tone: 'bad' }] },
  } as unknown as ProfileInput;
  const nodes = v.nodes.map((node) => {
    const id = String(node[n.id]);
    const base = { ...node, [n.statement]: `Statement of ${id}.` };
    if (id === 'low1') return { ...base, conds: [{ key: 'c1', text: 'First condition.', result: 'pass' }, { key: 'c2', text: 'Second condition.', result: 'fail' }] };
    if (id === 'low2') return { ...base, conds: [{ key: 'c1', text: 'Only condition.', result: 'pass' }] };
    return base;
  });
  const graph = { [n.nodes]: nodes } as Graph;
  return { model: buildModel(graph, normalise(input)), graph };
}

// The ids of the graphs of the workspace. The shop profile is the first.
export const GRAPHS = { shop: 'shop', library: 'library' } as const;

export function workspaceData(): WorkspaceData {
  return {
    title: 'Invented workspace',
    graphs: VARIANTS.map((v) => ({ id: v.label, label: `Project ${v.label}`, model: withContext(v).model })),
  };
}

export const variantOf = (label: string): Variant => VARIANTS.find((v) => v.label === label)!;

// An open decision. The tests change the parts.
export function decision(over: Partial<Decision> & { id: string }): Decision {
  return {
    status: 'open',
    question: `Question ${over.id}?`,
    options: [
      { id: 'short', label: 'Short labels', description: 'Fits the table' },
      { id: 'long', label: 'Long labels' },
    ],
    recommended: { option: 'short', reason: 'Short labels fit the narrow table.' },
    concerns: ['low1'],
    blocking: false,
    askedAt: T1,
    askedBy: ['agent-1'],
    route: { to: 'person' },
    history: [],
    ...over,
  };
}

export const answered = (over: Partial<Decision> & { id: string }, by: { type: 'agent' | 'person'; name: string }, choice = 'short', time = T2, reason = 'A reason.'): Decision =>
  decision({ ...over, status: 'answered', answer: { by, choice, reason, time } });

// The decisions of the 2 graphs.
export function payload(person = 'Dana'): DecisionsPayload {
  return {
    person,
    graphs: [
      {
        id: 'shop',
        label: 'Project shop',
        decisions: [
          decision({ id: 'dec-blocking', question: 'Which colour has the badge?', kind: 'style', concerns: ['low1', 'top2'], blocking: true, meanwhile: 'Build the table first.', askedAt: T1, route: { to: 'person', name: 'Dana', rule: 2 } }),
          decision({ id: 'dec-newest', question: 'How long is the title?', kind: 'wording', concerns: ['low2'], askedAt: T3, askedBy: ['agent-2'] }),
          decision({ id: 'dec-gone', question: 'What happens to the old node?', concerns: ['gone-node'], askedAt: T2, route: { to: 'role', name: 'design-lead' } }),
          answered({ id: 'dec-agent', question: 'Short or long names?', kind: 'style', concerns: ['low1'], askedAt: T1 }, { type: 'agent', name: 'agent-1' }, 'short', T2, 'The agent took the recommendation.'),
        ],
      },
      {
        id: 'library',
        label: 'Project library',
        decisions: [
          decision({ id: 'dec-lib', question: 'Which word names the shelf?', kind: 'naming', concerns: ['low1'], askedAt: T2, askedBy: ['agent-3', 'agent-4'] }),
          { ...answered({ id: 'dec-person', question: 'Where does the index go?', concerns: ['top1'], askedAt: T1 }, { type: 'person', name: 'Sam' }, 'long', T3, 'Sam took it.'), history: [{ by: { type: 'agent', name: 'agent-3' }, choice: 'short', reason: 'First answer.', time: T2 }] },
        ],
      },
    ],
  };
}
