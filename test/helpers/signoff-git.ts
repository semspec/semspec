// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Real git for the review tests. Each call of `useSigningSetup` makes throwaway SSH keys, and sets the git settings of the process
// to an isolated set: an empty global configuration, no system configuration, no SSH agent, no prompt. A test never reads the
// signing setup of the developer. The temporary repositories hold the identity and the signing setting in their local configuration.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { stringify } from 'yaml';
import { ALICE, BOB, type SignoffVariant } from './signoff';
import { cleanGitEnv } from './git-env';

export interface Keys {
  alice: string;
  bob: string;
  stranger: string;
  allowed: string;
  empty: string;
}

export function sh(cwd: string, command: string, args: string[], settings: NodeJS.ProcessEnv = process.env): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(command, args, { cwd, env: settings, encoding: 'utf8' });
  if (r.error) throw new Error(`The command "${command}" cannot run: ${r.error.message}. The review tests need it.`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// A repository of a test. The identity and the signing key of Alice are in its local configuration.
export class Repo {
  constructor(
    readonly dir: string,
    private readonly keys: Keys,
    allowed: string | null = keys.allowed,
  ) {
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'user.name', ALICE.name);
    this.git('config', 'user.email', ALICE.email);
    this.git('config', 'gpg.format', 'ssh');
    this.git('config', 'user.signingkey', keys.alice);
    if (allowed) this.git('config', 'gpg.ssh.allowedSignersFile', allowed);
  }

  git(...args: string[]): string {
    const r = sh(this.dir, 'git', args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
  }

  // The result of a git call that can fail.
  tryGit(...args: string[]) {
    return sh(this.dir, 'git', args);
  }

  // Commits all changes. `null` makes an unsigned commit.
  commit(message: string, signed = true): string {
    this.git('add', '-A');
    this.git(...(signed ? ['commit', '-q', '-S', '-m', message] : ['commit', '-q', '--no-gpg-sign', '-m', message]));
    return this.git('rev-parse', 'HEAD');
  }

  head = (): string => this.git('rev-parse', 'HEAD');
  // The output of these 2 calls keeps its white space, because a status line can start with a space.
  status = (): string => this.raw('status', '--porcelain', '--untracked-files=all').replace(/\n$/, '');
  show = (rev: string, path: string): string => this.raw('show', `${rev}:${path}`);
  private raw(...args: string[]): string {
    const r = sh(this.dir, 'git', args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout;
  }
  read = (path: string): string => readFileSync(join(this.dir, path), 'utf8');
  write = (path: string, text: string): void => {
    mkdirSync(join(this.dir, path, '..'), { recursive: true });
    writeFileSync(join(this.dir, path), text);
  };
  // The text of the private files of the git folder, by path relative to the semspec folder.
  pendingText = (): string => {
    try {
      return readFileSync(join(this.dir, this.git('rev-parse', '--git-path', 'semspec/signoff-pending.json')), 'utf8');
    } catch {
      return '';
    }
  };
  privateFiles = (): string[] => {
    try {
      return readdirSync(join(this.dir, this.git('rev-parse', '--git-path', 'semspec'))).sort();
    } catch {
      return [];
    }
  };
}

export interface SigningSetup {
  keys: Keys;
  tmp: () => string;
  repo: (allowed?: string | null) => Repo;
  // A script for `gpg.ssh.program` that runs `before` once and then calls ssh-keygen.
  signingProgram: (before: string) => string;
}

// Makes the keys and the isolated git settings for the tests of 1 file. Call it at the top of the file.
export function useSigningSetup(): SigningSetup {
  const made: string[] = [];
  const saved: Record<string, string | undefined> = {};
  const state = {} as SigningSetup;
  const tmp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'rev-'));
    made.push(dir);
    return dir;
  };
  state.tmp = tmp;
  state.repo = (allowed) => new Repo(tmp(), state.keys, allowed);
  state.signingProgram = (before) => {
    const path = join(tmp(), 'sign.sh');
    writeFileSync(path, `#!/bin/sh\n${before}\nexec ssh-keygen "$@"\n`);
    chmodSync(path, 0o755);
    return path;
  };
  beforeAll(() => {
    const dir = tmp();
    writeFileSync(join(dir, 'empty.gitconfig'), '');
    const isolated = cleanGitEnv({ GIT_CONFIG_GLOBAL: join(dir, 'empty.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_CEILING_DIRECTORIES: tmpdir() });
    delete isolated.SSH_AUTH_SOCK;
    const generate = (name: string) => {
      const r = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', join(dir, name)], { env: isolated, encoding: 'utf8' });
      if (r.error || r.status !== 0) throw new Error(`The command "ssh-keygen" is missing or failed (${r.error?.message ?? r.stderr}). The review tests need it.`);
      return join(dir, name);
    };
    const [alice, bob, stranger] = ['alice', 'bob', 'stranger'].map(generate);
    const line = (principal: string, key: string) => `${principal} ${readFileSync(`${key}.pub`, 'utf8').split(' ').slice(0, 2).join(' ')}\n`;
    writeFileSync(join(dir, 'allowed'), line(ALICE.email, alice) + line(BOB.email, bob));
    state.keys = { alice, bob, stranger, allowed: join(dir, 'allowed'), empty: join(dir, 'empty.gitconfig') };
    // The code under test reads the settings of the process. Make them the isolated ones for the whole file.
    for (const name of new Set([...Object.keys(process.env), ...Object.keys(isolated)])) {
      if (process.env[name] !== isolated[name]) {
        saved[name] = process.env[name];
        if (isolated[name] === undefined) delete process.env[name];
        else process.env[name] = isolated[name];
      }
    }
  });
  afterAll(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    made.forEach((d) => rmSync(d, { recursive: true, force: true }));
  });
  return state;
}

// The text of a node file with 2 comments, so a test sees that a commit keeps them.
export function commentedYaml(node: Record<string, unknown>, variant: SignoffVariant): string {
  const lines = stringify(node).split('\n');
  const at = lines.findIndex((l) => l.startsWith(`${variant.names.parts}:`));
  lines.splice(at, 0, '# This comment sits between 2 keys.');
  return `# The head comment of the file.\n${lines.join('\n')}`;
}

// A graph folder and a profile file inside a repository folder. `nodes` become 1 YAML file each, with the comments of `commentedYaml`.
export function writeProject(v: SignoffVariant, repo: Repo, nodes: Record<string, unknown>[], extra: Record<string, unknown> = {}): { graph: string; profile: string; file: (id: string) => string } {
  const graph = join(repo.dir, 'graph');
  mkdirSync(graph, { recursive: true });
  const profile = join(repo.dir, 'profile.json');
  writeFileSync(profile, JSON.stringify({ ...v.input, ...extra }));
  for (const n of nodes) writeFileSync(join(graph, `${String(n[v.names.id])}.yaml`), commentedYaml(n, v));
  return { graph, profile, file: (id) => `graph/${id}.yaml` };
}
