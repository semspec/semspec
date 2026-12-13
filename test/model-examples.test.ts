// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the 2 model examples in `examples/`: the shop (a workspace with requirements and a domain model) and the document review.
// Both examples compose generic parts of a profile. The tests show that each example passes the strict check, that each rule of the
// shop example catches its own break, that the page holds the views, and that no name of an example is fixed in the source code.
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { buildIndex, buildModel, diagramFindings, diagramText, nodeDiagrams, type Index, type Profile, type WorkspaceData } from '@semspec/core';
import { eventmodeling, register, render, state } from './helpers/pele';
import { run } from '../packages/cli/src/index';
import { loadInputs } from '../packages/cli/src/inputs';
import { loadWorkspace } from '../packages/cli/src/workspace';

register(state, eventmodeling);

const root = new URL('../', import.meta.url).pathname;
const SHOP = join(root, 'examples', 'domain-model');
const REVIEW = join(root, 'examples', 'document-review');
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function command(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const code = await run(args);
    return { code, out: log.mock.calls.map((c) => c.join(' ')).join('\n'), err: error.mock.calls.map((c) => c.join(' ')).join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

const checkShop = (workspace = join(SHOP, 'workspace.yaml')) => command(['check', '--workspace', workspace, '--strict']);
const checkReview = (dir = REVIEW) => command(['check', '--graph', join(dir, 'graph'), '--profile', join(dir, 'profile.yaml'), '--strict']);

// The index of the graph with the id `id` of the shop workspace.
function shopIndex(id: 'req' | 'model'): Index {
  const { data } = loadWorkspace(join(SHOP, 'workspace.yaml'));
  return buildIndex(data.graphs.find((g) => g.id === id)!.model);
}
function reviewIndex(): Index {
  const { graph, profile } = loadInputs(join(REVIEW, 'graph'), join(REVIEW, 'profile.yaml'));
  return buildIndex(buildModel(graph, profile));
}

// The text of every diagram of every owner node of an index.
const diagramsOf = (index: Index) => index.model.nodes.flatMap((n) => nodeDiagrams(index, n.id));

describe('req-model-view-example: the shop example', () => {
  it('declares the commands, the queries, the events, the projections and the automations as plain data nodes with the shape of their data in fields', () => {
    const model = shopIndex('model').model;
    const of = (kind: string) => model.nodes.filter((n) => n.kind === kind);
    for (const kind of ['domain-command', 'domain-query', 'domain-event', 'projection', 'automation', 'ui-screen', 'user-flow', 'value-type', 'aggregate-root', 'lifecycle-state']) expect(of(kind).length, kind).toBeGreaterThan(0);
    // The profile gives each of them no role of its own: a kind is a name, a colour and a parent field.
    expect(model.profile.kinds.map((k) => k.role).sort()).toEqual(['hierarchy', 'hierarchy', 'hierarchy', 'hierarchy', 'hierarchy', 'linked', 'linked', 'linked', 'linked', 'linked']);
    // A command and an event hold a payload and metadata. A field has a name and a type.
    for (const n of [...of('domain-command'), ...of('domain-event')]) {
      for (const list of ['payloadFields', 'metaFields']) {
        const entries = n.d[list] as Record<string, string>[];
        expect(entries.length, `${n.id} ${list}`).toBeGreaterThan(0);
        for (const e of entries) expect(Object.keys(e).sort(), n.id).toEqual(['fieldName', 'valueType']);
      }
    }
    // A query holds typed input fields, as a command does.
    for (const q of of('domain-query')) expect((q.d.payloadFields as unknown[]).length, q.id).toBeGreaterThan(0);
    // An event names the command that causes it. An event from an outside callback names none.
    const noCommand = of('domain-event').filter((n) => !n.d.causedBy).map((n) => n.id);
    expect(noCommand).toEqual(['ev-payment-failed']);
    // A type holds either memberFields or a representation, and it can name a standard or an extension.
    for (const t of of('value-type')) expect(Boolean(t.d.memberFields) !== Boolean(t.d.representation), t.id).toBe(true);
    expect(of('value-type').map((t) => t.d.definedBy).filter(Boolean)).toEqual(expect.arrayContaining(['ISO 8601', 'Shop extension: the SKU scheme']));
    // A flow holds ordered steps, and a step can hold example data.
    const flow = of('user-flow')[0];
    expect((flow.d.timeline as Record<string, unknown>[]).some((s) => s.sampleData)).toBe(true);
  });

  it('declares the states below their owner, the transitions as refs with the event as an edge property, a state diagram for each owner and an event model for each flow', () => {
    const index = shopIndex('model');
    const p = index.profile;
    expect(p.kinds.find((k) => k.id === 'lifecycle-state')!.parents).toEqual([['ofAggregate']]);
    expect(p.refs!.find((r) => r.field === 'leadsTo')).toMatchObject({ target: 'nextState' });
    expect(p.edges.leadsTo.properties).toHaveProperty('drivenBy');
    const transitions = index.model.edges.filter((e) => e.k === 'leadsTo');
    expect(transitions.length).toBeGreaterThan(0);
    for (const e of transitions) expect(index.byId.get(e.p!.drivenBy as string)!.kind, `${e.s} to ${e.t}`).toBe('domain-event');
    expect(p.diagrams!.map((d) => [d.type, d.owner])).toEqual([['state', 'aggregate-root'], ['eventmodeling', 'user-flow']]);
    // 1 state diagram for each aggregate and 1 event model for each flow.
    const all = diagramsOf(index);
    expect(all.filter((d) => d.type === 'state').map((d) => d.owner)).toEqual(['agg-order', 'agg-payment']);
    expect(all.filter((d) => d.type === 'eventmodeling').map((d) => d.owner)).toEqual(['flow-place-order', 'flow-ship-order']);
    // The state diagram shows the nested state, and the event shows as the label of the transition.
    const order = all.find((d) => d.owner === 'agg-order')!.mermaid;
    expect(order).toContain('state n_st_paid {');
    expect(order).toContain('n_st_placed --> n_st_picking : Order paid');
    expect(order).toContain('[*] --> n_st_placed');
    expect(order).toContain('n_st_shipped --> [*]');
  });

  it('lists the rules of the requirement and puts each rule in gates.fail', () => {
    const p = shopIndex('model').profile;
    const rules = p.rules!;
    const types = (...ids: string[]) => rules.filter((r) => ids.includes(r.id)).map((r) => r.type);
    expect(types('one-start')).toEqual(['count']);
    expect(types('all-reached')).toEqual(['reachable']);
    expect(types('no-leaving-final')).toEqual(['no-out']);
    expect(types('transition-owner', 'parent-owner')).toEqual(['same-owner', 'same-owner']);
    expect(types('payload-equals-command')).toEqual(['equal']);
    expect(types('type-shape')).toEqual(['one-of']);
    expect(rules.filter((r) => r.type === 'target-kind').map((r) => r.id)).toEqual(['transition-event-kind', 'command-payload-type', 'command-meta-type', 'event-payload-type', 'event-meta-type', 'query-payload-type', 'projection-payload-type', 'member-type']);
    for (const r of rules) expect(p.gates!.fail, r.id).toContain(r.id);
  });

  it('passes the strict check of the workspace', async () => {
    const r = await checkShop();
    expect(r.out).toBe('check passed: 0 errors, 0 warnings');
    expect(r.code).toBe(0);
  });

  it('fails the strict check with the id of a rule for each copy that breaks exactly that rule', async () => {
    // Each case edits 1 file of the model graph. A new node keeps the other rules quiet: it is no start state, no target of a transition and no cause of an event.
    const add = (file: string, ...nodes: object[]) => (list: any[]) => list.push(...nodes);
    const badType = [{ fieldName: 'x', valueType: 'ev-order-paid' }];
    const cases: Record<string, { file: string; edit: (list: any[]) => void }> = {
      'one-start': { file: 'states', edit: (l) => (l.find((n) => n.id === 'st-paid').initial = true) },
      'all-reached': { file: 'states', edit: add('states', { id: 'st-lost', kind: 'lifecycle-state', title: 'Lost', ofAggregate: ['agg-order'] }) },
      'no-leaving-final': { file: 'states', edit: (l) => (l.find((n) => n.id === 'st-cancelled').leadsTo = [{ nextState: 'st-placed', drivenBy: 'ev-order-cancelled' }]) },
      'transition-owner': { file: 'states', edit: (l) => (l.find((n) => n.id === 'st-pending').leadsTo[0].drivenBy = 'ev-order-paid') },
      'parent-owner': { file: 'states', edit: (l) => (l.find((n) => n.id === 'st-captured').withinState = ['st-paid']) },
      'payload-equals-command': { file: 'events', edit: (l) => (l.find((n) => n.id === 'ev-order-paid').payloadFields = [{ fieldName: 'orderId', valueType: 'vt-uuid' }]) },
      'command-payload-type': { file: 'commands', edit: add('commands', { id: 'cmd-extra', kind: 'domain-command', title: 'Extra', ofAggregate: ['agg-order'], payloadFields: badType }) },
      'command-meta-type': { file: 'commands', edit: add('commands', { id: 'cmd-extra', kind: 'domain-command', title: 'Extra', ofAggregate: ['agg-order'], metaFields: badType }) },
      'event-payload-type': { file: 'events', edit: add('events', { id: 'ev-extra', kind: 'domain-event', title: 'Extra', ofAggregate: ['agg-order'], payloadFields: badType }) },
      'event-meta-type': { file: 'events', edit: add('events', { id: 'ev-extra', kind: 'domain-event', title: 'Extra', ofAggregate: ['agg-order'], metaFields: badType }) },
      'projection-payload-type': { file: 'projections', edit: add('projections', { id: 'proj-extra', kind: 'projection', title: 'Extra', payloadFields: badType }) },
      'query-payload-type': { file: 'queries', edit: add('queries', { id: 'qry-extra', kind: 'domain-query', title: 'Extra', payloadFields: badType }) },
      'transition-event-kind': { file: 'states', edit: (l) => (l.find((n) => n.id === 'st-pending').leadsTo[0].drivenBy = 'cmd-capture-payment') },
      'member-type': { file: 'types', edit: add('types', { id: 'vt-extra', kind: 'value-type', title: 'Extra', memberFields: badType }) },
      'type-shape': { file: 'types', edit: add('types', { id: 'vt-extra', kind: 'value-type', title: 'Extra', representation: 'text', memberFields: [{ fieldName: 'x', valueType: 'vt-uuid' }] }) },
    };
    const ruleIds = shopIndex('model').profile.rules!.map((r) => r.id);
    expect(Object.keys(cases).sort()).toEqual([...ruleIds].sort());
    for (const [rule, { file, edit }] of Object.entries(cases)) {
      const dir = mkdtempSync(join(tmpdir(), 'shop-'));
      made.push(dir);
      cpSync(SHOP, dir, { recursive: true });
      const path = join(dir, 'model', 'graph', `${file}.yaml`);
      const list = parse(readFileSync(path, 'utf8')) as any[];
      edit(list);
      writeFileSync(path, stringify(list));
      const r = await command(['check', '--workspace', join(dir, 'workspace.yaml'), '--strict', '--json']);
      const result = JSON.parse(r.out) as { ok: boolean; findings: { gate?: string; level: string; message: string }[] };
      expect(result.ok, rule).toBe(false);
      expect(r.code, rule).toBe(1);
      // Only the broken rule reports.
      expect([...new Set(result.findings.map((f) => f.gate ?? f.message))], rule).toEqual([rule]);
    }
  }, 120_000);

  it('writes a data block for each projection step of the event model, from the same field list as the commands and the events', () => {
    const index = shopIndex('model');
    for (const flow of ['flow-place-order', 'flow-ship-order']) {
      const text = diagramText(index, index.profile.diagrams![1], flow)!.mermaid;
      const steps = index.byId.get(flow)!.d.timeline as { stepNode: string }[];
      const projections = steps.map((x) => x.stepNode).filter((id) => index.byId.get(id)!.kind === 'projection');
      expect(projections.length, flow).toBeGreaterThan(0);
      for (const id of projections) {
        const box = index.byId.get(id)!.title.replace(/[^A-Za-z0-9]+/g, '_');
        const data = `f_${id.replace(/-/g, '_')}`;
        expect(text, id).toContain(`readmodel ${box} [[${data}]]`);
        const first = (index.byId.get(id)!.d.payloadFields as { fieldName: string; valueType: string }[])[0];
        expect(text, id).toContain(`data ${data} \`json\` {\n  "${first.fieldName}": "${first.valueType}"`);
      }
    }
  });

  it('shows the domain model in a view next to the requirements, and links a requirement to a node of the model by a cross link', () => {
    const { data, warnings } = loadWorkspace(join(SHOP, 'workspace.yaml'));
    expect(warnings).toEqual([]);
    expect(data.graphs.map((g) => g.id)).toEqual(['req', 'model']);
    expect(data.views!.map((v) => [v.id, v.graph])).toEqual([['req', 'req'], ['model', 'model']]);
    const links = data.graphs[0].model.crossLinks;
    expect(links.length).toBeGreaterThan(0);
    const model = new Set(data.graphs[1].model.nodes.map((n) => n.id));
    for (const l of links) {
      expect([l.field, l.graph], l.s).toEqual(['touchesModel', 'model']);
      expect(model.has(l.t), l.t).toBe(true);
    }
  });

  it('builds a workspace page that holds both views, the diagrams and the cross links', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shop-page-'));
    made.push(dir);
    const out = join(dir, 'page.html');
    expect((await command(['build', '--workspace', join(SHOP, 'workspace.yaml'), '--out', out])).code).toBe(0);
    const html = readFileSync(out, 'utf8');
    const m = html.match(/<script type="application\/json" id="graph-data">([\s\S]*?)<\/script>/);
    expect(m).toBeTruthy();
    const data = JSON.parse(m![1]) as WorkspaceData;
    expect(data.title).toBe('Shop workspace');
    expect(data.views!.map((v) => v.label)).toEqual(['Requirements', 'Domain model']);
    const model = data.graphs.find((g) => g.id === 'model')!.model;
    expect(model.profile.diagrams!.map((d) => d.id)).toEqual(['aggregate-states', 'flow-events']);
    expect(model.nodes.some((n) => n.id === 'flow-place-order')).toBe(true);
    const req = data.graphs.find((g) => g.id === 'req')!.model;
    expect(req.crossLinks.some((c) => c.s === 'req-place-order' && c.t === 'flow-place-order' && c.graph === 'model')).toBe(true);
  });
});

describe('req-model-view-example: the second example', () => {
  it('passes the strict check with the same rule types and the same diagram types and other names', async () => {
    const r = await checkReview();
    expect(r.out).toBe('check passed: 0 errors, 0 warnings');
    expect(r.code).toBe(0);
    const shop = shopIndex('model').profile;
    const review = reviewIndex().profile;
    expect([...new Set(review.rules!.map((x) => x.type))].sort()).toEqual([...new Set(shop.rules!.map((x) => x.type))].sort());
    expect(review.diagrams!.map((d) => d.type)).toEqual(shop.diagrams!.map((d) => d.type));
    const names = (p: Profile) => p.kinds.map((k) => k.id);
    expect(names(review).filter((k) => names(shop).includes(k))).toEqual([]);
    expect(Object.keys(review.edges).filter((e) => e in shop.edges)).toEqual([]);
  });

  it('names the rows of the event model of each example and draws the title of each node in its box', () => {
    for (const index of [shopIndex('model'), reviewIndex()]) {
      const flows = diagramsOf(index).filter((d) => d.type === 'eventmodeling');
      expect(flows.length).toBeGreaterThan(0);
      for (const d of flows) {
        expect(Object.keys(d.rowLabels).sort(), d.id).toEqual(['command', 'event', 'ui']);
        expect(d.rowLabels.command, d.id).toBe('Application');
        expect(d.rowLabels.event, d.id).toBe('Domain');
        expect(d.rowLabels.ui, d.id).toMatch(/^Presentation/);
        expect(Object.keys(d.titles).length, d.id).toBeGreaterThan(0);
        for (const [name, title] of Object.entries(d.titles)) {
          expect(d.mermaid, name).toContain(` ${name}`);
          expect(title.length, name).toBeGreaterThan(0);
        }
      }
    }
  });

  it('lets each pair of steps of each event model follow a pattern of event modeling, from the lanes of the profile', () => {
    // The pairs of lanes that follow each other in event modeling. A flow starts in the lane ui or the lane processor.
    const allowed = new Set(['ui>command', 'processor>command', 'command>event', 'event>event', 'event>readmodel', 'readmodel>ui', 'readmodel>processor']);
    const starts = new Set(['ui', 'processor']);
    for (const index of [shopIndex('model'), reviewIndex()]) {
      const diagram = index.profile.diagrams!.find((d) => d.type === 'eventmodeling')!;
      const em = diagram.eventmodeling!;
      const flows = index.model.nodes.filter((n) => n.kind === diagram.owner);
      expect(flows.length).toBeGreaterThan(0);
      for (const flow of flows) {
        const lanes = (flow.d[em.steps] as Record<string, string>[]).map((s) => em.lanes[index.byId.get(s[em.node])!.kind]);
        expect(lanes.every(Boolean), flow.id).toBe(true);
        expect(starts.has(lanes[0]), `${flow.id} starts with ${lanes[0]}`).toBe(true);
        for (let i = 1; i < lanes.length; i++) expect(allowed.has(`${lanes[i - 1]}>${lanes[i]}`), `${flow.id} step ${i + 1}: ${lanes[i - 1]} to ${lanes[i]}`).toBe(true);
      }
    }
  });

  it('draws each diagram of both examples with pele with no error', () => {
    for (const index of [shopIndex('model'), reviewIndex()]) {
      const all = diagramsOf(index);
      expect(all.map((d) => d.type).sort()).toEqual(index.profile.diagrams!.flatMap((d) => index.model.nodes.filter((n) => n.kind === d.owner).map(() => d.type)).sort());
      expect(all.length).toBeGreaterThanOrEqual(2);
      expect(diagramFindings(index)).toEqual([]);
      for (const d of all) {
        expect(d.problems, d.id).toEqual([]);
        const r = render(d.mermaid);
        expect(r.svg, `${d.id} of ${d.owner}`).toContain('<svg');
      }
    }
    // The review example has a state diagram for its document class and an event model for its scenario.
    const review = reviewIndex();
    expect(diagramText(review, review.profile.diagrams![0], 'dc-report')!.mermaid).toContain('state n_sg_in_review {');
    expect(diagramText(review, review.profile.diagrams![1], 'sc-first-review')!.mermaid).toContain('tf 06 command Approve');
  });
});

// The words of an example: the kind ids, the edge names, the names of the edge properties, the refs keys and the names of the fields of the nodes.
// The words that the profile maps to the id, the kind, the title and the statement of a node are not names of the example.
function wordsOf(profileFile: string, graphDir: string): Set<string> {
  const profile = parse(readFileSync(profileFile, 'utf8')) as Record<string, any>;
  const words = new Set<string>();
  for (const k of profile.kinds) words.add(k.id);
  for (const [name, edge] of Object.entries<any>(profile.edges ?? {})) {
    words.add(name);
    for (const p of Object.keys(edge.properties ?? {})) words.add(p);
  }
  for (const r of profile.refs ?? []) [r.field, r.target, r.note].forEach((w) => w && words.add(w));
  const own = new Set<string>([profile.source.id, profile.source.kind, ...profile.fields.title, ...profile.fields.statement, profile.lifecycle.field]);
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.yaml') ? [join(dir, e.name)] : []));
  for (const f of files(graphDir)) {
    for (const node of parse(readFileSync(f, 'utf8')) as Record<string, unknown>[]) {
      for (const [key, value] of Object.entries(node)) {
        words.add(key);
        // A list of objects, such as a payload or a list of transitions, has keys of its own.
        if (Array.isArray(value)) for (const item of value) if (item && typeof item === 'object') Object.keys(item).forEach((k) => words.add(k));
      }
    }
  }
  own.forEach((w) => words.delete(w));
  return words;
}

// The text of every source file of the packages. The starter files and the built files are not source.
function sourceText(): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name === 'starter') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js|css|html)$/.test(e.name)) out.push(readFileSync(p, 'utf8'));
    }
  };
  const packages = join(root, 'packages');
  for (const name of readdirSync(packages)) {
    if (name === 'adapters') for (const a of readdirSync(join(packages, name))) walk(join(packages, name, a, 'src'));
    else if (readdirSync(join(packages, name)).includes('src')) walk(join(packages, name, 'src'));
  }
  return out.join('\n');
}

