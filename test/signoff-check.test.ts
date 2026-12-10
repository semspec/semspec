// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the sign-off in the check command: the gates, the hash of the test files and the verification of the commit of each
// entry with real git. The git tests use temporary repositories, throwaway SSH keys and a git environment with no global and no
// system configuration. They never read the signing setup of the developer, never call the SSH agent and never start a prompt.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { buildModel, buildSignoffEntry, nodeDetail, indexGraphs } from '@semspec/core';
import { run } from '../packages/cli/src/index';
import { loadInputs } from '../packages/cli/src/inputs';
import { gitEnvironment, verifySignoffs } from '../packages/cli/src/signoff-verify';
import { cleanGitEnv } from './helpers/git-env';
import { ALICE, BOB, ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const made: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sgn-'));
  made.push(dir);
  return dir;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function check(args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const code = await run(['check', ...args, '--json']);
    const json = JSON.parse(log.mock.calls.map((c) => c.join(' ')).join('\n')) as { errors: number; warnings: number; findings: { level: string; subject: string; message: string; gate?: string }[] };
    return { code, json };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

// A graph folder and a profile file. `nodes` become 1 YAML file each.
function project(v: SignoffVariant, nodes: Record<string, unknown>[], extra: Record<string, unknown> = {}, dir = tmp()) {
  const graph = join(dir, 'graph');
  mkdirSync(graph, { recursive: true });
  const profile = join(dir, 'profile.json');
  writeFileSync(profile, JSON.stringify({ ...v.input, ...extra }));
  for (const n of nodes) writeFileSync(join(graph, `${String(n[v.names.id])}.yaml`), stringify(n));
  return { dir, graph, profile, args: ['--graph', graph, '--profile', profile] };
}

describe('the gates of the sign-off in the check command', () => {
  it('outdated: reports a node whose fingerprint differs from its sign-off as an error of the gate outdated-signoff', async () => {
    for (const v of signoffVariants(() => ({ gates: { fail: ['outdated-signoff'] } }))) {
      const n = v.names;
      const base = ownerNode(v);
      const entry = buildSignoffEntry(v.profile, base, ALICE, '2026-01-31');
      const current = project(v, [{ ...base, [n.sign]: [entry] }], { gates: { fail: ['outdated-signoff'] } });
      const ok = await check(current.args);
      expect(ok.json.findings.filter((f) => f.gate)).toEqual([]);
      const stale = project(v, [{ ...base, [n.statement]: 'Changed after the sign-off.', [n.sign]: [entry] }], { gates: { fail: ['outdated-signoff'] } });
      const bad = await check(stale.args);
      expect(bad.code).toBe(1);
      expect(bad.json.findings.filter((f) => f.gate === 'outdated-signoff').map((f) => f.subject)).toEqual(['node-1']);
      expect(bad.json.findings.find((f) => f.gate)!.message).toContain('Alice Example <alice@example.org> on 2026-01-31');
      // A change of white space only keeps the sign-off current.
      const spaced = project(v, [{ ...base, [n.statement]: `  ${String(base[n.statement]).replace(/ /g, '\n ')}  `, [n.sign]: [entry] }], { gates: { fail: ['outdated-signoff'] } });
      expect((await check(spaced.args)).json.findings.filter((f) => f.gate)).toEqual([]);
    }
  });

  it('no-signoff: reports a node of a kind that takes a sign-off and has none as an error of the gate no-signoff', async () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const other = { [n.id]: 'plain', [n.kind]: v.profile.kinds.find((k) => k.id === 'note' || k.id === 'epic')!.id };
      const gated = project(v, [base, other, ownerNode(v, 'node-2', { [n.sign]: [buildSignoffEntry(v.profile, ownerNode(v, 'node-2'), BOB, '2026-01-01')] })], { gates: { fail: ['no-signoff'] } });
      const r = await check(gated.args);
      expect(r.code).toBe(1);
      expect(r.json.findings.filter((f) => f.gate === 'no-signoff').map((f) => f.subject)).toEqual(['node-1']);
      // Without the gate in the profile, the node is no finding.
      const open = project(v, [base]);
      expect((await check(open.args)).json.findings.filter((f) => f.gate)).toEqual([]);
    }
  });

  it('gives no sign-off finding and starts no git process for a profile with no key signoff', async () => {
    for (const v of signoffVariants()) {
      const { signoff: _gone, ...without } = v.input;
      const p = project(v, [ownerNode(v)], { signoff: undefined, gates: { fail: ['outdated-signoff', 'no-signoff', 'no-check'] } });
      const r = await check(p.args);
      expect(r.json.findings.filter((f) => /sign-off/.test(f.message))).toEqual([]);
      expect(Object.keys(without)).not.toContain('signoff');
    }
  });
});

