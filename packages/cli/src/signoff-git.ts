// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The git calls of the review: the person, the repository, the pending file path and the state of the node files.
// Each call uses an argument list and `--`, never a shell. It clears the repository variables of git from its settings.
import { mkdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { git, gitEnvironment } from './signoff-verify';

// The settings of a git call. A test passes its own base.
export const reviewEnvironment = (base?: NodeJS.ProcessEnv): NodeJS.ProcessEnv => gitEnvironment(base ?? process.env);

export const posix = (path: string): string => path.split(sep).join('/');

// Runs git and returns its output as text. It throws an error with the text of git when git fails.
export function gitText(cwd: string, args: string[], env: NodeJS.ProcessEnv, input?: string): string {
  const r = git(cwd, args, env, input);
  if (r.status !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} failed with the status ${String(r.status)}.`);
  return r.stdout.toString('utf8');
}

// The folder to run git in for a graph path: the folder itself, or the folder of a graph file.
export function graphFolder(graphPath: string): string {
  try {
    return statSync(graphPath).isDirectory() ? graphPath : dirname(graphPath);
  } catch {
    return dirname(graphPath);
  }
}

// The top folder of the repository of a path, with no symbolic link. It returns undefined when the path is in no repository.
export function repoTop(graphPath: string, env: NodeJS.ProcessEnv): string | undefined {
  const r = git(graphFolder(resolve(graphPath)), ['rev-parse', '--show-toplevel'], env);
  if (r.status !== 0) return undefined;
  try {
    return realpathSync(r.stdout.toString('utf8').trim());
  } catch {
    return undefined;
  }
}

// The git identity of the repository: `user.name` and `user.email`. It throws a message that says what to set.
export function gitIdentity(top: string, env: NodeJS.ProcessEnv): { name: string; email: string } {
  const read = (key: string): string => {
    const r = git(top, ['config', '--get', key], env);
    return r.status === 0 ? r.stdout.toString('utf8').trim() : '';
  };
  const name = read('user.name');
  const email = read('user.email');
  const missing = [...(name ? [] : ['user.name']), ...(email ? [] : ['user.email'])];
  if (missing.length) throw new Error(`Git has no identity for this repository: ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not set. Run "git config user.name <your name>" and "git config user.email <your email>". A sign-off needs the identity of the person who signs.`);
  return { name, email };
}

// The absolute path of a private file of the git folder of this worktree, for example `semspec/signoff-pending.json`.
export function gitPrivatePath(top: string, name: string, env: NodeJS.ProcessEnv): string {
  const out = gitText(top, ['rev-parse', '--git-path', name], env).trim();
  return resolve(top, out);
}

// Makes the folder of a private file of the git folder, and returns the path of the file.
export function ensurePrivatePath(top: string, name: string, env: NodeJS.ProcessEnv): string {
  const path = gitPrivatePath(top, name, env);
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

// The commit that HEAD names. It throws a message for a repository with no commit.
export function headCommit(top: string, env: NodeJS.ProcessEnv): string {
  const r = git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], env);
  if (r.status !== 0) throw new Error('The repository has no commit yet. Commit the graph first, because a review commit builds on HEAD.');
  return r.stdout.toString('utf8').trim();
}

// The path of a file relative to the top of the repository, with `/` as separator. It follows symbolic links, so macOS paths match.
export function repoRelative(top: string, file: string): string {
  let real = resolve(file);
  try {
    real = realpathSync(real);
  } catch {
    // A file that does not exist keeps its path.
  }
  const rel = posix(relative(top, real));
  return rel === '' ? '.' : rel;
}

export const isInside = (rel: string): boolean => rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel);

// The files below a path that have a change against HEAD in the index or in the working tree, or that git does not track.
// The paths are relative to the top of the repository. `rel` is the path of the graph, relative to the top.
export function changedFiles(top: string, rel: string, env: NodeJS.ProcessEnv): Set<string> {
  const out = gitText(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', rel], env);
  const found = new Set<string>();
  for (const item of out.split('\u0000')) if (item.length > 3) found.add(item.slice(3));
  return found;
}

// True when HEAD holds the file.
export const inHead = (top: string, rel: string, env: NodeJS.ProcessEnv): boolean => git(top, ['cat-file', '-e', `HEAD:${rel}`], env).status === 0;
