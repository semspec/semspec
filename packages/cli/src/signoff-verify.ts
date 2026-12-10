// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Checks the commit of each sign-off entry. The signed git commit that adds an entry proves who signed.
// For each node file with entries, the check reads the history of the file once, finds the commit that added each entry,
// verifies that commit with git verify-commit and compares the signer with the email of the entry.
// Each git call uses an argument list and `--`, never a shell. It clears the repository variables of git from its environment.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, sep } from 'node:path';
import { readSignoffRecords, signoffPerson, type Model, type Profile, type SignoffRecord } from '@semspec/core';
import { graphFromFiles, isMarkdownPath, parseInputText } from './yaml';

export interface SignoffFinding {
  level: 'error' | 'warning';
  // The id of the node, or undefined for a finding about the whole graph.
  node?: string;
  message: string;
}

export interface VerifyInput {
  profile: Profile;
  model: Model;
  // The absolute path of the file of each node, by node id.
  files: Map<string, string>;
}

export interface VerifyOptions {
  // The environment of each git call. The default is the environment of the process.
  env?: NodeJS.ProcessEnv;
}

// The variables that make git act on another repository or index than the one of the current folder.
const REPOSITORY_VARIABLES = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'];

export function gitEnvironment(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, GIT_TERMINAL_PROMPT: '0' };
  for (const name of REPOSITORY_VARIABLES) delete env[name];
  return env;
}

export interface GitResult {
  status: number | null;
  stdout: Buffer;
  stderr: string;
}

