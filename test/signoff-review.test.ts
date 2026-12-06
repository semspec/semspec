// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the review of requirements: the pending decisions, the isolated signed commit, the patch, the command and the return entries.
// The pure logic has no file I/O. The git tests use temporary repositories, throwaway SSH keys and an isolated git setup, see
// test/helpers/signoff-git.ts. They never read the signing setup of the developer, never call the SSH agent and never start a prompt.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import {
  addDecision,
  buildModel,
  buildReturnEntry,
  buildSignoffEntry,
  checkDecision,
  nodeSignoff,
  parsePendingText,
  pendingText,
  profileSignoffProblems,
  samePerson,
  signoffCommitMessage,
  signoffTimestamp,
  withdrawDecisions,
  type SignoffDecision,
} from '@semspec/core';
import { run } from '../packages/cli/src/index';
import { commitPending, patchPending } from '../packages/cli/src/signoff-commit';
import { ReviewError, decide, listReview, withdraw } from '../packages/cli/src/signoff-review';
import type { DecisionGraphRef } from '../packages/cli/src/decisions-api';
import { Repo, useSigningSetup, writeProject } from './helpers/signoff-git';
import { ALICE, BOB, ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const setup = useSigningSetup();

const NOW = '2026-03-01T10:00:00.123Z';
const STAMP = '2026-03-01T10:00:00Z';
const opts = { now: () => NOW };

// The 2 profiles, with the sign-off kinds and the field names of each.
const variants = signoffVariants();
// A real git test starts many processes. The limit is high, because the machine of a developer can be busy.
const GIT = 120_000;

interface Fixture {
  v: SignoffVariant;
  repo: Repo;
  graph: string;
  profile: string;
  ref: DecisionGraphRef;
  file: (id: string) => string;
}

// A repository with the nodes `node-1` and `node-2`, committed with no entry.
function fixture(v: SignoffVariant, extra: Record<string, unknown> = {}, nodes = [ownerNode(v), ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' })]): Fixture {
  const repo = setup.repo();
  const p = writeProject(v, repo, nodes, extra);
  repo.commit('Add the project', false);
  return { v, repo, ...p, ref: { id: 'main', label: 'Main', graphPath: p.graph, profilePath: p.profile, exclude: [] } };
}

const nodeOf = (f: Fixture, id: string, at = 'HEAD') => parse(f.repo.show(at, f.file(id))) as Record<string, any>;

async function cli(args: string[]): Promise<{ code: number; out: string; err: string }> {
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

const pendingOf = (f: Fixture): SignoffDecision[] => (f.repo.pendingText() ? parsePendingText(f.repo.pendingText()) : []);

describe('the pure logic of the decisions and the return entries', () => {
  const decision = (over: Partial<SignoffDecision> = {}): SignoffDecision => ({ graph: 'graph', node: 'node-1', action: 'signoff', ...ALICE, time: STAMP, fingerprint: 'abc', ...over });

  it('pending: a second decision of the same person for the same node replaces the first, and a decision of another person or node stays', () => {
    const first = addDecision([], decision());
    const second = addDecision(first, decision({ action: 'return', comment: 'Too vague.', email: 'ALICE@example.org' }));
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ action: 'return', comment: 'Too vague.' });
    const more = addDecision(addDecision(second, decision({ ...BOB })), decision({ node: 'node-2' }));
    expect(more.map((d) => `${d.node}:${d.email}`).sort()).toEqual(['node-1:ALICE@example.org', 'node-1:bob@example.org', 'node-2:alice@example.org']);
    expect(samePerson({ name: 'A', email: '' }, { name: 'a ', email: '' })).toBe(true);
    expect(samePerson({ name: 'A', email: 'x@y' }, { name: 'A', email: 'z@y' })).toBe(false);
  });

  it('undo: a withdraw removes the decisions of 1 node of 1 graph and counts them', () => {
    const list = [decision(), decision({ ...BOB }), decision({ node: 'node-2' }), decision({ graph: 'other' })];
    const r = withdrawDecisions(list, 'graph', 'node-1');
    expect(r.removed).toBe(2);
    expect(r.list.map((d) => `${d.graph}:${d.node}`)).toEqual(['graph:node-2', 'other:node-1']);
    expect(withdrawDecisions(list, 'graph', 'none').removed).toBe(0);
  });

  it('decide: a return needs a comment that is not empty, a sign-off keeps none, and another action is refused', () => {
    expect(() => checkDecision('return', undefined)).toThrow('needs a comment');
    expect(() => checkDecision('return', '  \n ')).toThrow('needs a comment');
    expect(() => checkDecision('return', 5)).toThrow('must be a text');
    expect(checkDecision('return', '  Fix it.  ')).toEqual({ action: 'return', comment: 'Fix it.' });
    expect(checkDecision('signoff', 'ignored')).toEqual({ action: 'signoff' });
    expect(() => checkDecision('approve', undefined)).toThrow('"signoff" or "return"');
  });

  it('pending: the pending file text round-trips and a text that is not valid gives a message', () => {
    const list = [decision(), decision({ action: 'return', comment: 'No.', node: 'node-2' })];
    expect(parsePendingText(pendingText(list))).toEqual(list);
    expect(parsePendingText('')).toEqual([]);
    expect(() => parsePendingText('{')).toThrow('not valid JSON');
    expect(() => parsePendingText('{"version":2,"decisions":[]}')).toThrow('"version": 1');
    expect(() => parsePendingText(JSON.stringify({ version: 1, decisions: [{ ...decision(), email: '' }] }))).toThrow('no text in "email"');
    expect(() => parsePendingText(JSON.stringify({ version: 1, decisions: [{ ...decision(), action: 'return' }] }))).toThrow('needs a comment');
  });

  it('commit: the message names the signed-off and the returned nodes and ends with the Signed-off-by line', () => {
    expect(signoffCommitMessage(ALICE, ['a', 'b'], ['c'])).toBe('Sign off 2 nodes and return 1 node for revision\n\nSigned off:\n- a\n- b\n\nReturned for revision:\n- c\n\nSigned-off-by: Alice Example <alice@example.org>');
    expect(signoffCommitMessage(ALICE, ['a'], [])).toBe('Sign off 1 node\n\nSigned off:\n- a\n\nSigned-off-by: Alice Example <alice@example.org>');
    expect(signoffCommitMessage(BOB, [], ['c'])).toMatch(/^Return 1 node for revision\n/);
    expect(signoffTimestamp(new Date('2026-03-01T10:00:00.999Z'))).toBe(STAMP);
    expect(() => signoffTimestamp('no time')).toThrow('not valid');
  });

  it('revision: a return entry is open while the node is as the person saw it, and answered after a change of the node', () => {
    for (const v of variants) {
      const n = v.names;
      const base = ownerNode(v);
      const entry = buildReturnEntry(v.profile, base, ALICE, STAMP, '  The first condition is vague.  ');
      expect(entry).toEqual({ [n.name]: ALICE.name, [n.email]: ALICE.email, [n.date]: STAMP, [n.print]: expect.any(String), comment: 'The first condition is vague.' });
      const open = nodeSignoff(v.profile, { ...base, returns: [entry] })!;
      expect(open.returns).toEqual([{ name: ALICE.name, email: ALICE.email, date: STAMP, fingerprint: entry[n.print], comment: 'The first condition is vague.', state: 'open' }]);
      expect(open.signed).toBe(false);
      // A change of white space only keeps the return open. A change of the statement answers it.
      expect(nodeSignoff(v.profile, { ...base, [n.statement]: ` ${String(base[n.statement]).replace(/ /g, '  ')} `, returns: [entry] })!.returns[0].state).toBe('open');
      const answered = nodeSignoff(v.profile, { ...base, [n.statement]: 'Another statement.', returns: [entry] })!;
      expect(answered.returns[0].state).toBe('answered');
      // A return is no sign-off, and the model gives each node its entries.
      expect(answered.entries).toEqual([]);
      const model = buildModel({ [n.nodes]: [{ ...base, returns: [entry], [n.sign]: [buildSignoffEntry(v.profile, base, BOB, STAMP)] }] }, v.profile);
      expect(model.nodes[0].signoff).toMatchObject({ signed: true, returns: [{ state: 'open' }] });
      expect(() => buildReturnEntry(v.profile, base, ALICE, STAMP, ' ')).toThrow('needs a comment');
    }
  });

  it('revision: the profile names the list field and the comment field of the returns, and a field that another part uses is a problem', () => {
    for (const v of variants) {
      const n = v.names;
      const named = { ...v.profile, signoff: { ...v.profile.signoff!, returnField: 'sendbacks', entry: { ...v.profile.signoff!.entry, comment: 'why' } } };
      expect(profileSignoffProblems(named)).toEqual([]);
      const entry = buildReturnEntry(named, ownerNode(v), ALICE, STAMP, 'Why not.');
      expect(entry.why).toBe('Why not.');
      expect(nodeSignoff(named, { ...ownerNode(v), sendbacks: [entry] })!.returns).toHaveLength(1);
      expect(nodeSignoff(named, { ...ownerNode(v), returns: [entry] })!.returns).toHaveLength(0);
      expect(profileSignoffProblems({ ...v.profile, signoff: { ...v.profile.signoff!, returnField: n.sign } })).toEqual([expect.stringContaining('is also the sign-off field')]);
      expect(profileSignoffProblems({ ...v.profile, signoff: { ...v.profile.signoff!, returnField: n.statement } }).join('\n')).toContain('returnField');
      expect(profileSignoffProblems({ ...v.profile, signoff: { ...v.profile.signoff!, entry: { ...v.profile.signoff!.entry, comment: n.email } } }).join('\n')).toContain('Use a different field for each');
    }
  });
});

describe('the pending decisions of a review with real git', () => {
  it('pending: a decision stays in a private file of the git folder, changes no node file, and a second decision replaces the first', () => {
    for (const v of variants) {
      const f = fixture(v);
      const first = decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      expect(first).toMatchObject({ node: 'node-1', action: 'signoff', name: ALICE.name, email: ALICE.email, time: STAMP, file: 'graph/node-1.yaml', clean: true });
      expect(f.repo.status()).toBe('');
      expect(f.repo.pendingText()).not.toBe('');
      expect(f.repo.git('rev-parse', '--git-path', 'semspec/signoff-pending.json')).toMatch(/^\.git\/semspec\//);
      decide(f.ref, { node: 'node-1', action: 'return', comment: 'The record is not clear.' }, opts);
      decide(f.ref, { node: 'node-2', action: 'signoff' }, opts);
      expect(pendingOf(f).map((d) => `${d.node}:${d.action}`)).toEqual(['node-1:return', 'node-2:signoff']);
      expect(f.repo.status()).toBe('');
      expect(f.repo.head()).toBe(f.repo.git('rev-parse', 'main'));
      // The fingerprint is the one of the node as the person saw it.
      const model = buildModel({ [v.names.nodes]: [ownerNode(v)] }, v.profile);
      expect(pendingOf(f)[0].fingerprint).toBe(model.nodes[0].signoff!.fingerprint);
    }
  }, GIT);

  it('pending: a pending file that holds a stale lock file of a dead process is used, so every write runs under the lock file', () => {
    const [v] = variants;
    const f = fixture(v);
    decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
    const lock = join(f.repo.dir, `${f.repo.git('rev-parse', '--git-path', 'semspec/signoff-pending.json')}.lock`);
    // A lock file of a process that no longer exists is taken over by the next writer, and removed at its end.
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, time: '2020-01-01T00:00:00.000Z' }));
    decide(f.ref, { node: 'node-2', action: 'signoff' }, opts);
    expect(existsSync(lock)).toBe(false);
    expect(pendingOf(f)).toHaveLength(2);
    expect(f.repo.privateFiles()).toEqual(['signoff-pending.json']);
  }, GIT);

  it('undo: a person withdraws a pending decision, and a withdraw with no decision is refused', () => {
    for (const v of variants) {
      const f = fixture(v);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      decide(f.ref, { node: 'node-2', action: 'return', comment: 'Unclear.' }, opts);
      expect(withdraw(f.ref, 'node-1', opts)).toBe(1);
      expect(pendingOf(f).map((d) => d.node)).toEqual(['node-2']);
      expect(() => withdraw(f.ref, 'node-1', opts)).toThrow(expect.objectContaining({ status: 404 }));
      expect(withdraw(f.ref, 'node-2', opts)).toBe(1);
      expect(pendingOf(f)).toEqual([]);
      expect(() => commitPending([f.ref], opts)).toThrow('no pending decision');
    }
  }, GIT);

  it('decide: a decision needs a known node of a kind that takes a sign-off, a comment for a return, and the git identity of the repository', () => {
    for (const v of variants) {
      const other = v.profile.kinds.find((k) => k.id === 'note' || k.id === 'epic')!.id;
      const f = fixture(v, {}, [ownerNode(v), { [v.names.id]: 'plain', [v.names.kind]: other }]);
      expect(() => decide(f.ref, { node: 'missing', action: 'signoff' }, opts)).toThrow(expect.objectContaining({ status: 404 }));
      expect(() => decide(f.ref, { node: 'plain', action: 'signoff' }, opts)).toThrow(`The kind "${other}" of the node "plain" takes no sign-off.`);
      expect(() => decide(f.ref, { node: 'node-1', action: 'return', comment: ' ' }, opts)).toThrow(expect.objectContaining({ status: 400 }));
      expect(() => decide(f.ref, { node: 'node-1', action: 'approve' }, opts)).toThrow(expect.objectContaining({ status: 400 }));
      f.repo.git('config', '--unset', 'user.email');
      expect(() => decide(f.ref, { node: 'node-1', action: 'signoff' }, opts)).toThrow('user.email is not set. Run "git config user.name <your name>" and "git config user.email <your email>"');
      f.repo.git('config', '--unset', 'user.name');
      expect(() => decide(f.ref, { node: 'node-1', action: 'signoff' }, opts)).toThrow('user.name and user.email are not set');
      expect(pendingOf(f)).toEqual([]);
      expect(listReview([f.ref], opts).personError).toContain('user.name and user.email are not set');
    }
  }, GIT);
});