// A copy of an example in a new folder. `edit` changes 1 list file of the graph.
function brokenCopy(example: string, graph: string, file: string, edit: (list: any[]) => void): string {
  const dir = mkdtempSync(join(tmpdir(), 'broken-'));
  made.push(dir);
  cpSync(example, dir, { recursive: true });
  const path = join(dir, graph, `${file}.yaml`);
  const list = parse(readFileSync(path, 'utf8')) as any[];
  edit(list);
  writeFileSync(path, stringify(list));
  return dir;
}

describe('req-model-view-example: a transition and an owner', () => {
  const shop = (file: string, edit: (l: any[]) => void) => command(['check', '--workspace', join(brokenCopy(SHOP, 'model/graph', file, edit), 'workspace.yaml'), '--strict', '--json']);
  const review = (file: string, edit: (l: any[]) => void) => {
    const dir = brokenCopy(REVIEW, 'graph', file, edit);
    return command(['check', '--graph', join(dir, 'graph'), '--profile', join(dir, 'profile.yaml'), '--strict', '--json']);
  };
  type Found = { findings: { gate?: string; message: string }[] };
  const found = (r: { out: string }) => (JSON.parse(r.out) as Found).findings;

  it('fails the strict check for a transition that leads to a node of another kind', async () => {
    const a = await shop('states', (l) => (l.find((n) => n.id === 'st-placed').leadsTo[0].nextState = 'cmd-place-order'));
    expect(a.code).toBe(1);
    expect(found(a).map((f) => f.message).join('\n')).toContain('leadsTo');
    const b = await review('stages', (l) => (l.find((n) => n.key === 'sg-draft').movesTo[0].toStage = 'act-submit'));
    expect(b.code).toBe(1);
    expect(found(b).map((f) => f.message).join('\n')).toContain('movesTo');
  });

  it('fails the strict check for a state with no owner link, with the gate unplaced', async () => {
    const a = await shop('states', (l) => l.push({ id: 'st-lost', kind: 'lifecycle-state', title: 'Lost' }));
    expect(a.code).toBe(1);
    expect(found(a).map((f) => f.gate)).toContain('unplaced');
    const b = await review('stages', (l) => l.push({ key: 'sg-lost', type: 'review-stage', label: 'Lost' }));
    expect(b.code).toBe(1);
    expect(found(b).map((f) => f.gate)).toContain('unplaced');
  });

  it('fails the strict check with the id of the rule for a transition property that names a node of another kind, in the second example', async () => {
    const b = await review('stages', (l) => (l.find((n) => n.key === 'sg-draft').movesTo[0].byAction = 'sg-reading'));
    expect(b.code).toBe(1);
    expect(found(b).map((f) => f.gate)).toEqual(['move-action-kind']);
  });
});

