// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of `skip` in an entry of the profile key `deliverables`: a node in a skipped lifecycle state has no deliverable to meet.
// The 2 fixture profiles are the product profile (lifecycle states planned, active, dropped) and the domain profile (active, closed).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { deliverableReport, gateFindings, gaps, indexGraphs, slice, type DeliverableSpec, type GraphIndex } from '@semspec/core';
import { run } from '../packages/cli/src/index';
import { validateProfile } from '../packages/cli/src/validate';
import { loadWorkspace } from '../packages/cli/src/workspace';

const workspacePath = new URL('../fixtures/workspace/workspace.json', import.meta.url).pathname;
const base = loadWorkspace(workspacePath).data.graphs;

function graphsWith(req: Record<string, DeliverableSpec>, domain: Record<string, DeliverableSpec> = {}, fail: string[] = []): GraphIndex[] {
  return indexGraphs(
    base.map((g) => ({ ...g, model: { ...g.model, profile: { ...g.model.profile, deliverables: g.id === 'req' ? req : domain, ...(fail.length ? { gates: { fail: fail as never } } : {}) } } })),
  );
}
const ids = (r: { findings: { node: string }[] }) => r.findings.map((f) => f.node);
const lifecycleOf = (graphs: GraphIndex[], graph: string, id: string) => graphs.find((g) => g.id === graph)!.index.byId.get(id)!.lifecycle;

describe('skip in the report', () => {
  it('skips the nodes in a listed lifecycle state on the product profile', () => {
    const all = graphsWith({ story: { fields: ['note'] } });
    expect(lifecycleOf(all, 'req', 'story-save-card')).toBe('planned');
    expect(lifecycleOf(all, 'req', 'story-search-synonyms')).toBe('active');
    const withAll = deliverableReport(all, { graph: 'req' });
    expect(ids(withAll)).toContain('story-save-card');
    expect(ids(withAll)).toContain('story-search-synonyms');
    const skipping = deliverableReport(graphsWith({ story: { fields: ['note'], skip: ['planned'] } }), { graph: 'req' });
    expect(ids(skipping)).not.toContain('story-save-card');
    expect(ids(skipping)).toContain('story-search-synonyms');
    expect(skipping.nodes).toBe(withAll.nodes - ids(withAll).filter((id) => lifecycleOf(all, 'req', id) === 'planned').length);
    const two = deliverableReport(graphsWith({ story: { fields: ['note'], skip: ['planned', 'active'] } }), { graph: 'req' });
    expect(ids(two)).not.toContain('story-search-synonyms');
  });
  it('skips the nodes in a listed lifecycle state on the domain profile', () => {
    const open = deliverableReport(graphsWith({}, { shop: { fields: ['note'] } }), { graph: 'domain' });
    expect(open.findings.length).toBeGreaterThan(0);
    const closed = open.findings.filter((f) => f.node === 'shop-oldcart');
    expect(closed).toHaveLength(1);
    const skipping = deliverableReport(graphsWith({}, { shop: { fields: ['note'], skip: ['closed'] } }), { graph: 'domain' });
    expect(ids(skipping)).not.toContain('shop-oldcart');
    expect(skipping.findings).toHaveLength(open.findings.length - 1);
    expect(skipping.nodes).toBe(open.nodes - 1);
    expect(deliverableReport(graphsWith({}, { shop: { fields: ['note'], skip: ['active'] } }), { graph: 'domain' }).findings.map((f) => f.node)).toEqual(['shop-oldcart']);
  });
  it('skips only the kind that lists the state', () => {
    const r = deliverableReport(graphsWith({ story: { fields: ['note'], skip: ['planned'] }, epic: { fields: ['note'] } }), { graph: 'req' });
    expect(r.findings.filter((f) => f.kind === 'epic').length).toBeGreaterThan(0);
    expect(ids(r)).not.toContain('story-save-card');
  });
});