describe('the clean node file', () => {
  it('clean-node: a node whose file has a staged change, an unstaged change or no place in HEAD takes no decision, and the error names the file', () => {
    for (const v of variants) {
      const f = fixture(v);
      const file = f.file('node-1');
      f.repo.write(file, `${f.repo.read(file)}# an unstaged change\n`);
      expect(() => decide(f.ref, { node: 'node-1', action: 'signoff' }, opts)).toThrow(`The file "${file}" of the node "node-1" has changes that are not committed`);
      expect(() => decide(f.ref, { node: 'node-1', action: 'signoff' }, opts)).toThrow(expect.objectContaining({ status: 409 }));
      f.repo.git('add', file);
      expect(() => decide(f.ref, { node: 'node-1', action: 'signoff' }, opts)).toThrow(`"${file}"`);
      f.repo.write(f.file('node-3'), f.repo.read(f.file('node-2')).replace('node-2', 'node-3'));
      expect(() => decide(f.ref, { node: 'node-3', action: 'signoff' }, opts)).toThrow(`The file "${f.file('node-3')}" of the node "node-3" is not in HEAD`);
      f.repo.git('add', f.file('node-3'));
      // The clean node still takes a decision.
      expect(decide(f.ref, { node: 'node-2', action: 'signoff' }, opts).clean).toBe(true);
      const state = listReview([f.ref], opts).graphs[0];
      expect(state.changed.sort()).toEqual(['node-1', 'node-3']);
      expect(pendingOf(f)).toHaveLength(1);
    }
  }, GIT);

  it('clean-node: a node file that changes between the decision and the commit stops the commit, keeps the pending decision and changes no commit', () => {
    for (const v of variants) {
      const f = fixture(v);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      decide(f.ref, { node: 'node-2', action: 'signoff' }, opts);
      const file = f.file('node-2');
      f.repo.write(file, f.repo.read(file).replace('another record', 'a changed record'));
      const before = f.repo.head();
      expect(() => commitPending([f.ref], opts)).toThrow(`The file "${file}" of the node "node-2" has changes that are not committed`);
      expect(f.repo.head()).toBe(before);
      expect(pendingOf(f)).toHaveLength(2);
      expect(f.repo.status()).toBe(` M ${file}`);
      // The listing shows the node as not committable.
      const item = listReview([f.ref], opts).graphs[0].pending.find((p) => p.node === 'node-2')!;
      expect(item).toMatchObject({ clean: false, file, problem: expect.stringContaining('not committed') });
    }
  }, GIT);

  it('clean-node: a node that changes after the decision stops the commit, because its fingerprint differs from the one that the person saw', () => {
    for (const v of variants) {
      const f = fixture(v);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      // A new commit changes the node. The file is clean again, and the decision is old.
      const file = f.file('node-1');
      f.repo.write(file, f.repo.read(file).replace('keeps a record', 'keeps a new record').replace('The system', 'The system now'));
      f.repo.commit('Change the node', false);
      const before = f.repo.head();
      expect(() => commitPending([f.ref], opts)).toThrow('The node "node-1" changed after the decision of Alice Example. Withdraw the decision and decide again.');
      expect(f.repo.head()).toBe(before);
      expect(pendingOf(f)).toHaveLength(1);
    }
  }, GIT);
});