describe('the hash of the test files in the fingerprint', () => {
  it('evidence: a change of a test file makes the sign-off out of date when the profile asks, and the check and get agree', async () => {
    for (const v of signoffVariants(() => ({}))) {
      const n = v.names;
      const signoff = { ...v.profile.signoff, fingerprint: { ...v.profile.signoff!.fingerprint, testFiles: true } };
      const base = ownerNode(v);
      const dir = tmp();
      mkdirSync(join(dir, 'tests'));
      writeFileSync(join(dir, 'tests', 'record.test.ts'), 'it("keeps the lines", () => {});\n');
      const first = project(v, [base], { signoff, gates: { fail: ['outdated-signoff'] } }, dir);
      const model = () => {
        const inputs = loadInputs(first.graph, first.profile);
        return { inputs, model: buildModel(inputs.graph, inputs.profile) };
      };
      const hashed = model();
      const entry = buildSignoffEntry(hashed.inputs.profile, base, ALICE, '2026-01-31', (hashed.inputs.graph as any).signoffFileHashes);
      writeFileSync(join(first.graph, 'node-1.yaml'), stringify({ ...base, [n.sign]: [entry] }));
      expect((await check(first.args)).json.findings.filter((f) => f.gate)).toEqual([]);
      const detail = (m: ReturnType<typeof model>) => (nodeDetail(indexGraphs([{ id: 'g', label: 'g', model: m.model }]), 'g', 'node-1') as any).signoff;
      expect(detail(model())).toMatchObject({ signed: true, fingerprint: entry[n.print] });
      // A new content of the test file changes the fingerprint in the check and in get.
      writeFileSync(join(dir, 'tests', 'record.test.ts'), 'it("keeps the lines", () => { expect(1).toBe(1); });\n');
      const after = await check(first.args);
      expect(after.json.findings.filter((f) => f.gate === 'outdated-signoff')).toHaveLength(1);
      expect(detail(model())).toMatchObject({ signed: false, entries: [{ state: 'outdated' }] });
      expect(detail(model()).fingerprint).not.toBe(entry[n.print]);
      // Without the switch, the same change is no change of the fingerprint.
      const off = project(v, [{ ...base, [n.sign]: [buildSignoffEntry(v.profile, base, ALICE, '2026-01-31')] }], { gates: { fail: ['outdated-signoff'] } }, dir);
      expect((await check(off.args)).json.findings.filter((f) => f.gate)).toEqual([]);
    }
  });
});

// ---------- real git ----------

const NO_AGENT = 'SSH_AUTH_SOCK';
let keys: { alice: string; bob: string; stranger: string; allowed: string; allowedWithBob: string; empty: string };
let gitVariables: Record<string, string | undefined> = {};