describe('skip in the gate, the gaps and the slice', () => {
  const spec = { story: { checks: 'node' as const, skip: ['planned'] } };
  const plain = { story: { checks: 'node' as const } };
  it('skips the node in the gate kind missing-deliverable', () => {
    const open = gateFindings(graphsWith(plain, {}, ['missing-deliverable'])).map((f) => f.node);
    expect(open).toContain('story-pay-by-card');
    expect(lifecycleOf(graphsWith(plain), 'req', 'story-pay-by-card')).toBe('planned');
    expect(gateFindings(graphsWith(spec, {}, ['missing-deliverable'])).map((f) => f.node)).not.toContain('story-pay-by-card');
  });
  it('skips the node in the gaps tool', () => {
    const scoped = (graphs: GraphIndex[]) => (gaps(graphs, 'req', 'story-pay-by-card') as { missingDeliverables: { node: string }[] }).missingDeliverables.map((x) => x.node);
    expect(scoped(graphsWith(plain))).toContain('story-pay-by-card');
    expect(scoped(graphsWith(spec))).not.toContain('story-pay-by-card');
  });
  it('skips the node in the slice', () => {
    expect(slice(graphsWith(plain), { graph: 'req', id: 'story-pay-by-card' }).deliverables.missing.map((x) => x.node)).toContain('story-pay-by-card');
    expect(slice(graphsWith(spec), { graph: 'req', id: 'story-pay-by-card' }).deliverables.missing.map((x) => x.node)).not.toContain('story-pay-by-card');
  });
});

describe('skip in the check command', () => {
  const made: string[] = [];
  afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const fixture = (name: string) => new URL(`../fixtures/product/${name}`, import.meta.url).pathname;
  async function check(skip: string[] | undefined): Promise<{ code: number; subjects: string[] }> {
    const dir = mkdtempSync(join(tmpdir(), 'dlv-skip-'));
    made.push(dir);
    const entry = { checks: 'node', ...(skip ? { skip } : {}) };
    const profile = { ...JSON.parse(readFileSync(fixture('profile.json'), 'utf8')), deliverables: { story: entry }, gates: { fail: ['missing-deliverable'] } };
    writeFileSync(join(dir, 'profile.json'), JSON.stringify(profile));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const code = await run(['check', '--graph', fixture('graph.json'), '--profile', join(dir, 'profile.json'), '--json']);
      const findings = JSON.parse(log.mock.calls.map((c) => c.join(' ')).join('\n')).findings as { subject: string; gate?: string }[];
      return { code, subjects: findings.filter((f) => f.gate === 'missing-deliverable').map((f) => f.subject) };
    } finally {
      log.mockRestore();
    }
  }
  it('does not fail on a node in a skipped lifecycle state', async () => {
    const open = await check(undefined);
    expect(open.code).toBe(1);
    expect(open.subjects).toContain('story-pay-by-card');
    const skipping = await check(['planned']);
    expect(skipping.subjects).not.toContain('story-pay-by-card');
  });
});

describe('skip in the profile check', () => {
  const dir = new URL('../fixtures/workspace/domain/', import.meta.url).pathname;
  const domainProfile = () => parse(readFileSync(join(dir, 'profile.yaml'), 'utf8')) as Record<string, unknown>;
  const check = (p: Record<string, unknown>) => validateProfile(p, undefined, dir);
  const profile = (i: number) => (i === 0 ? (structuredClone(base[0].model.profile) as unknown as Record<string, unknown>) : domainProfile());
  it('accepts a list of lifecycle states of the profile and refuses an unknown state or a wrong shape', () => {
    expect(validateProfile({ ...profile(0), deliverables: { story: { fields: ['summary'], skip: ['planned', 'dropped'] } } })).toEqual([]);
    expect(check({ ...profile(1), deliverables: { market: { fields: ['summary'], skip: ['closed', 'active'] } } })).toEqual([]);
    expect(validateProfile({ ...profile(0), deliverables: { story: { skip: ['closed'] } } }).join()).toContain('lifecycle state "closed"');
    expect(check({ ...profile(1), deliverables: { market: { skip: ['planned'] } } }).join()).toContain('lifecycle state "planned"');
    expect(validateProfile({ ...profile(0), deliverables: { story: { skip: [] } } }).length).toBeGreaterThan(0);
    expect(validateProfile({ ...profile(0), deliverables: { story: { skip: 'planned' } } }).length).toBeGreaterThan(0);
    expect(validateProfile({ ...profile(0), deliverables: { story: { skip: [3] } } }).length).toBeGreaterThan(0);
  });
});
