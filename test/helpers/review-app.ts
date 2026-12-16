// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The fixtures and the mock server of the DOM tests of the review. The nodes follow the 2 invented profiles of the sign-off helper.
// The mock server answers the sign-off endpoints with the state that a test sets, and records each POST request.
import { vi } from 'vitest';
import { buildModel, buildReturnEntry, buildSignoffEntry, graphDiff, type Graph, type PageDiff, type SignoffPayload, type SignoffPendingItem, type SignoffSincePayload, type WorkspaceData } from '@semspec/core';
import { ALICE, BOB, graphOf, ownerNode, signoffVariants, type SignoffVariant } from './signoff';

export const DATE = '2026-01-31T09:30:00Z';
export const NOW = '2026-03-01T10:00:00Z';

// The 2 variants with a status, evidence, an external link and a provenance marker, so the card has all it can show.
const richer = (id: string): Record<string, any> => {
  const alpha = id === 'alpha';
  const fileField = alpha ? 'file' : 'path';
  const typeName = alpha ? 'unit' : 'spec';
  const base = {
    status: { field: 'status', label: 'Result', values: [{ value: 'pass', label: 'Pass', tone: 'good' }, { value: 'part', label: 'Partial', tone: 'warn' }, { value: 'fail', label: 'Fail', tone: 'bad' }] },
    evidence: { record: 'record.json', root: '.', inputs: [], adapters: [{ adapter: 'vitest-json', reports: ['r.json'], key: { rule: 'file-name', file: fileField, name: alpha ? 'title' : 'case' } }] },
    externalLinks: [{ label: 'Test source', template: `https://tests.example.org/{${fileField}}`, checkTypes: [typeName] }],
  };
  return alpha
    ? { ...base, vocabularies: { how: { label: 'How', definition: 'How a fact was obtained.', concepts: [{ code: 'inferred', label: 'Worked out' }, { code: 'read', label: 'Read in a source' }] } }, provenance: { label: 'How known', marker: { field: 'how', vocabulary: 'how' } } }
    : {
        ...base,
        vocabularies: { basis: { label: 'Basis', definition: 'The basis of a fact.', concepts: [{ code: 'guess', label: 'A guess' }, { code: 'read', label: 'Read in a source' }] } },
        provenance: { label: 'Basis', marker: { field: 'basis', vocabulary: 'basis' } },
        signoff: { kinds: ['story'], field: 'approvals', entry: { name: 'who', email: 'mail', date: 'on', fingerprint: 'print' }, fingerprint: { fields: ['summary', 'remarks'] }, reviewMarkers: ['guess'] },
      };
};

export const reviewVariants = (): SignoffVariant[] => signoffVariants(richer);

// The lifecycle states of the 2 variants for the status review. The first state of each list is the fallback.
export const STATES: Record<string, string[]> = { alpha: ['draft', 'ready', 'retired'], beta: ['planned', 'building', 'shipped'] };

// The 2 variants of the review with a list of lifecycle states, so the status review has states to set.
export const statusVariants = (): SignoffVariant[] =>
  signoffVariants((id) => {
    const base = richer(id);
    const field = id === 'alpha' ? 'state' : 'phase';
    return { ...base, lifecycle: { field, fallback: STATES[id][0], states: Object.fromEntries(STATES[id].map((s) => [s, s === 'retired' ? { muted: true } : {}])) } };
  });
export const markerOf = (v: SignoffVariant) => ({ field: v.label === 'alpha' ? 'how' : 'basis', code: v.label === 'alpha' ? 'inferred' : 'guess' });

export const OLD_TEXT = 'The system keeps an old record.';
export const NEW_TEXT = 'The system keeps a record of each change.';

export interface ReviewFixture {
  v: SignoffVariant;
  data: WorkspaceData;
  diff: PageDiff;
  base: Graph;
}

// The nodes of the page, in this order:
//   n-signed    a current sign-off of Alice, and a check with a derived result
//   n-outdated  an out-of-date sign-off of Alice, a changed statement and a derived result
//   n-new       a new node with the review marker
//   n-return    an open return of Bob, and the review marker
//   n-plain     a node of a kind that takes no sign-off
export function reviewFixture(v: SignoffVariant, options: { files?: boolean; life?: Record<string, string> } = { files: true }): ReviewFixture {
  const n = v.names;
  const withResult = (node: Record<string, any>, outcome = 'passed'): Record<string, any> => ({
    ...node,
    [n.parts]: (node[n.parts] as Record<string, any>[]).map((p, i) => (i === 1 ? { ...p, derivedStatus: outcome === 'passed' ? 'pass' : 'fail', verification: { outcome, stale: false } } : { ...p, derivedStatus: 'part', verification: { outcome: 'not-run', stale: false } })),
  });
  const signed = ownerNode(v, 'n-signed');
  const outdatedBefore = ownerNode(v, 'n-outdated', { [n.statement]: OLD_TEXT });
  const returned = ownerNode(v, 'n-return', { [markerOf(v).field]: markerOf(v).code });
  const current = [
    withResult({ ...signed, [n.sign]: [buildSignoffEntry(v.profile, signed, ALICE, DATE)] }),
    withResult({ ...ownerNode(v, 'n-outdated'), [n.sign]: [buildSignoffEntry(v.profile, outdatedBefore, ALICE, DATE)] }),
    ownerNode(v, 'n-new', { [markerOf(v).field]: markerOf(v).code }),
    { ...returned, returns: [buildReturnEntry(v.profile, returned, BOB, '2026-02-02T08:00:00Z', 'The second condition is vague.')] },
    { [n.id]: 'n-plain', [n.kind]: v.label === 'alpha' ? 'note' : 'epic', [v.label === 'alpha' ? 'title' : 'label']: 'A plain node' },
  ];
  const lifeField = v.profile.lifecycle.field;
  for (const [i, x] of current.entries()) if (options.life?.[x[n.id]]) current[i] = { ...x, [lifeField]: options.life[x[n.id]] };
  const graph = graphOf(v, current);
  const base = graphOf(v, [signed, outdatedBefore, returned, current[4]]);
  const model = buildModel(graph, v.profile);
  const files = options.files ? { files: Object.fromEntries(current.map((x) => [x[n.id], `graph/${x[n.id]}.yaml`])) } : {};
  const data: WorkspaceData = { title: v.label, graphs: [{ id: 'main', label: model.profile.project, model: { ...model, ...files } }] };
  const diff: PageDiff = { base: 'base-rev', choose: false, graphs: { main: graphDiff(base, graph, v.profile) } };
  return { v, data, diff, base };
}