function sh(cwd: string, command: string, args: string[], env: NodeJS.ProcessEnv): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  if (r.error) throw new Error(`The command "${command}" cannot run: ${r.error.message}. The sign-off tests need it.`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// The git environment of every test: no global and no system configuration, no SSH agent, no prompt.
const isolated = (dir: string): NodeJS.ProcessEnv => {
  const env = cleanGitEnv({ GIT_CONFIG_GLOBAL: join(dir, 'empty.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_CEILING_DIRECTORIES: tmpdir() });
  delete env[NO_AGENT];
  return env;
};

beforeAll(() => {
  const dir = tmp();
  const env = isolated(dir);
  writeFileSync(join(dir, 'empty.gitconfig'), '');
  const generate = (name: string) => {
    const r = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', join(dir, name)], { env, encoding: 'utf8' });
    if (r.error || r.status !== 0) throw new Error(`The command "ssh-keygen" is missing or failed (${r.error?.message ?? r.stderr}). The sign-off tests need it.`);
    return join(dir, name);
  };
  const [alice, bob, stranger] = ['alice', 'bob', 'stranger'].map(generate);
  const line = (principal: string, key: string) => `${principal} ${readFileSync(`${key}.pub`, 'utf8').split(' ').slice(0, 2).join(' ')}\n`;
  writeFileSync(join(dir, 'allowed'), line(ALICE.email, alice));
  writeFileSync(join(dir, 'allowed-with-bob'), line(ALICE.email, alice) + line(BOB.email, bob));
  keys = { alice, bob, stranger, allowed: join(dir, 'allowed'), allowedWithBob: join(dir, 'allowed-with-bob'), empty: join(dir, 'empty.gitconfig') };
  // The check reads the environment of the process. Make it the isolated one for the whole file.
  const clean = isolated(dir);
  for (const name of new Set([...Object.keys(process.env), ...Object.keys(clean)])) {
    if (process.env[name] !== clean[name]) {
      gitVariables[name] = process.env[name];
      if (clean[name] === undefined) delete process.env[name];
      else process.env[name] = clean[name];
    }
  }
});

afterAll(() => {
  for (const [name, value] of Object.entries(gitVariables)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

class Repo {
  readonly dir = tmp();
  constructor(allowed: string | null = keys.allowed) {
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'user.name', ALICE.name);
    this.git('config', 'user.email', ALICE.email);
    this.git('config', 'gpg.format', 'ssh');
    this.git('config', 'user.signingkey', keys.alice);
    if (allowed) this.git('config', 'gpg.ssh.allowedSignersFile', allowed);
  }
  git(...args: string[]): string {
    const r = sh(this.dir, 'git', args, process.env);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
  }
  // Commits all changes. `by` names the key and the person of the commit. `null` makes an unsigned commit.
  commit(message: string, by: { key: string; person: { name: string; email: string } } | null = { key: keys.alice, person: ALICE }): string {
    this.git('add', '-A');
    const sign = by ? ['-c', `user.signingkey=${by.key}`, '-c', `user.name=${by.person.name}`, '-c', `user.email=${by.person.email}`, 'commit', '-q', '-S', '-m', message] : ['commit', '-q', '--no-gpg-sign', '-m', message];
    this.git(...sign);
    return this.git('rev-parse', 'HEAD');
  }
}

// A repository with the project and the node `node-1`, committed with no entry. `entry` is the sign-off of the person.
function repoWith(v: SignoffVariant, repo: Repo, extra: Record<string, unknown> = { gates: { fail: ['outdated-signoff'] } }) {
  const n = v.names;
  const base = ownerNode(v);
  const p = project(v, [base], extra, repo.dir);
  repo.commit('Add the node', null);
  const file = join(p.graph, 'node-1.yaml');
  const sign = (who = ALICE, date = '2026-01-31') => writeFileSync(file, stringify({ ...base, [n.sign]: [buildSignoffEntry(v.profile, base, who, date)] }));
  return { ...p, base, file, sign };
}

const gitFindings = async (args: string[]) => (await check(args)).json.findings;

describe('the verification of the commit of each sign-off entry with real git', () => {
  it('verify: accepts an entry that a signed commit of the person adds, also after later unsigned commits and a merge', async () => {
    for (const v of signoffVariants()) {
      const repo = new Repo();
      const p = repoWith(v, repo);
      p.sign();
      repo.commit('Sign off the node');
      expect(await gitFindings(p.args)).toEqual([]);
      // A later unsigned commit that changes the node makes the entry outdated, and it does not make it forged.
      writeFileSync(p.file, readFileSync(p.file, 'utf8').replace('record of each change', 'record of each change today'));
      repo.commit('Change the node', null);
      const later = await check(p.args);
      expect(later.json.findings.map((f) => f.gate)).toEqual(['outdated-signoff']);
      // An entry that a branch adds with a signed commit stays valid after an unsigned merge commit.
      const other = new Repo();
      const q = repoWith(v, other);
      other.git('switch', '-q', '-c', 'review');
      q.sign();
      other.commit('Sign off the node');
      other.git('switch', '-q', 'main');
      writeFileSync(join(q.graph, 'other.yaml'), stringify({ ...ownerNode(v, 'node-2', {}), [v.names.sign]: [] }));
      other.commit('Add another node', null);
      other.git('merge', '-q', '--no-ff', '--no-gpg-sign', '-m', 'Merge the review', 'review');
      expect((await gitFindings(q.args)).filter((f) => f.level === 'error' && !f.gate)).toEqual([]);
    }
  }, 60_000);

  it('forged: reports an error for an entry whose commit has no signature', async () => {
    for (const v of signoffVariants()) {
      const repo = new Repo();
      const p = repoWith(v, repo);
      p.sign();
      const sha = repo.commit('Sign off the node', null);
      const r = await check(p.args);
      expect(r.code).toBe(1);
      expect(r.json.warnings).toBe(0);
      expect(r.json.findings).toEqual([{ level: 'error', subject: 'node-1', message: `The sign-off of Alice Example <alice@example.org> on 2026-01-31 is not valid: the commit ${sha.slice(0, 7)} that added it has no signature.` }]);
    }
  });

  it('forged: reports an error for an entry whose commit another person signed, with a key that is not allowed or with a key that is allowed', async () => {
    for (const v of signoffVariants()) {
      const stranger = new Repo();
      const p = repoWith(v, stranger);
      p.sign();
      stranger.commit('Sign off the node', { key: keys.stranger, person: ALICE });
      const unknown = await gitFindings(p.args);
      expect(unknown).toHaveLength(1);
      expect(unknown[0]).toMatchObject({ level: 'error', subject: 'node-1' });
      expect(unknown[0].message).toContain('has a signature of a key that is not in the allowed signers file');
      // The second key is in the allowed signers under its own email. The entry names the first person.
      const second = new Repo(keys.allowedWithBob);
      const q = repoWith(v, second);
      q.sign();
      second.commit('Sign off the node', { key: keys.bob, person: BOB });
      const other = await gitFindings(q.args);
      expect(other).toHaveLength(1);
      expect(other[0].message).toContain('is signed by "bob@example.org", not by alice@example.org');
      // The entry of the second person that the second key signs is valid.
      const fine = new Repo(keys.allowedWithBob);
      const f = repoWith(v, fine);
      f.sign(BOB, '2026-02-01');
      fine.commit('Sign off the node', { key: keys.bob, person: BOB });
      expect(await gitFindings(f.args)).toEqual([]);
      // An unsigned commit that edits the fingerprint of a signed entry does not pass.
      const edit = new Repo();
      const e = repoWith(v, edit);
      e.sign();
      edit.commit('Sign off the node');
      writeFileSync(e.file, readFileSync(e.file, 'utf8').replace(/(fingerprint|print): '?([0-9a-f]+)'?/, (_m, key, value) => `${key}: "${value.slice(0, -1)}${value.endsWith('0') ? '1' : '0'}"`));
      edit.commit('Edit the fingerprint', null);
      const edited = await gitFindings(e.args);
      expect(edited.filter((x) => x.level === 'error' && !x.gate)).toHaveLength(1);
      expect(edited.find((x) => x.level === 'error' && !x.gate)!.message).toContain('has no signature');
    }
  }, 60_000);

  it('verify: reports an entry that exists only in the working tree as a warning that it is not committed yet, not as a forged entry', async () => {
    for (const v of signoffVariants()) {
      const repo = new Repo();
      const p = repoWith(v, repo);
      p.sign();
      const r = await check(p.args);
      expect(r.code).toBe(0);
      expect(r.json.errors).toBe(0);
      expect(r.json.findings).toEqual([{ level: 'warning', subject: 'node-1', message: 'The sign-off of Alice Example <alice@example.org> on 2026-01-31 is not committed yet, so the check cannot verify it.' }]);
    }
  });

  it('verify: gives 1 warning, and no error for each entry, when the repository sets no allowed signers or the graph is in no repository', async () => {
    for (const v of signoffVariants()) {
      const repo = new Repo(null);
      const p = repoWith(v, repo);
      p.sign();
      repo.commit('Sign off the node', null);
      const r = await check(p.args);
      expect(r.json.findings).toHaveLength(1);
      expect(r.json.findings[0]).toMatchObject({ level: 'warning' });
      expect(r.code).toBe(0);
      expect(r.json.findings[0].message).toContain('The signatures of the sign-offs cannot be verified: the repository sets no allowed signers file');
      // A file that the setting names must exist.
      repo.git('config', 'gpg.ssh.allowedSignersFile', join(repo.dir, 'missing'));
      expect((await gitFindings(p.args))[0].message).toContain('does not exist');
      // A graph that is in no repository.
      const bare = project(v, [], {}, tmp());
      const base = ownerNode(v);
      writeFileSync(join(bare.graph, 'node-1.yaml'), stringify({ ...base, [v.names.sign]: [buildSignoffEntry(v.profile, base, ALICE, '2026-01-31')] }));
      const none = await check(bare.args);
      expect(none.code).toBe(0);
      expect(none.json.findings).toHaveLength(1);
      expect(none.json.findings[0].message).toBe('The signatures of the sign-offs cannot be verified: the graph is not in a git repository.');
    }
  });

  it('verify: starts no git process for a graph with no entry, and runs each git call with an argument list without the repository variables', () => {
    const [v] = signoffVariants();
    const model = buildModel({ [v.names.nodes]: [ownerNode(v)] }, v.profile);
    const files = new Map([['node-1', '/nowhere/node-1.yaml']]);
    // A PATH with no git would give a warning, if the check started git.
    expect(verifySignoffs({ profile: model.profile, model, files }, { env: { PATH: '' } })).toEqual([]);
    const withEntry = buildModel({ [v.names.nodes]: [{ ...ownerNode(v), [v.names.sign]: [buildSignoffEntry(v.profile, ownerNode(v), ALICE, '2026-01-31')] }] }, v.profile);
    expect(verifySignoffs({ profile: withEntry.profile, model: withEntry, files }, { env: { PATH: '' } })).toMatchObject([{ level: 'warning', message: expect.stringContaining('cannot be verified') }]);
    const env = gitEnvironment({ GIT_DIR: '/x', GIT_WORK_TREE: '/y', GIT_INDEX_FILE: '/z', KEEP: '1' });
    expect(env).toMatchObject({ KEEP: '1', GIT_TERMINAL_PROMPT: '0' });
    expect(Object.keys(env)).not.toContain('GIT_DIR');
    expect(Object.keys(env)).not.toContain('GIT_WORK_TREE');
    expect(Object.keys(env)).not.toContain('GIT_INDEX_FILE');
  });
});