// Runs git with an argument list and no shell. The paths are literal, never patterns.
export function git(cwd: string, args: string[], env: NodeJS.ProcessEnv, input?: string): GitResult {
  const r = spawnSync('git', ['--literal-pathspecs', ...args], { cwd, env, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 512 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout ?? Buffer.alloc(0), stderr: String(r.stderr ?? '') };
}

const posix = (path: string): string => path.split(sep).join('/');

// The values of the settings of git whose name starts with `gpg.`, by lower case name.
function gpgSettings(cwd: string, env: NodeJS.ProcessEnv): Map<string, string> {
  const out = new Map<string, string>();
  const r = git(cwd, ['config', '-z', '--get-regexp', '^gpg\\.'], env);
  if (r.status !== 0) return out;
  for (const item of r.stdout.toString('utf8').split('\u0000')) {
    const at = item.indexOf('\n');
    if (item) out.set(at < 0 ? item.toLowerCase() : item.slice(0, at).toLowerCase(), at < 0 ? '' : item.slice(at + 1));
  }
  return out;
}

// The content of each of the objects `<commit>:<path>`, in the order of the input. A missing object gives null.
function readBlobs(cwd: string, specs: string[], env: NodeJS.ProcessEnv): (string | null)[] {
  const r = git(cwd, ['cat-file', '--batch'], env, `${specs.join('\n')}\n`);
  const out: (string | null)[] = [];
  const buf = r.stdout;
  let at = 0;
  for (let i = 0; i < specs.length && at < buf.length; i++) {
    const end = buf.indexOf(0x0a, at);
    if (end < 0) break;
    const header = buf.toString('utf8', at, end);
    at = end + 1;
    const size = /^\S+ blob (\d+)$/.exec(header);
    if (!size) {
      out.push(null);
      continue;
    }
    out.push(buf.toString('utf8', at, at + Number(size[1])));
    at += Number(size[1]) + 1;
  }
  while (out.length < specs.length) out.push(null);
  return out;
}

const sameRecord = (a: SignoffRecord, b: SignoffRecord): boolean => a.name === b.name && a.email === b.email && a.date === b.date && a.fingerprint === b.fingerprint;

// The email of a signer that git reports. A GPG signer reads `Name <email>`. An SSH principal is the text of the allowed signers file.
const signerEmail = (signer: string): string => (/<([^<>]*)>\s*$/.exec(signer)?.[1] ?? signer).trim().toLowerCase();

interface Signature {
  // The status letter of git: G good, U unknown signer, N none, B bad, E cannot be checked, X, Y, R expired or revoked.
  status: string;
  signer: string;
  // True when git verify-commit exits with 0.
  verified: boolean;
}

// Verifies each commit once. `git verify-commit` gives the proof. `git log` gives the status letter and the signer.
function signatures(top: string, commits: string[], env: NodeJS.ProcessEnv): Map<string, Signature> {
  const out = new Map<string, Signature>();
  if (!commits.length) return out;
  const log = git(top, ['log', '--no-walk=unsorted', '--format=%H%x00%G?%x00%GS', ...commits, '--'], env);
  for (const line of log.stdout.toString('utf8').split('\n')) {
    const [sha, status, ...signer] = line.split('\u0000');
    if (sha && status !== undefined) out.set(sha, { status, signer: signer.join('\u0000').trim(), verified: false });
  }
  for (const [sha, s] of out) s.verified = git(top, ['verify-commit', '--raw', '--', sha], env).status === 0;
  return out;
}

// The nodes of 1 version of a graph file, by id. A graph that is 1 file holds a mapping with the list of nodes. A file of a graph
// folder holds 1 node or a list of nodes. The text is read with the same reader that loads that kind of input.
// The result is null for a text that is not valid.
function nodesOfText(text: string, name: string, profile: Profile): Map<string, Record<string, unknown>> | null {
  const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  try {
    let list: Record<string, unknown>[];
    if (isMarkdownPath(name)) list = graphFromFiles([{ rel: name, path: name, text: () => text }], profile).graph[profile.source.nodes] as Record<string, unknown>[];
    else {
      const data = parseInputText(text, name, 'graph file');
      const inner = isMap(data) ? data[profile.source.nodes] : undefined;
      if (isMap(data) && data[profile.source.id] === undefined && Array.isArray(inner)) list = inner.filter(isMap);
      else list = isMap(data) ? [data] : Array.isArray(data) ? data.filter(isMap) : [];
    }
    return new Map(list.map((n) => [String(n[profile.source.id]), n]));
  } catch {
    return null;
  }
}

// The parent commits of a commit. 1 call of git gives them for each commit that touches the file. Another commit asks git when it is needed.
function parentsOf(top: string, rel: string, settings: NodeJS.ProcessEnv): (commit: string) => string[] {
  const known = new Map<string, string[]>();
  const log = git(top, ['log', '--format=%H%x00%P', '--', rel], settings);
  for (const line of log.stdout.toString('utf8').split('\n')) {
    const [sha, parents] = line.split('\u0000');
    if (sha) known.set(sha, (parents ?? '').split(' ').filter(Boolean));
  }
  return (commit) => {
    let found = known.get(commit);
    if (!found) {
      const r = git(top, ['rev-list', '--parents', '-n', '1', commit], settings);
      found = r.status === 0 ? r.stdout.toString('utf8').trim().split(' ').slice(1) : [];
      known.set(commit, found);
    }
    return found;
  };
}

export interface Pending {
  node: string;
  entry: SignoffRecord;
  commit?: string;
}

// Finds the commit that added each entry of the nodes of 1 file. The entry is in the version of the file at HEAD. The commit that
// added it is a commit whose version holds the entry and none of whose parents does. The search follows the parents from HEAD, and it
// goes to the first parent that holds the entry. So a merge commit that only brings the entry from a branch is not the origin, and a
// merge commit that adds the entry itself is. An entry that is not in HEAD has no commit yet: it exists only in the working tree.
export function addingCommits(top: string, rel: string, nodes: Map<string, Pending[]>, profile: Profile, settings: NodeJS.ProcessEnv): void {
  const head = git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], settings);
  if (head.status !== 0) return;
  const parents = parentsOf(top, rel, settings);
  const name = basename(rel);
  const versions = new Map<string, Map<string, Record<string, unknown>> | null>();
  const load = (commits: string[]) => {
    const missing = commits.filter((c) => !versions.has(c));
    const blobs = missing.length ? readBlobs(top, missing.map((sha) => `${sha}:${rel}`), settings) : [];
    missing.forEach((c, i) => versions.set(c, blobs[i] === null ? null : nodesOfText(blobs[i]!, name, profile)));
  };
  const has = (commit: string, id: string, entry: SignoffRecord): boolean => {
    const node = versions.get(commit)?.get(id);
    return node !== undefined && readSignoffRecords(profile, node).some((r) => sameRecord(r, entry));
  };
  const tip = head.stdout.toString('utf8').trim();
  load([tip]);
  for (const [id, list] of nodes) {
    for (const p of list) {
      if (!has(tip, id, p.entry)) continue;
      let at = tip;
      for (;;) {
        const before = parents(at);
        load(before);
        const next = before.find((c) => has(c, id, p.entry));
        if (next === undefined) break;
        at = next;
      }
      p.commit = at;
    }
  }
}