describe('req-model-view-example: no name in the code', () => {
  it('fixes no word of either example in the source code under packages', () => {
    const shop = wordsOf(join(SHOP, 'model', 'profile.yaml'), join(SHOP, 'model', 'graph'));
    const review = wordsOf(join(REVIEW, 'profile.yaml'), join(REVIEW, 'graph'));
    // The cross link field of the requirements of the shop is a name of the example too.
    const requirements = parse(readFileSync(join(SHOP, 'requirements', 'profile.yaml'), 'utf8')) as { crossLinks: { field: string }[] };
    requirements.crossLinks.forEach((c) => shop.add(c.field));
    // The 2 examples share no word.
    expect([...shop].filter((w) => review.has(w))).toEqual([]);
    expect(shop.size).toBeGreaterThan(25);
    expect(review.size).toBeGreaterThan(20);
    const text = sourceText();
    const used = [...shop, ...review].filter((w) => new RegExp(`(?<![\\w-])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text));
    expect(used).toEqual([]);
  });
});

describe('req-model-view-example: guide', () => {
  it('has a guide page that shows both examples and the starter, and the pages of the diagrams and the rules link to it', () => {
    const guide = readFileSync(join(root, 'docs', 'guide', 'model-views.md'), 'utf8');
    expect(guide).toMatch(/^id: model-views$/m);
    for (const word of ['examples/domain-model', 'examples/document-review', 'semspec init --starter domain-model', 'crossLinks', 'refs', 'rules', 'diagrams']) expect(guide, word).toContain(word);
    expect(guide).toMatch(/documents: \[[^\]]*req-model-view-example/);
    for (const page of ['diagrams.md', 'rules.md']) expect(readFileSync(join(root, 'docs', 'guide', page), 'utf8'), page).toContain('model-views.md');
  });
});
