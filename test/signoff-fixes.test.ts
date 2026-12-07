// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the fixes of the review of the whole sign-off branch: the fingerprint that a decision carries, the commit of an entry in
// a graph that is 1 file or has merges, the removal of a replaced entry, the default kind, and the identity of each graph.
// The repositories are real git in temporary folders. The git setup is isolated, see test/helpers/signoff-git.ts.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { DEFAULT_SIGNOFF_ENTRY_FIELDS, buildModel, buildSignoffEntry, graphPerson, signoffFingerprint, type SignoffPayload } from '@semspec/core';
import { TOKEN_HEADER } from '../packages/cli/src/api-guard';
import type { DecisionGraphRef } from '../packages/cli/src/decisions-api';
import { run, startServer } from '../packages/cli/src/index';
import { commitPending } from '../packages/cli/src/signoff-commit';
import { ReviewError, decide, listReview } from '../packages/cli/src/signoff-review';
import { applyEntryOps } from '../packages/cli/src/signoff-text';
import { Repo, useSigningSetup, writeProject } from './helpers/signoff-git';
import { ALICE, BOB, ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const setup = useSigningSetup();
const GIT = 120_000;
const NOW = '2026-03-01T10:00:00.000Z';
const opts = { now: () => NOW };
const variants = signoffVariants();

interface Fixture {
  v: SignoffVariant;
  repo: Repo;
  graph: string;
  profile: string;
  ref: DecisionGraphRef;
  file: (id: string) => string;
}

function fixture(v: SignoffVariant, extra: Record<string, unknown> = {}, nodes = [ownerNode(v), ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' })], repo = setup.repo()): Fixture {
  const p = writeProject(v, repo, nodes, extra);
  repo.commit('Add the project', false);
  return { v, repo, ...p, ref: { id: 'main', label: 'Main', graphPath: p.graph, profilePath: p.profile, exclude: [] } };
}

// The result of `semspec check` as JSON.
async function check(graph: string, profile: string): Promise<{ code: number; json: { errors: number; warnings: number; findings: { level: string; message: string }[] } }> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const code = await run(['check', '--graph', graph, '--profile', profile, '--json']);
    return { code, json: JSON.parse(log.mock.calls.map((c) => c.join(' ')).join('\n')) };
  } finally {
    log.mockRestore();
  }
}