describe('the isolated commit', () => {
  it('commit: signs off 1 node and returns 1 node of 2 files in 1 signed commit that keeps the comments and the key order, and the check verifies it', async () => {
    for (const v of variants) {
      const n = v.names;
      const f = fixture(v);
      const before = f.repo.head();
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      decide(f.ref, { node: 'node-2', action: 'return', comment: 'The second node is too vague.' }, opts);
      const [made] = commitPending([f.ref], opts);
      expect(made).toMatchObject({ commit: f.repo.head(), signedOff: ['node-1'], returned: ['node-2'], warnings: [] });
      expect(f.repo.git('rev-parse', 'HEAD~1')).toBe(before);
      expect(f.repo.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([f.file('node-1'), f.file('node-2')]);
      // The commit only adds lines, so each old line stays, in the same order, with the comments.
      for (const id of ['node-1', 'node-2']) {
        expect(f.repo.git('diff', '--numstat', 'HEAD~1', 'HEAD', '--', f.file(id))).toMatch(/^\d+\t0\t/);
        const now = f.repo.show('HEAD', f.file(id));
        expect(now).toContain('# The head comment of the file.');
        expect(now).toContain('# This comment sits between 2 keys.');
        expect(now.split('\n').filter((l) => /^\S/.test(l)).map((l) => l.split(':')[0]).slice(0, 5)).toEqual(f.repo.show('HEAD~1', f.file(id)).split('\n').filter((l) => /^\S/.test(l)).map((l) => l.split(':')[0]).slice(0, 5));
      }
      const signed = nodeOf(f, 'node-1');
      expect(signed[n.sign]).toEqual([buildSignoffEntry(v.profile, ownerNode(v), ALICE, STAMP)]);
      const returned = nodeOf(f, 'node-2');
      expect(returned.returns).toEqual([{ [n.name]: ALICE.name, [n.email]: ALICE.email, [n.date]: STAMP, [n.print]: expect.any(String), comment: 'The second node is too vague.' }]);
      expect(returned[n.sign]).toBeUndefined();
      expect(nodeSignoff(v.profile, returned)!.returns[0].state).toBe('open');
      expect(nodeSignoff(v.profile, signed)!.signed).toBe(true);
      // The message names the nodes and ends with the Signed-off-by line of the person.
      const message = f.repo.git('log', '-1', '--format=%B');
      expect(message).toContain('- node-1');
      expect(message).toContain('- node-2');
      expect(message.trim().split('\n').pop()).toBe('Signed-off-by: Alice Example <alice@example.org>');
      // The commit is signed by the person. The check of the sign-offs verifies the entry.
      expect(f.repo.tryGit('verify-commit', 'HEAD').status).toBe(0);
      expect(f.repo.git('log', '-1', '--format=%G?')).toBe('G');
      const checked = await cli(['check', '--graph', f.graph, '--profile', f.profile, '--json']);
      expect(JSON.parse(checked.out)).toMatchObject({ errors: 0, warnings: 0, findings: [] });
      // The pending file is empty and the git folder holds no other private file.
      expect(pendingOf(f)).toEqual([]);
      expect(f.repo.privateFiles()).toEqual(['signoff-pending.json']);
    }
  }, GIT);

  it('commit: a node file that a person formatted by hand keeps each old line, so the commit and the patch delete no line', () => {
    for (const v of variants) {
      const n = v.names;
      const f = fixture(v);
      // An indentless list, a long quoted line, a block scalar, a flow list, a blank line and a trailing comment.
      const text = [
        '# The head comment of the file.',
        '',
        `${n.id}: node-1   # the id`,
        `${n.kind}: ${n.owner}`,
        `${n.statement}: "The system keeps a record of each change, and a line cannot be removed once it is written to the record by anybody who works here."`,
        `${n.extra}: >`,
        '  Auditors need',
        '  the history.',
        '',
        `${n.parts}:`,
        `- ${n.partId}: first`,
        `  ${n.partText}: A change adds a line to the record.`,
        `- ${n.partId}: second`,
        `  ${n.partText}: A line cannot be removed.`,
        `  ${n.checks}: [ { ${n.typeField}: ${n.checkType}, ${n.fileField}: tests/record.test.ts, ${n.titleField}: keeps the lines } ]`,
        'labels: [a,   b]   # a flow list',
        '',
      ].join('\n');
      f.repo.write(f.file('node-1'), text);
      f.repo.commit('Format the node by hand', false);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      const patch = patchPending([f.ref], opts);
      expect(patch.split('\n').filter((l) => /^-[^-]/.test(l))).toEqual([]);
      commitPending([f.ref], opts);
      expect(f.repo.git('diff', '--numstat', 'HEAD~1', 'HEAD', '--', f.file('node-1'))).toMatch(/^\d+\t0\t/);
      const now = f.repo.show('HEAD', f.file('node-1'));
      for (const line of text.split('\n').filter(Boolean)) expect(now).toContain(line);
      expect(nodeSignoff(v.profile, nodeOf(f, 'node-1'))!.signed).toBe(true);
    }
  }, GIT);

  it('commit: a file with a list of 2 nodes takes the entries of both nodes with the indent of the list, and a flow list is written by the library with the comments kept', () => {
    for (const v of variants) {
      const n = v.names;
      const second = ownerNode(v, 'node-2', { [n.statement]: 'The second node states another record.' });
      const old = buildSignoffEntry(v.profile, { ...second, [n.statement]: 'An older statement.' }, ALICE, '2025-02-02T00:00:00Z');
      for (const flow of [false, true]) {
        const f = fixture(v, {}, []);
        const first = ownerNode(v);
        const text = `# A list of nodes.\n${stringify([first, flow ? { ...second, [n.sign]: [] } : { ...second, [n.sign]: [old] }])}`;
        f.repo.write('graph/nodes.yaml', text.replace(`${n.sign}: []`, `${n.sign}: []   # no entry yet`));
        f.repo.commit('Add a list of nodes', false);
        decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
        decide(f.ref, { node: 'node-2', action: 'return', comment: 'Unclear.' }, opts);
        commitPending([f.ref], opts);
        const now = f.repo.show('HEAD', 'graph/nodes.yaml');
        expect(now).toContain('# A list of nodes.');
        if (!flow) {
          // The splice deletes no line of the file, and it removes nothing but the line of the earlier entry of the same person.
          expect(f.repo.git('diff', '--numstat', 'HEAD~1', 'HEAD', '--', 'graph/nodes.yaml')).toMatch(/^\d+\t0\t/);
        }
        const nodes = parse(now) as Record<string, any>[];
        expect(nodes.map((x) => x[n.id])).toEqual(['node-1', 'node-2']);
        expect(nodes[0][n.sign]).toEqual([buildSignoffEntry(v.profile, first, ALICE, STAMP)]);
        expect(nodes[1].returns).toHaveLength(1);
        expect(nodes[1][n.sign] ?? []).toEqual(flow ? [] : [old]);
        expect(f.repo.status()).toBe('');
        expect(f.repo.read('graph/nodes.yaml')).toBe(now);
      }
    }
  }, GIT);

  it('commit: an entry of the same person replaces the earlier entry of that person, and an entry of another person stays', () => {
    for (const v of variants) {
      const n = v.names;
      const base = ownerNode(v);
      const bob = buildSignoffEntry(v.profile, base, BOB, '2025-01-01T00:00:00Z');
      const oldAlice = buildSignoffEntry(v.profile, { ...base, [n.statement]: 'An older statement.' }, { ...ALICE, email: 'ALICE@example.org' }, '2025-02-02T00:00:00Z');
      const f = fixture(v, {}, [{ ...base, [n.sign]: [bob, oldAlice] }]);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      commitPending([f.ref], opts);
      const entries = nodeOf(f, 'node-1')[n.sign] as Record<string, string>[];
      expect(entries.map((e) => e[n.email])).toEqual(['bob@example.org', 'alice@example.org']);
      expect(entries[1][n.date]).toBe(STAMP);
    }
  }, GIT);

  it('working-tree: other staged and unstaged changes and an untracked file stay as they were and are not in the commit, and the node files show no change', () => {
    for (const v of variants) {
      const f = fixture(v);
      f.repo.write('notes.txt', 'notes\n');
      f.repo.write('readme.txt', 'readme\n');
      f.repo.commit('Add the other files', false);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      f.repo.write('notes.txt', 'notes\nstaged line\n');
      f.repo.git('add', 'notes.txt');
      f.repo.write('readme.txt', 'readme\nunstaged line\n');
      f.repo.write('untracked.txt', 'untracked\n');
      const stagedBefore = f.repo.git('diff', '--cached');
      const unstagedBefore = f.repo.git('diff');
      commitPending([f.ref], opts);
      expect(f.repo.git('show', '--name-only', '--format=', 'HEAD')).toBe(f.file('node-1'));
      expect(f.repo.git('diff', '--cached', '--name-only')).toBe('notes.txt');
      expect(f.repo.git('diff', '--cached')).toBe(stagedBefore);
      expect(f.repo.git('diff', '--name-only')).toBe('readme.txt');
      expect(f.repo.git('diff')).toBe(unstagedBefore);
      expect(f.repo.status().split('\n').sort()).toEqual(['?? untracked.txt', ' M readme.txt', 'M  notes.txt'].sort());
      // The working tree file holds the entry, so it equals HEAD.
      expect(f.repo.read(f.file('node-1'))).toBe(f.repo.show('HEAD', f.file('node-1')));
      expect(f.repo.git('ls-files', '--stage', '--', f.file('node-1')).split(/\s+/)[1]).toBe(f.repo.git('rev-parse', `HEAD:${f.file('node-1')}`));
    }
  }, GIT);

  it('commit: a failed signature keeps the pending decisions, changes no file and no commit, and returns the error text of git', () => {
    for (const v of variants) {
      const f = fixture(v);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      decide(f.ref, { node: 'node-2', action: 'return', comment: 'Unclear.' }, opts);
      f.repo.git('config', 'user.signingkey', join(f.repo.dir, 'no-such-key'));
      const head = f.repo.head();
      const pending = f.repo.pendingText();
      let error: unknown;
      try {
        commitPending([f.ref], opts);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ReviewError);
      expect((error as Error).message).toMatch(/^git could not make the signed commit: .+/);
      expect((error as Error).message.toLowerCase()).toMatch(/no-such-key|signing|load key|no such file/);
      expect(f.repo.head()).toBe(head);
      expect(f.repo.pendingText()).toBe(pending);
      expect(f.repo.status()).toBe('');
      expect(f.repo.privateFiles()).toEqual(['signoff-pending.json']);
      // With the key back, the same decisions commit.
      f.repo.git('config', 'user.signingkey', setup.keys.alice);
      expect(commitPending([f.ref], opts)[0].signedOff).toEqual(['node-1']);
    }
  }, GIT);

  it('commit: a commit that someone else makes while the signed commit is made makes the update of the branch fail, and nothing is lost', () => {
    const [v] = variants;
    const f = fixture(v);
    decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
    const mark = join(setup.tmp(), 'mark');
    // The signing program of git makes another commit once, after the plan read HEAD and before the branch moves.
    const program = setup.signingProgram(`if [ ! -e "${mark}" ]; then : > "${mark}"; git -C "${f.repo.dir}" commit -q --allow-empty --no-gpg-sign -m "Someone else"; fi`);
    f.repo.git('config', 'gpg.ssh.program', program);
    const planned = f.repo.head();
    expect(() => commitPending([f.ref], opts)).toThrow('The branch changed while the commit was made');
    const other = f.repo.head();
    expect(other).not.toBe(planned);
    expect(f.repo.git('log', '-1', '--format=%s')).toBe('Someone else');
    expect(pendingOf(f)).toHaveLength(1);
    expect(f.repo.status()).toBe('');
    expect(f.repo.read(f.file('node-1'))).not.toContain('signoffs');
    // A commit between the decision and the commit is no problem: the new commit builds on the new HEAD.
    f.repo.write('later.txt', 'later\n');
    const later = f.repo.commit('Another commit', false);
    commitPending([f.ref], opts);
    expect(f.repo.git('rev-parse', 'HEAD~1')).toBe(later);
    expect(f.repo.git('show', '--name-only', '--format=', 'HEAD')).toBe(f.file('node-1'));
  }, GIT);
});

describe('the patch of the pending decisions', () => {
  it('patch: holds the decision entries only against HEAD, applies with git apply --cached on a clean node file, and changes nothing', () => {
    for (const v of variants) {
      const f = fixture(v);
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      decide(f.ref, { node: 'node-2', action: 'return', comment: 'Unclear.' }, opts);
      f.repo.write('other.txt', 'other\n');
      const head = f.repo.head();
      const pending = f.repo.pendingText();
      const patch = patchPending([f.ref], opts);
      expect(f.repo.head()).toBe(head);
      expect(f.repo.pendingText()).toBe(pending);
      expect(f.repo.privateFiles()).toEqual(['signoff-pending.json']);
      const changed = patch.split('\n').filter((l) => /^diff --git /.test(l));
      expect(changed).toEqual([`diff --git a/${f.file('node-1')} b/${f.file('node-1')}`, `diff --git a/${f.file('node-2')} b/${f.file('node-2')}`]);
      expect(patch.split('\n').filter((l) => /^-[^-]/.test(l))).toEqual([]);
      expect(patch).not.toContain('other.txt');
      // The patch applies to the index of a clone that has no change, with no conflict.
      const patchFile = join(setup.tmp(), 'review.patch');
      writeFileSync(patchFile, patch);
      const clone = setup.tmp();
      f.repo.git('clone', '-q', '.', join(clone, 'copy'));
      const copy = new Repo(join(clone, 'copy'), setup.keys);
      expect(copy.tryGit('apply', '--cached', '--check', patchFile).status).toBe(0);
      copy.git('apply', '--cached', patchFile);
      expect(copy.git('diff', '--cached', '--name-only').split('\n').sort()).toEqual([f.file('node-1'), f.file('node-2')]);
      // The commit that git makes from the staged patch has the same file text as the isolated commit.
      copy.git('commit', '-q', '-S', '-m', 'Review by patch');
      const [made] = commitPending([f.ref], opts);
      expect(copy.show('HEAD', f.file('node-1'))).toBe(f.repo.show(made.commit, f.file('node-1')));
      expect(copy.show('HEAD', f.file('node-2'))).toBe(f.repo.show(made.commit, f.file('node-2')));
    }
  }, GIT);

  it('patch: a node whose file is not clean has no patch, and no decision gives no patch', () => {
    const [v] = variants;
    const f = fixture(v);
    expect(() => patchPending([f.ref], opts)).toThrow('There is no pending decision.');
    decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
    f.repo.write(f.file('node-1'), `${f.repo.read(f.file('node-1'))}# change\n`);
    expect(() => patchPending([f.ref], opts)).toThrow(`The file "${f.file('node-1')}" of the node "node-1" has changes that are not committed`);
  }, GIT);
});

describe('the command semspec signoff', () => {
  it('outside: --list, --patch and --commit work on a graph, with the --out option and the workspace form, and make no decision', async () => {
    for (const v of variants) {
      const f = fixture(v);
      const args = ['--graph', f.graph, '--profile', f.profile];
      const empty = await cli(['signoff', ...args, '--list']);
      expect(empty).toMatchObject({ code: 0, out: 'There is no pending decision.' });
      decide(f.ref, { node: 'node-1', action: 'signoff' }, opts);
      decide(f.ref, { node: 'node-2', action: 'return', comment: 'The second node\nis unclear.' }, opts);
      const listed = await cli(['signoff', ...args, '--list']);
      expect(listed.code).toBe(0);
      expect(listed.out.split('\n')).toEqual([`main: node-1: sign off by Alice Example <alice@example.org> at ${STAMP}`, `main: node-2: return for revision by Alice Example <alice@example.org> at ${STAMP}: The second node is unclear.`]);
      const printed = await cli(['signoff', ...args, '--patch']);
      expect(printed.code).toBe(0);
      expect(printed.out).toBe(patchPending([f.ref], opts).replace(/\n$/, ''));
      const out = join(setup.tmp(), 'sub', 'review.patch');
      const written = await cli(['signoff', ...args, '--patch', '--out', out]);
      expect(written).toMatchObject({ code: 0, out: `wrote ${out}` });
      expect(readFileSync(out, 'utf8')).toBe(patchPending([f.ref], opts));
      // The workspace form reads the same graph.
      const workspace = join(setup.tmp(), 'workspace.json');
      writeFileSync(workspace, JSON.stringify({ title: 'Invented', graphs: [{ id: 'main', label: 'Main', graph: f.graph, profile: f.profile }] }));
      expect((await cli(['signoff', '--workspace', workspace, '--list'])).out).toBe(listed.out);
      expect((await cli(['signoff', '--workspace', workspace, '--patch'])).out).toBe(printed.out);
      const head = f.repo.head();
      const done = await cli(['signoff', ...args, '--commit']);
      expect(done).toMatchObject({ code: 0, out: `Committed ${f.repo.head().slice(0, 7)}: 1 node signed off, 1 node returned for revision.` });
      expect(f.repo.git('rev-parse', 'HEAD~1')).toBe(head);
      expect(f.repo.tryGit('verify-commit', 'HEAD').status).toBe(0);
      expect(pendingOf(f)).toEqual([]);
      expect(f.repo.status()).toBe('');
      const again = await cli(['signoff', ...args, '--commit']);
      expect(again).toMatchObject({ code: 1, err: 'There is no pending decision.' });
    }
  }, GIT);

  it('outside: the usage text and the reference list the command with the same lines', async () => {
    const help = await cli(['help']);
    const lines = ['semspec signoff --graph <file> --profile <file> (--commit | --patch [--out <file>] | --list) [--exclude <pattern>]...', 'semspec signoff --workspace <file> (--commit | --patch [--out <file>] | --list)'];
    for (const line of lines) expect(help.out).toContain(`  ${line}`);
    const reference = readFileSync(fileURLToPath(new URL('../docs/reference/cli.md', import.meta.url)), 'utf8');
    expect(reference).toContain('semspec signoff --graph <graph> --profile <profile> (--commit | --patch [--out <file>] | --list) [--exclude <pattern>]...');
    expect(reference).toContain(lines[1]);
  });

  it('outside: a wrong use exits with 2, and the command has no option that takes a decision', async () => {
    const [v] = variants;
    const f = fixture(v);
    const args = ['--graph', f.graph, '--profile', f.profile];
    for (const bad of [[...args], [...args, '--commit', '--patch'], [...args, '--list', '--out', 'x'], ['--list'], [...args, '--list', '--workspace', 'w.json'], [...args, '--list', '--sign'], [...args, '--list', 'extra']]) {
      const r = await cli(['signoff', ...bad]);
      expect(r.code).toBe(2);
      expect(r.err).toContain('Usage:');
    }
    expect(pendingOf(f)).toEqual([]);
    // A graph with no key `signoff` gives no pending decision.
    const plain = await cli(['signoff', ...args.slice(0, 2), '--profile', (() => {
      const path = join(f.repo.dir, 'plain.json');
      const { signoff: _drop, ...rest } = v.input;
      writeFileSync(path, JSON.stringify(rest));
      return path;
    })(), '--list']);
    expect(plain.out).toBe('There is no pending decision.');
  }, GIT);
});