export const pending = (node: string, action: 'signoff' | 'return' | 'state', over: Partial<SignoffPendingItem> = {}): SignoffPendingItem => ({
  node,
  action,
  ...(action === 'return' ? { comment: 'Too vague.' } : {}),
  name: ALICE.name,
  email: ALICE.email,
  time: NOW,
  fingerprint: 'f',
  file: `graph/${node}.yaml`,
  clean: true,
  ...over,
});

export interface MockServer {
  payload: SignoffPayload;
  since: Record<string, SignoffSincePayload>;
  patch: string;
  // The error that the next POST of a path gives, by path.
  fail: Record<string, { status: number; error: string }>;
  posts: { path: string; headers: Record<string, string>; body: Record<string, any> }[];
  gets: string[];
  commits: number;
}

export const freshServer = (project: string): MockServer => ({
  payload: { person: { name: ALICE.name, email: ALICE.email }, graphs: [{ id: 'main', label: project, pending: [], changed: [] }] },
  since: {},
  patch: 'diff --git a/graph/n-new.yaml b/graph/n-new.yaml\n+signoffs:\n',
  fail: {},
  posts: [],
  gets: [],
  commits: 0,
});

const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

// Replaces fetch with the mock server. A request to another path throws, so a test sees an unexpected request.
export function mockSignoff(server: MockServer): void {
  const graph = () => server.payload.graphs[0];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      if (!init?.method || init.method === 'GET') server.gets.push(url);
      if (url === '/api/signoff') return reply(200, JSON.parse(JSON.stringify(server.payload)));
      if (url === '/api/signoff/patch') return reply(200, server.patch);
      if (url.startsWith('/api/signoff/since?')) {
        const params = new URLSearchParams(url.split('?')[1]);
        const found = server.since[params.get('node')!];
        return found ? reply(200, found) : reply(404, { error: `Unknown node "${params.get('node')}".` });
      }
      if (url.startsWith('/api/signoff/') && init?.method === 'POST') {
        const body = JSON.parse(init.body!) as Record<string, any>;
        server.posts.push({ path: url, headers: init.headers ?? {}, body });
        const failed = server.fail[url];
        if (failed) return reply(failed.status, { error: failed.error });
        if (url === '/api/signoff/decide') {
          const item = pending(body.node, body.action, { ...(body.comment !== undefined ? { comment: body.comment } : {}) });
          graph().pending = [...graph().pending.filter((p) => !(p.node === body.node && p.action !== 'state')), item];
          return reply(200, { graph: body.graph, decision: item });
        }
        if (url === '/api/signoff/state') {
          const item = pending(body.node, 'state', { state: body.state, from: body.from });
          graph().pending = [...graph().pending.filter((p) => !(p.node === body.node && p.action === 'state')), item];
          return reply(200, { graph: body.graph, decision: item });
        }
        if (url === '/api/signoff/withdraw') {
          const mine = (p: SignoffPendingItem) => p.node === body.node && (p.action === 'state') === (body.action === 'state');
          const removed = graph().pending.filter(mine).length;
          graph().pending = graph().pending.filter((p) => !mine(p));
          return reply(200, { graph: body.graph, node: body.node, withdrawn: removed });
        }
        if (url === '/api/signoff/commit') {
          server.commits++;
          const done = { commit: 'abcdef0123456789', signedOff: graph().pending.filter((p) => p.action === 'signoff').map((p) => p.node), returned: graph().pending.filter((p) => p.action === 'return').map((p) => p.node), ...(graph().pending.some((p) => p.action === 'state') ? { stateChanged: graph().pending.filter((p) => p.action === 'state').map((p) => ({ node: p.node, from: 'x', to: p.state })) } : {}), warnings: [] as string[] };
          graph().pending = [];
          return reply(200, { commits: [done] });
        }
      }
      throw new Error(`Unexpected request ${url}`);
    }),
  );
}