describe('req-signoff-review: the fingerprint of a decision', () => {
  it('decide: refuses a decision whose fingerprint differs from the node now, with the status 409, and saves nothing', async () => {
    for (const v of variants) {
      const f = fixture(v);
      const seen = signoffFingerprint(v.profile, ownerNode(v));
      // Someone commits a change of the node after the card showed it.
      const file = f.file('node-1');
      f.repo.write(file, f.repo.read(file).replace('keeps a record of each change.', 'keeps a record of each change and each read.'));
      f.repo.commit('Change the node', false);
      let error: unknown;
      try {
        decide(f.ref, { node: 'node-1', action: 'signoff', fingerprint: seen }, opts);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ReviewError);
      expect((error as ReviewError).status).toBe(409);
      expect((error as ReviewError).message).toContain('The node changed after the page showed it.');
      expect(listReview([f.ref], opts).graphs[0].pending).toEqual([]);
      expect(f.repo.pendingText()).toBe('');
      // The fingerprint of the node now is taken, and a decision with no fingerprint takes the one of the moment.
      const now = listReview([f.ref], opts);
      expect(now.graphs[0].pending).toEqual([]);
      const current = signoffFingerprint(v.profile, { ...ownerNode(v), [v.names.statement]: 'The system keeps a record of each change and each read.' });
      expect(decide(f.ref, { node: 'node-1', action: 'signoff', fingerprint: current }, opts).fingerprint).toBe(current);
    }
  }, GIT);

  it('decide: the endpoint needs the field fingerprint as a text, and refuses a request with none or with another type, with the status 400 and nothing saved', async () => {
    const [v] = variants;
    const f = fixture(v);
    const server = await startServer(f.graph, f.profile, 0, '127.0.0.1', [], undefined, opts);
    try {
      const html = await (await fetch(server.url)).text();
      const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1];
      const post = (body: Record<string, unknown>) => fetch(new URL('/api/signoff/decide', server.url), { method: 'POST', headers: { 'content-type': 'application/json', [TOKEN_HEADER]: token }, body: JSON.stringify({ graph: 'main', node: 'node-1', action: 'signoff', ...body }) });
      for (const body of [{}, { fingerprint: '' }, { fingerprint: 5 }, { fingerprint: null }, { fingerprint: ['x'] }]) {
        const r = await post(body);
        expect([JSON.stringify(body), r.status]).toEqual([JSON.stringify(body), 400]);
        expect(((await r.json()) as { error: string }).error).toContain('The field "fingerprint" must be a text');
      }
      expect(f.repo.pendingText()).toBe('');
    } finally {
      await server.close();
    }
  }, GIT);

  it('decide: the endpoint takes the field fingerprint, and answers 409 with the message when it is not the current one', async () => {
    const [v] = variants;
    const f = fixture(v);
    const server = await startServer(f.graph, f.profile, 0, '127.0.0.1', [], undefined, opts);
    try {
      const html = await (await fetch(server.url)).text();
      const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1];
      const post = (fingerprint: unknown) => fetch(new URL('/api/signoff/decide', server.url), { method: 'POST', headers: { 'content-type': 'application/json', [TOKEN_HEADER]: token }, body: JSON.stringify({ graph: 'main', node: 'node-1', action: 'signoff', fingerprint }) });
      const stale = await post('0'.repeat(14));
      expect(stale.status).toBe(409);
      expect(((await stale.json()) as { error: string }).error).toContain('The node changed after the page showed it.');
      expect((await post(5)).status).toBe(400);
      expect(f.repo.pendingText()).toBe('');
      const model = buildModel((await import('../packages/cli/src/inputs')).loadInputs(f.graph, f.profile).graph, v.profile);
      const ok = await post(model.nodes.find((n) => n.id === 'node-1')!.signoff!.fingerprint);
      expect(ok.status).toBe(200);
    } finally {
      await server.close();
    }
  }, GIT);
});

