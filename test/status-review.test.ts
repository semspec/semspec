// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the state changes of the status review on the server side: the pending state change, its refusals, the commit, the patch
// and the working tree. The repositories are real git in temporary folders. The git setup is isolated, see test/helpers/signoff-git.ts.
// The 2 variants have other lifecycle fields and other states, so a hard-coded field or state fails a test.
import { request as httpRequest } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { COMBINED_TEXT, allowedStates, lifecycleOf, pendingText, signoffCommitMessage, signoffFingerprint, type SignoffDecision } from '@semspec/core';
import { TOKEN_HEADER } from '../packages/cli/src/api-guard';
import type { DecisionGraphRef } from '../packages/cli/src/decisions-api';
import { startServer } from '../packages/cli/src/index';
import { commitPending, patchPending } from '../packages/cli/src/signoff-commit';
import { ReviewError, decide, listReview, setState, withdraw } from '../packages/cli/src/signoff-review';
import { applyFieldOps } from '../packages/cli/src/signoff-text';
import { Repo, useSigningSetup, writeProject } from './helpers/signoff-git';
import { ALICE, ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const setup = useSigningSetup();
const GIT = 120_000;
const NOW = '2026-03-01T10:00:00Z';
const opts = { now: () => NOW };

// The lifecycle of each variant. The state "on" is a word that YAML 1.1 reads as a boolean.
const LIFE: Record<string, { field: string; fallback: string; states: Record<string, object>; other: string; quoted: string }> = {
  alpha: { field: 'state', fallback: 'draft', states: { draft: {}, ready: {}, retired: { muted: true } }, other: 'ready', quoted: 'retired' },
  beta: { field: 'phase', fallback: 'planned', states: { planned: {}, building: {}, on: {} }, other: 'building', quoted: 'on' },
};
const variants = signoffVariants((label) => ({ lifecycle: { field: LIFE[label].field, fallback: LIFE[label].fallback, states: LIFE[label].states } }));

interface Fixture {
  v: SignoffVariant;
  repo: Repo;
  graph: string;
  profile: string;
  ref: DecisionGraphRef;
  file: (id: string) => string;
  life: (typeof LIFE)[string];
}

// node-1 has no lifecycle field. node-2 has it, with a comment after the value.
function fixture(v: SignoffVariant): Fixture {
  const life = LIFE[v.label];
  const repo = setup.repo();
  const nodes = [ownerNode(v), ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.', [life.field]: life.fallback })];
  const p = writeProject(v, repo, nodes);
  const second = p.file('node-2');
  repo.write(second, repo.read(second).replace(`${life.field}: ${life.fallback}`, `${life.field}: ${life.fallback} # the state of the node`));
  repo.commit('Add the project', false);
  return { v, repo, ...p, ref: { id: 'main', label: 'Main', graphPath: p.graph, profilePath: p.profile, exclude: [] }, life };
}

// The fingerprint of a node of the fixture, as the page shows it.
const fp = (v: SignoffVariant, id: string): string => signoffFingerprint(v.profile, id === 'node-1' ? ownerNode(v) : ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' }));

const lifeOfFile = (f: Fixture, id: string): unknown => (parse(f.repo.read(f.file(id))) as Record<string, unknown>)[f.life.field];

describe('req-status-review: the profile states', () => {
  it('states: the allowed states are the keys of the lifecycle states and the fallback, and a node has its own value, the state of its kind or the fallback', () => {
    for (const v of variants) {
      const life = LIFE[v.label];
      expect(allowedStates(v.profile)).toEqual([...new Set([...Object.keys(life.states), life.fallback])]);
      expect(lifecycleOf(v.profile, { [life.field]: life.other })).toBe(life.other);
      expect(lifecycleOf(v.profile, {})).toBe(life.fallback);
      expect(lifecycleOf({ ...v.profile, lifecycle: { ...v.profile.lifecycle, byKind: { [v.names.owner]: life.other } } }, { [v.names.kind]: v.names.owner })).toBe(life.other);
    }
    const [v] = variants;
    expect(allowedStates({ ...v.profile, lifecycle: { field: 'x', fallback: 'later' } })).toEqual(['later']);
  });
});

describe('req-status-review: set-state', () => {
  it('set-state: a state change is a pending decision in the pending file, shows in the list with its state, and changes no node file', () => {
    for (const v of variants) {
      const f = fixture(v);
      const before = [f.repo.read(f.file('node-1')), f.repo.read(f.file('node-2')), f.repo.head()];
      const item = setState(f.ref, { node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, opts);
      expect(item).toMatchObject({ node: 'node-1', action: 'state', state: f.life.other, name: 'Alice Example', time: NOW, clean: true, file: f.file('node-1') });
      expect(JSON.parse(f.repo.pendingText()).decisions).toEqual([expect.objectContaining({ node: 'node-1', action: 'state', state: f.life.other, fingerprint: fp(v, 'node-1') })]);
      expect(listReview([f.ref], opts).graphs[0].pending.map((p) => `${p.node}:${p.action}:${p.state}`)).toEqual([`node-1:state:${f.life.other}`]);
      expect([f.repo.read(f.file('node-1')), f.repo.read(f.file('node-2')), f.repo.head()]).toEqual(before);
      expect(f.repo.status()).toBe('');
      // A second change of the same node replaces the first.
      setState(f.ref, { node: 'node-1', state: f.life.quoted, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, opts);
      expect(listReview([f.ref], opts).graphs[0].pending.map((p) => p.state)).toEqual([f.life.quoted]);
    }
  }, GIT);

  it('set-state: refuses a state that the profile does not name, an old fingerprint, a node file with changes, the state that the node has now and an unknown node, with nothing saved', () => {
    for (const v of variants) {
      const f = fixture(v);
      const refuse = (input: { node: string; state: unknown; from: string; fingerprint: string }, status: number, text: string) => {
        let error: unknown;
        try {
          setState(f.ref, input, opts);
        } catch (e) {
          error = e;
        }
        expect(error).toBeInstanceOf(ReviewError);
        expect((error as ReviewError).status).toBe(status);
        expect((error as ReviewError).message).toContain(text);
        expect(f.repo.pendingText()).toBe('');
      };
      refuse({ node: 'node-1', state: 'invented', from: f.life.fallback, fingerprint: fp(v, 'node-1') }, 400, 'is not a lifecycle state of the profile');
      refuse({ node: 'node-1', state: 7, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, 400, 'The state must be a text.');
      refuse({ node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: 'old' }, 409, 'The node changed after the page showed it.');
      refuse({ node: 'node-1', state: f.life.fallback, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, 409, 'already');
      refuse({ node: 'none', state: f.life.other, from: f.life.fallback, fingerprint: 'x' }, 404, 'Unknown node "none"');
      f.repo.write(f.file('node-2'), `${f.repo.read(f.file('node-2'))}# a change\n`);
      refuse({ node: 'node-2', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-2') }, 409, 'has changes that are not committed');
    }
  }, GIT);

  it('set-state: a state change and a sign-off of the same node stay side by side, and a withdraw takes away only the one that it names', () => {
    for (const v of variants) {
      const f = fixture(v);
      decide(f.ref, { node: 'node-1', action: 'signoff', fingerprint: fp(v, 'node-1') }, opts);
      setState(f.ref, { node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, opts);
      const kinds = () => listReview([f.ref], opts).graphs[0].pending.map((p) => p.action).sort();
      expect(kinds()).toEqual(['signoff', 'state']);
      expect(withdraw(f.ref, 'node-1', opts, 'state')).toBe(1);
      expect(kinds()).toEqual(['signoff']);
      setState(f.ref, { node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, opts);
      expect(withdraw(f.ref, 'node-1', opts)).toBe(1);
      expect(kinds()).toEqual(['state']);
      expect(() => withdraw(f.ref, 'node-1', opts)).toThrow('no pending decision');
      expect(withdraw(f.ref, 'node-1', opts, 'state')).toBe(1);
      expect(() => withdraw(f.ref, 'node-1', opts, 'state')).toThrow('no pending state change');
      expect(f.repo.pendingText()).not.toBe('');
      expect(JSON.parse(f.repo.pendingText()).decisions).toEqual([]);
    }
  }, GIT);

  it('set-state: the endpoint takes the state with the token, answers 400 with no fingerprint or an unknown state, 409 for an old fingerprint, and withdraws with the action state', async () => {
    const [v] = variants;
    const f = fixture(v);
    const server = await startServer(f.graph, f.profile, 0, '127.0.0.1', [], undefined, { now: () => NOW });
    try {
      const url = server.url.replace('0.0.0.0', '127.0.0.1');
      const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(await (await fetch(url)).text())![1];
      const post = (path: string, body: unknown) =>
        new Promise<{ status: number; json: any }>((ok, fail) => {
          const u = new URL(url);
          const req = httpRequest({ host: u.hostname, port: u.port, method: 'POST', path, headers: { 'content-type': 'application/json', [TOKEN_HEADER]: token } }, (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (c: string) => (text += c));
            res.on('end', () => ok({ status: res.statusCode!, json: JSON.parse(text) }));
          });
          req.on('error', fail);
          req.end(JSON.stringify(body));
        });
      const good = { graph: 'main', node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-1') };
      const missing = await post('/api/signoff/state', { graph: 'main', node: 'node-1', state: f.life.other, from: f.life.fallback });
      expect(missing.status).toBe(400);
      expect(missing.json.error).toContain('"fingerprint"');
      expect((await post('/api/signoff/state', { ...good, state: 'invented' })).status).toBe(400);
      const stale = await post('/api/signoff/state', { ...good, fingerprint: 'old' });
      expect(stale.status).toBe(409);
      expect(f.repo.pendingText()).toBe('');
      const taken = await post('/api/signoff/state', good);
      expect(taken).toMatchObject({ status: 200, json: { graph: 'main', decision: { node: 'node-1', action: 'state', state: f.life.other } } });
      const list = (await (await fetch(new URL('/api/signoff', url))).json()) as { graphs: { pending: { action: string; state?: string }[] }[] };
      expect(list.graphs[0].pending).toEqual([expect.objectContaining({ action: 'state', state: f.life.other })]);
      expect((await post('/api/signoff/withdraw', { graph: 'main', node: 'node-1' })).status).toBe(404);
      expect((await post('/api/signoff/withdraw', { graph: 'main', node: 'node-1', action: 'state' })).json).toEqual({ graph: 'main', node: 'node-1', withdrawn: 1 });
      expect((await post('/api/signoff/withdraw', { graph: 'main', node: 'node-1', action: 'other' })).status).toBe(400);
    } finally {
      await server.close();
    }
  }, GIT);
});

describe('req-status-review: commit-state', () => {
  it('commit-state: the signed commit sets the lifecycle field, keeps the comments and the order of the keys, names each change in the message, and refreshes the working tree', () => {
    for (const v of variants) {
      const f = fixture(v);
      const first = f.repo.read(f.file('node-1'));
      const second = f.repo.read(f.file('node-2'));
      setState(f.ref, { node: 'node-1', state: f.life.quoted, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, opts);
      setState(f.ref, { node: 'node-2', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-2') }, opts);
      // A sign-off of the same node goes into the same commit.
      decide(f.ref, { node: 'node-2', action: 'signoff', fingerprint: fp(v, 'node-2') }, opts);
      const head = f.repo.head();
      const [result] = commitPending([f.ref], opts);
      expect(result).toEqual({ commit: f.repo.head(), signedOff: ['node-2'], returned: [], stateChanged: [{ node: 'node-1', from: f.life.fallback, to: f.life.quoted }, { node: 'node-2', from: f.life.fallback, to: f.life.other }], warnings: [] });
      expect(f.repo.git('rev-parse', 'HEAD~1')).toBe(head);
      expect(f.repo.tryGit('verify-commit', 'HEAD').status).toBe(0);
      // The message names the node, the old state and the new state.
      const message = f.repo.git('log', '-1', '--format=%B');
      expect(message).toContain('State changed:');
      expect(message).toContain(`- node-1: ${f.life.fallback} to ${f.life.quoted}`);
      expect(message).toContain(`- node-2: ${f.life.fallback} to ${f.life.other}`);
      expect(message).toContain('Signed-off-by: Alice Example <alice@example.org>');
      // The field is new in node-1. The file keeps its lines and the new field comes after them.
      const committedFirst = f.repo.show('HEAD', f.file('node-1'));
      expect(committedFirst.startsWith(first.trimEnd())).toBe(true);
      expect(lifeOfFile(f, 'node-1')).toBe(f.life.quoted);
      expect(committedFirst).toContain(`${f.life.field}: ${f.life.quoted === 'on' ? '"on"' : f.life.quoted}`);
      expect(committedFirst).toContain('# The head comment of the file.');
      expect(committedFirst).toContain('# This comment sits between 2 keys.');
      // The field exists in node-2. Its value changes and the comment after it stays.
      const committedSecond = f.repo.show('HEAD', f.file('node-2'));
      expect(committedSecond).toContain(`${f.life.field}: ${f.life.other} # the state of the node`);
      // Nothing else of node-2 changes except the sign-off entry that was added.
      expect(committedSecond.split('\n').filter((l) => l.includes('# ')).sort()).toEqual(second.split('\n').filter((l) => l.includes('# ')).map((l) => l.replace(`${f.life.field}: ${f.life.fallback}`, `${f.life.field}: ${f.life.other}`)).sort());
      // The order of the keys does not change.
      expect(Object.keys(parse(committedSecond)).slice(0, Object.keys(parse(second)).length)).toEqual(Object.keys(parse(second)));
      // The working tree and the index hold the new files, so git shows no change.
      expect(f.repo.read(f.file('node-1'))).toBe(committedFirst);
      expect(f.repo.read(f.file('node-2'))).toBe(committedSecond);
      expect(f.repo.status()).toBe('');
      expect(f.repo.pendingText()).toContain('"decisions": []');
    }
  }, GIT);

  it('commit-state: the commit message of a state change alone has its own subject and the lines of the old and the new state', () => {
    expect(signoffCommitMessage({ name: 'Ada Example', email: 'ada@example.org' }, [], [], [{ node: 'n-1', from: 'a', to: 'b' }])).toBe('Set the state of 1 node\n\nState changed:\n- n-1: a to b\n\nSigned-off-by: Ada Example <ada@example.org>');
    expect(signoffCommitMessage({ name: 'Ada Example', email: 'ada@example.org' }, ['x'], ['y'], [])).toBe('Sign off 1 node and return 1 node for revision\n\nSigned off:\n- x\n\nReturned for revision:\n- y\n\nSigned-off-by: Ada Example <ada@example.org>');
  });

  it('commit-state: the patch applies with git apply --cached on a clean file and gives the same file as the commit', () => {
    for (const v of variants) {
      const f = fixture(v);
      setState(f.ref, { node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, opts);
      setState(f.ref, { node: 'node-2', state: f.life.quoted, from: f.life.fallback, fingerprint: fp(v, 'node-2') }, opts);
      const patch = patchPending([f.ref], opts);
      expect(patch).toContain(`+${f.life.field}: ${f.life.other}`);
      expect(patch).toContain(`diff --git a/${f.file('node-2')} b/${f.file('node-2')}`);
      // The patch changes no file and no pending decision.
      expect(f.repo.status()).toBe('');
      f.repo.write('state.patch', patch);
      expect(f.repo.tryGit('apply', '--cached', '--check', 'state.patch').status).toBe(0);
      expect(f.repo.tryGit('apply', '--cached', 'state.patch').status).toBe(0);
      const staged = f.repo.git('show', `:${f.file('node-1')}`);
      expect(parse(staged)[f.life.field]).toBe(f.life.other);
      f.repo.git('reset', '-q', '--hard');
      commitPending([f.ref], opts);
      expect(f.repo.show('HEAD', f.file('node-1')).trim()).toBe(staged);
    }
  }, GIT);

  it('commit-state: refuses the commit when the node changed in HEAD after the decision, and when its file has changes, and keeps the pending decision', () => {
    for (const v of variants) {
      const f = fixture(v);
      setState(f.ref, { node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-1') }, opts);
      f.repo.write(f.file('node-1'), `${f.repo.read(f.file('node-1'))}# a change\n`);
      expect(() => commitPending([f.ref], opts)).toThrow('has changes that are not committed');
      f.repo.git('checkout', '--', f.file('node-1'));
      f.repo.write(f.file('node-1'), f.repo.read(f.file('node-1')).replace('keeps a record of each change.', 'keeps a record of each change and each read.'));
      f.repo.commit('Change the node', false);
      expect(() => commitPending([f.ref], opts)).toThrow('changed after the decision');
      expect(listReview([f.ref], opts).graphs[0].pending).toHaveLength(1);
    }
  }, GIT);
});

describe('req-status-review: the text of a field', () => {
  it('text: sets a plain, a quoted and a missing field, keeps the comments, quotes a word that YAML 1.1 reads as a boolean, and falls back for a flow mapping', () => {
    const text = '# head\nid: a\nphase: planned # note\nitems:\n  - x\n# tail\n';
    expect(applyFieldOps(text, [{ path: [], field: 'phase', value: 'building' }], 'f.yaml')).toBe('# head\nid: a\nphase: building # note\nitems:\n  - x\n# tail\n');
    expect(applyFieldOps(text, [{ path: [], field: 'phase', value: 'on' }], 'f.yaml')).toBe('# head\nid: a\nphase: "on" # note\nitems:\n  - x\n# tail\n');
    expect(applyFieldOps('id: a\nphase: "x"\n', [{ path: [], field: 'phase', value: 'y' }], 'f.yaml')).toBe('id: a\nphase: "y"\n');
    expect(applyFieldOps('id: a\nitems:\n  - x\n', [{ path: [], field: 'phase', value: 'later' }], 'f.yaml')).toBe('id: a\nitems:\n  - x\nphase: later\n');
    expect(applyFieldOps('id: a\nitems:\n  - x', [{ path: [], field: 'phase', value: 'later' }], 'f.yaml')).toBe('id: a\nitems:\n  - x\nphase: later');
    expect(applyFieldOps('nodes:\n  - id: a\n    phase: p\n  - id: b\n', [{ path: ['nodes', 1], field: 'phase', value: 'q' }, { path: ['nodes', 0], field: 'phase', value: 'r' }], 'f.yaml')).toBe('nodes:\n  - id: a\n    phase: r\n  - id: b\n    phase: q\n');
    expect(parse(applyFieldOps('{id: a, phase: p}\n', [{ path: [], field: 'phase', value: 'q' }], 'f.yaml'))).toEqual({ id: 'a', phase: 'q' });
    expect(() => applyFieldOps('id: [', [{ path: [], field: 'phase', value: 'q' }], 'f.yaml')).toThrow('not valid YAML');
  });
});

describe('req-status-review: state-quote', () => {
  it('state-quote: a word that YAML 1.1 reads as a boolean gets quotes also when a flow mapping or another change of the same file sends the file through the writer', () => {
    for (const word of ['on', 'off', 'yes', 'no', 'y', 'n', 'true', 'null']) {
      const flow = applyFieldOps('{id: item, phase: draft}\n', [{ path: [], field: 'phase', value: word }], 'f.yaml');
      expect(flow).toContain(`"${word}"`);
      expect(parse(flow, { version: '1.1' })).toEqual({ id: 'item', phase: word });
      const mixed = applyFieldOps('nodes:\n  - {id: a, phase: draft}\n  - id: b\n    phase: draft\n', [{ path: ['nodes', 1], field: 'phase', value: word }, { path: ['nodes', 0], field: 'phase', value: word }], 'f.yaml');
      expect(parse(mixed, { version: '1.1' })).toEqual({ nodes: [{ id: 'a', phase: word }, { id: 'b', phase: word }] });
    }
    expect(applyFieldOps('{id: item, phase: draft}\n', [{ path: [], field: 'phase', value: 'later' }], 'f.yaml')).not.toContain('"later"');
  });
});

// The status of the ReviewError that a call throws, and its message.
function refusal(call: () => unknown): { status: number; message: string } {
  try {
    call();
  } catch (e) {
    expect(e).toBeInstanceOf(ReviewError);
    return { status: (e as ReviewError).status, message: (e as ReviewError).message };
  }
  throw new Error('The call did not throw.');
}

// Writes the pending file by hand, as a file of an older page or a second tool could leave it.
function writePending(f: Fixture, list: SignoffDecision[]): void {
  const path = join(f.repo.dir, f.repo.git('rev-parse', '--git-path', 'semspec/signoff-pending.json'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, pendingText(list));
}

describe('req-status-review: state-seen', () => {
  it('state-seen: a state change carries the state that the item showed, and decide and commit refuse it when the node has another state now', () => {
    for (const v of variants) {
      const f = fixture(v);
      const field = f.life.field;
      const refused = refusal(() => setState(f.ref, { node: 'node-2', state: f.life.other, from: f.life.quoted, fingerprint: fp(v, 'node-2') }, opts));
      expect(refused.status).toBe(409);
      expect(refused.message).toContain('The node changed after the page showed it.');
      expect(refused.message).toContain(`has the state "${f.life.fallback}" now`);
      expect(f.repo.pendingText()).toBe('');
      const item = setState(f.ref, { node: 'node-2', state: f.life.other, from: f.life.fallback, fingerprint: fp(v, 'node-2') }, opts);
      expect(item.from).toBe(f.life.fallback);
      expect(JSON.parse(f.repo.pendingText()).decisions[0].from).toBe(f.life.fallback);
      // Someone commits another state of the node after the decision. The sign-off fingerprint does not change, and the commit must still refuse.
      f.repo.write(f.file('node-2'), f.repo.read(f.file('node-2')).replace(`${field}: ${f.life.fallback}`, `${field}: ${f.life.quoted}`));
      f.repo.commit('Change the state', false);
      const head = f.repo.head();
      expect(refusal(() => commitPending([f.ref], opts))).toMatchObject({ status: 409, message: expect.stringContaining('the person saw') });
      expect(f.repo.head()).toBe(head);
      expect(listReview([f.ref], opts).graphs[0].pending).toHaveLength(1);
    }
  }, GIT);

  it('state-seen: the endpoint needs the field from as a text and answers 400 with none', async () => {
    const [v] = variants;
    const f = fixture(v);
    const server = await startServer(f.graph, f.profile, 0, '127.0.0.1', [], undefined, { now: () => NOW });
    try {
      const url = server.url.replace('0.0.0.0', '127.0.0.1');
      const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(await (await fetch(url)).text())![1];
      const res = await fetch(new URL('/api/signoff/state', url), { method: 'POST', headers: { 'content-type': 'application/json', [TOKEN_HEADER]: token }, body: JSON.stringify({ graph: 'main', node: 'node-1', state: f.life.other, fingerprint: fp(v, 'node-1') }) });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toContain('"from"');
      expect(f.repo.pendingText()).toBe('');
    } finally {
      await server.close();
    }
  }, GIT);
});

// The variants with a default kind and a state of the kind. A node with no kind field has the kind and the state of the profile.
const defaultVariants = signoffVariants((label) => {
  const life = LIFE[label];
  const alpha = label === 'alpha';
  return {
    source: alpha ? { nodes: 'nodes', id: 'id', kind: 'kind', defaultKind: 'requirement' } : { nodes: 'items', id: 'ref', kind: 'sort', defaultKind: 'story' },
    lifecycle: { field: life.field, fallback: life.fallback, states: life.states, byKind: { [alpha ? 'requirement' : 'story']: life.other } },
  };
});

describe('req-status-review: state-eligible', () => {
  it('state-eligible: the effective state of a node with no kind field comes from the default kind, and a node of a part or check kind takes no state change at decide and at commit', () => {
    for (const v of defaultVariants) {
      const life = LIFE[v.label];
      const n = v.names;
      const partKind = v.label === 'alpha' ? 'condition' : 'scenario';
      const repo = setup.repo();
      const nodes = [ownerNode(v, 'node-1', { [n.kind]: undefined }), { [n.id]: 'node-3', [n.kind]: partKind, [n.statement]: 'A part at the top of the graph.' }];
      const p = writeProject(v, repo, nodes);
      repo.commit('Add the project', false);
      const ref: DecisionGraphRef = { id: 'main', label: 'Main', graphPath: p.graph, profilePath: p.profile, exclude: [] };
      const f = { v, repo, ref, life, file: p.file } as unknown as Fixture;
      const print = signoffFingerprint(v.profile, nodes[0]);
      expect(lifecycleOf(v.profile, { [n.id]: 'x' })).toBe(life.other);
      expect(refusal(() => setState(ref, { node: 'node-1', state: life.fallback, from: life.fallback, fingerprint: print }, opts))).toMatchObject({ status: 409, message: expect.stringContaining(`has the state "${life.other}" now`) });
      const item = setState(ref, { node: 'node-1', state: life.fallback, from: life.other, fingerprint: print }, opts);
      expect(item).toMatchObject({ state: life.fallback, from: life.other });
      const [result] = commitPending([ref], opts);
      expect(result.stateChanged).toEqual([{ node: 'node-1', from: life.other, to: life.fallback }]);
      // A node of a part kind has no lifecycle.
      const part = signoffFingerprint(v.profile, nodes[1]);
      expect(refusal(() => setState(ref, { node: 'node-3', state: life.other, from: life.fallback, fingerprint: part }, opts))).toMatchObject({ status: 400, message: expect.stringContaining('no lifecycle state to set') });
      writePending(f, [{ graph: 'graph', node: 'node-3', action: 'state', state: life.other, from: life.fallback, ...ALICE, time: NOW, fingerprint: part }]);
      const head = repo.head();
      expect(refusal(() => commitPending([ref], opts))).toMatchObject({ status: 409, message: expect.stringContaining('no lifecycle state to set') });
      expect(repo.head()).toBe(head);
    }
  }, GIT);
});

// The variants whose sign-off fingerprint holds the lifecycle field.
const combinedVariants = signoffVariants((label) => {
  const life = LIFE[label];
  return {
    lifecycle: { field: life.field, fallback: life.fallback, states: life.states },
    signoff:
      label === 'alpha'
        ? { kinds: ['requirement'], field: 'signoffs', fingerprint: { fields: ['statement', life.field] } }
        : { kinds: ['story'], field: 'approvals', entry: { name: 'who', email: 'mail', date: 'on', fingerprint: 'print' }, fingerprint: { fields: ['summary', life.field] } },
  };
});

describe('req-status-review: state-combined', () => {
  it('state-combined: when the lifecycle field is a fingerprint field, a state change and a sign-off or a return of the same node are refused together at decide and at commit', () => {
    for (const v of combinedVariants) {
      const f = fixture(v);
      const print = signoffFingerprint(v.profile, ownerNode(v));
      decide(f.ref, { node: 'node-1', action: 'signoff', fingerprint: print }, opts);
      const refused = refusal(() => setState(f.ref, { node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: print }, opts));
      expect(refused).toEqual({ status: 409, message: COMBINED_TEXT });
      expect(listReview([f.ref], opts).graphs[0].pending.map((p) => p.action)).toEqual(['signoff']);
      withdraw(f.ref, 'node-1', opts);
      setState(f.ref, { node: 'node-1', state: f.life.other, from: f.life.fallback, fingerprint: print }, opts);
      expect(refusal(() => decide(f.ref, { node: 'node-1', action: 'signoff', fingerprint: print }, opts))).toEqual({ status: 409, message: COMBINED_TEXT });
      expect(refusal(() => decide(f.ref, { node: 'node-1', action: 'return', comment: 'Vague.', fingerprint: print }, opts))).toEqual({ status: 409, message: COMBINED_TEXT });
      // A pending file with both, as a second tool could write it, is refused at the commit.
      const state = { graph: 'graph', node: 'node-1', action: 'state' as const, state: f.life.other, from: f.life.fallback, ...ALICE, time: NOW, fingerprint: print };
      writePending(f, [state, { ...state, action: 'signoff', state: undefined, from: undefined }]);
      const head = f.repo.head();
      expect(refusal(() => commitPending([f.ref], opts))).toEqual({ status: 409, message: COMBINED_TEXT });
      expect(f.repo.head()).toBe(head);
    }
  }, GIT);
});