const short = (sha: string): string => sha.slice(0, 7);

// Checks the sign-offs of 1 graph. It returns no finding and starts no git process when no node has an entry.
// A graph that is not in a git repository, or a repository that gives no way to check a signature, gives 1 warning.
export function verifySignoffs(input: VerifyInput, options: VerifyOptions = {}): SignoffFinding[] {
  const { profile, model, files } = input;
  const env = gitEnvironment(options.env);
  const withEntries = model.nodes.filter((n) => n.signoff?.entries.length && files.has(n.id));
  if (!withEntries.length) return [];
  const findings: SignoffFinding[] = [];
  const warn = (message: string, node?: string) => findings.push({ level: 'warning', ...(node ? { node } : {}), message });
  const cannot = (why: string) => warn(`The signatures of the sign-offs cannot be verified: ${why}`);

  const byFile = new Map<string, Map<string, Pending[]>>();
  for (const n of withEntries) {
    const file = files.get(n.id)!;
    const nodes = byFile.get(file) ?? new Map<string, Pending[]>();
    nodes.set(n.id, n.signoff!.entries.map((e) => ({ node: n.id, entry: { name: e.name, email: e.email, date: e.date, fingerprint: e.fingerprint } })));
    byFile.set(file, nodes);
  }
  const first = [...byFile.keys()][0];
  const top = git(dirname(first), ['rev-parse', '--show-toplevel'], env);
  if (top.status !== 0) {
    cannot('the graph is not in a git repository.');
    return findings;
  }
  const root = realpathSync(top.stdout.toString('utf8').trim());
  const settings = gpgSettings(root, env);
  const format = (settings.get('gpg.format') ?? 'openpgp').toLowerCase();
  const allowed = settings.get('gpg.ssh.allowedsignersfile');
  if (format === 'ssh') {
    if (!allowed) {
      cannot('the repository sets no allowed signers file. Set "gpg.ssh.allowedSignersFile" in the git configuration.');
      return findings;
    }
    if (isAbsolute(allowed) && !existsSync(allowed)) {
      cannot(`the allowed signers file "${allowed}" does not exist.`);
      return findings;
    }
  }

  for (const [file, nodes] of byFile) {
    const rel = posix(relative(root, file));
    if (rel === '' || rel.startsWith('../') || rel === '..' || isAbsolute(rel)) {
      cannot(`the file "${file}" is outside its git repository.`);
      continue;
    }
    addingCommits(root, rel, nodes, profile, env);
  }

  const commits = [...new Set([...byFile.values()].flatMap((nodes) => [...nodes.values()].flatMap((list) => list.flatMap((p) => (p.commit ? [p.commit] : [])))))];
  const found = signatures(root, commits, env);
  let unchecked = false;
  for (const nodes of byFile.values()) {
    for (const [id, list] of nodes) {
      for (const { entry, commit } of list) {
        const who = signoffPerson(entry);
        if (!commit) {
          warn(`The sign-off of ${who} is not committed yet, so the check cannot verify it.`, id);
          continue;
        }
        const sig = found.get(commit);
        const at = `the commit ${short(commit)} that added it`;
        const fail = (text: string) => findings.push({ level: 'error', node: id, message: `The sign-off of ${who} is not valid: ${at} ${text}` });
        if (!sig || sig.status === 'N') fail('has no signature.');
        else if (sig.status === 'E') unchecked = true;
        else if (sig.status === 'U' && !sig.verified) fail(`has a signature of a key that is not in ${format === 'ssh' ? 'the allowed signers file' : 'the keyring'}.`);
        else if (!sig.verified) fail(`has a signature that git does not accept (status ${sig.status}).`);
        else if (signerEmail(sig.signer) !== entry.email.trim().toLowerCase()) fail(`is signed by "${sig.signer || 'an unknown signer'}", not by ${entry.email}.`);
      }
    }
  }
  if (unchecked) cannot('git cannot check a signature. The public key or the program for the signature format is missing.');
  return findings;
}