describe('req-signoff-commit: the commit of an entry', () => {
  it('verify: a graph that is 1 JSON file or 1 YAML file with a list of nodes has its committed sign-off verified', async () => {
    for (const v of variants) {
      for (const format of ['json', 'yaml'] as const) {
        const repo = setup.repo();
        const entry = buildSignoffEntry(v.profile, ownerNode(v), ALICE, '2026-01-31T09:30:00Z');
        const nodes = [{ ...ownerNode(v), [v.names.sign]: [entry] }, ownerNode(v, 'node-2')];
        const graph = join(repo.dir, `graph.${format}`);
        const profile = join(repo.dir, 'profile.json');
        const text = format === 'json' ? JSON.stringify({ [v.names.nodes]: nodes }, null, 2) : stringify({ [v.names.nodes]: nodes });
        writeFileSync(profile, JSON.stringify(v.input));
        // 1 signed commit adds the entry. The check verifies it, so it has no finding.
        writeFileSync(graph, text);
        repo.commit('Add the graph with a sign-off', true);
        expect((await check(graph, profile)).json).toMatchObject({ errors: 0, warnings: 0, findings: [] });
        // An entry that an unsigned commit adds is an error. The old reading took the file for 1 node and said that the entry is not committed.
        const other = setup.repo();
        const graph2 = join(other.dir, `graph.${format}`);
        const profile2 = join(other.dir, 'profile.json');
        writeFileSync(profile2, JSON.stringify(v.input));
        writeFileSync(graph2, text);
        other.commit('Add the graph with a sign-off', false);
        const bad = await check(graph2, profile2);
        expect(bad.code).toBe(1);
        expect(bad.json.findings.map((x) => x.message).join('\n')).toContain('has no signature');
      }
    }
  }, GIT);

  // The 2 branches change the same node file. The entry comes with the first branch, in a signed commit. The other branch changes a
  // comment of the file. The merge commit is unsigned.
  const branches = (v: SignoffVariant, entryInMerge: boolean) => {
    const f = fixture(v);
    const file = f.file('node-1');
    const dates = (day: string) => {
      process.env.GIT_AUTHOR_DATE = day;
      process.env.GIT_COMMITTER_DATE = day;
    };
    try {
      f.repo.git('checkout', '-q', '-b', 'side');
      dates('2026-02-02T10:00:00Z');
      f.repo.write(file, f.repo.read(file).replace('# The head comment of the file.', '# The head comment, changed on the side.'));
      const side = f.repo.commit('Change a comment on the side', false);
      f.repo.git('checkout', '-q', 'main');
      const entry = buildSignoffEntry(v.profile, ownerNode(v), ALICE, '2026-02-01T09:00:00Z');
      const addEntry = () => f.repo.write(file, `${f.repo.read(file)}${stringify({ [v.names.sign]: [entry] })}`);
      let signed = '';
      if (!entryInMerge) {
        dates('2026-02-01T10:00:00Z');
        addEntry();
        signed = f.repo.commit('Sign off', true);
      }
      dates('2026-02-03T10:00:00Z');
      if (entryInMerge) {
        f.repo.git('merge', '-q', '--no-ff', '--no-commit', 'side');
        addEntry();
        f.repo.git('add', '-A');
        f.repo.git('commit', '-q', '--no-gpg-sign', '-m', 'Merge with a sign-off');
      } else f.repo.git('merge', '-q', '--no-ff', '--no-gpg-sign', '-m', 'Merge the side', 'side');
      return { f, signed, side };
    } finally {
      delete process.env.GIT_AUTHOR_DATE;
      delete process.env.GIT_COMMITTER_DATE;
    }
  };

  it('verify: the commit of an entry follows the parents, so an unsigned merge that only brings a signed sign-off from a branch is no origin', async () => {
    for (const v of variants) {
      const { f, signed } = branches(v, false);
      expect(f.repo.git('log', '-1', '--format=%P').split(' ')).toHaveLength(2);
      expect(f.repo.tryGit('verify-commit', signed).status).toBe(0);
      expect((await check(f.graph, f.profile)).json).toMatchObject({ errors: 0, warnings: 0, findings: [] });
    }
  }, GIT);

  it('verify: an entry that a merge commit adds by itself is checked against the merge commit', async () => {
    for (const v of variants) {
      const { f } = branches(v, true);
      const merge = f.repo.head();
      const r = await check(f.graph, f.profile);
      expect(r.code).toBe(1);
      expect(r.json.findings.map((x) => x.message).join('\n')).toContain(`the commit ${merge.slice(0, 7)} that added it has no signature`);
    }
  }, GIT);
});

describe('req-signoff-commit: the removal of a replaced entry', () => {
  const names = DEFAULT_SIGNOFF_ENTRY_FIELDS;
  const entry = (person: { name: string; email: string }, print: string) => ({ name: person.name, email: person.email, date: '2026-03-01T10:00:00Z', fingerprint: print });
  // The lines of an earlier entry, with the given indent.
  const body = (person: { name: string; email: string }, print: string, indent: string): string[] => [`name: ${person.name}`, `email: ${person.email}`, 'date: "2026-01-01T00:00:00Z"', `fingerprint: ${print}`].map((l) => `${indent}${l}`);
  // An entry whose marker is alone on its line, with a comment that holds a hyphen between the marker and the mapping.
  const apart = (person: { name: string; email: string }, print: string): string[] => ['  -', '    # see the note - it is a hyphen', ...body(person, print, '    ')];
  const plain = (person: { name: string; email: string }, print: string): string[] => ['  - ' + body(person, print, '')[0], ...body(person, print, '    ').slice(1)];

  it('commit: an earlier entry whose mapping starts on the line after its marker, with a comment that holds a hyphen, leaves no empty list item', () => {
    for (const order of [[plain(BOB, 'aaaa'), apart(ALICE, 'bbbb')], [apart(ALICE, 'bbbb'), plain(BOB, 'aaaa')]]) {
      const source = ['id: node-1', 'kind: requirement', 'signoffs:', ...order.flat()].join('\n');
      const out = applyEntryOps(source, [{ path: [], field: 'signoffs', entry: entry(ALICE, 'cccc'), replace: ALICE, names }], 'node-1.yaml');
      const list = (parse(out) as { signoffs: unknown[] }).signoffs;
      expect(list.every((x) => typeof x === 'object' && x !== null)).toBe(true);
      expect(list).toEqual([expect.objectContaining({ email: BOB.email, fingerprint: 'aaaa' }), entry(ALICE, 'cccc')]);
    }
  });

  it('commit: the result holds the same nodes with the expected entries, and the other lines of the file stay', () => {
    const source = ['# The head comment.', 'id: node-1', 'kind: requirement', 'signoffs:', ...plain(ALICE, 'aaaa'), 'rationale: Auditors need the history.'].join('\n');
    const out = applyEntryOps(source, [{ path: [], field: 'signoffs', entry: entry(ALICE, 'cccc'), replace: ALICE, names }], 'node-1.yaml');
    const parsed = parse(out) as Record<string, unknown>;
    expect(parsed.rationale).toBe('Auditors need the history.');
    expect(parsed.signoffs).toEqual([entry(ALICE, 'cccc')]);
    expect(out.startsWith('# The head comment.\n')).toBe(true);
  });
});

describe('req-signoff-review: the default kind', () => {
  it('decide: a node with no kind field takes the default kind of the profile in the fingerprint, the decision, the commit and the check', async () => {
    for (const v of variants) {
      const n = v.names;
      const { [n.kind]: _kind, ...bare } = ownerNode(v);
      const f = fixture(v, { source: { ...v.input.source, defaultKind: n.owner } }, [bare]);
      const model = buildModel((await import('../packages/cli/src/inputs')).loadInputs(f.graph, f.profile).graph, parse(JSON.stringify({ ...v.input, source: { ...v.input.source, defaultKind: n.owner } })));
      expect(model.nodes.find((x) => x.id === 'node-1')!.signoff).toBeDefined();
      // The fingerprint that the page shows is the fingerprint that the server computes.
      const shown = model.nodes.find((x) => x.id === 'node-1')!.signoff!.fingerprint;
      const decision = decide(f.ref, { node: 'node-1', action: 'signoff', fingerprint: shown }, opts);
      expect(decision.fingerprint).toBe(shown);
      const [made] = commitPending([f.ref], opts);
      expect(made.signedOff).toEqual(['node-1']);
      expect((await check(f.graph, f.profile)).json).toMatchObject({ errors: 0, warnings: 0, findings: [] });
    }
  }, GIT);
});

describe('req-signoff-review: the identity of each graph', () => {
  it('decide: gives the identity of the repository of each graph, or its error, and the page uses the identity of the graph of the card', () => {
    const [alpha, beta] = variants;
    const first = fixture(alpha);
    const second = fixture(beta, {}, undefined, setup.repo());
    second.repo.git('config', 'user.name', BOB.name);
    second.repo.git('config', 'user.email', BOB.email);
    const refs: DecisionGraphRef[] = [{ ...first.ref, id: 'g0' }, { ...second.ref, id: 'g1' }];
    const both = listReview(refs, opts);
    expect(both.person).toEqual(ALICE);
    expect(both.graphs[0].person).toBeUndefined();
    expect(both.graphs[1].person).toEqual(BOB);
    expect(graphPerson(both, 'g0').person).toEqual(ALICE);
    expect(graphPerson(both, 'g1').person).toEqual(BOB);
    // The first repository has no identity. The decisions of the second graph stay on.
    first.repo.git('config', '--unset', 'user.email');
    const missing = listReview(refs, opts) as SignoffPayload;
    expect(missing.person).toBeUndefined();
    expect(missing.personError).toContain('user.email is not set');
    expect(missing.graphs[1].person).toEqual(BOB);
    expect(graphPerson(missing, 'g0').personError).toContain('user.email is not set');
    expect(graphPerson(missing, 'g1')).toEqual({ person: BOB, personError: undefined });
    // A graph in the same repository has no identity of its own.
    expect(listReview([refs[0], { ...refs[0], id: 'g2' }], opts).graphs.map((g) => g.person)).toEqual([undefined, undefined]);
  }, GIT);
});
