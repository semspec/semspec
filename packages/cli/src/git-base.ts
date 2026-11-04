// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Reads the graph of a base version for the change report. The base is a git revision of the repository of the graph,
// or a second graph path. Nothing here writes a file. Each git call uses an argument list, never a shell.
import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { baseProblem, validateGraph, type Graph, type Profile } from '@semspec/core';
import { readInput } from './input';
import { comparePaths, excludeMatcher, graphFromFiles, isExcluded, isGraphFile, parseInputText, readGraphFolder } from './yaml';

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const stderr = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n')[0];
    throw new Error(`The command "git ${args[0]}" failed${stderr ? `: ${stderr}` : `: ${(e as Error).message}`}`);
  }
}

const posix = (path: string): string => path.split(sep).join('/');

// Checks the graph that a base reader returns. A problem is a warning, because the base can come from an older profile.
function checked(graph: Graph, profile: Profile, labels: string[], where: string, warnings: string[]): Graph {
  try {
    const found = validateGraph(graph, profile, labels);
    if (found.errors.length) warnings.push(`The base graph "${where}" has ${found.errors.length} problem(s). The first is: ${found.errors[0]}`);
  } catch (e) {
    warnings.push(`The base graph "${where}" cannot be checked: ${(e as Error).message}`);
  }
  return graph;
}

// Reads the graph at a git revision. `graphPath` is the path of the current graph, a folder or a file, in the working tree.
// The same profile and the same exclude patterns apply. A graph that does not exist at the revision is an empty graph, with a warning.
export function readGraphAtRevision(graphPath: string, profile: Profile, exclude: string[], revision: string): { graph: Graph; warnings: string[] } {
  const problem = baseProblem(revision);
  if (problem) throw new Error(problem);
  const absolute = resolve(graphPath);
  const folder = isDirectory(absolute);
  const top = realpathSync(git(folder ? absolute : dirname(absolute), ['rev-parse', '--show-toplevel']).trim());
  const sha = git(top, ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`]).trim();
  const rel = posix(relative(top, realpathSync(absolute)));
  if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) throw new Error(`The graph "${graphPath}" is outside its git repository.`);
  const where = `${revision}:${rel || '.'}`;
  const warnings: string[] = [];
  const missing = (): { graph: Graph; warnings: string[] } => ({ graph: { [profile.source.nodes]: [] }, warnings: [`The graph "${rel || '.'}" does not exist at the revision "${revision}". The base is an empty graph.`] });
  const listed = git(top, ['ls-tree', '-r', '-z', '--name-only', sha, ...(rel ? ['--', rel] : [])]).split('\u0000').filter(Boolean);
  if (!folder) {
    if (!listed.includes(rel)) return missing();
    const graph = parseInputText(git(top, ['show', `${sha}:${rel}`]), where, 'base graph') as Graph;
    return { graph: checked(graph, profile, [], where, warnings), warnings };
  }
  const markdown = profile.source.markdown !== undefined;
  const skip = exclude.map(excludeMatcher);
  const inside = listed
    .map((file) => (rel ? file.slice(rel.length + 1) : file))
    .filter((inner) => isGraphFile(basename(inner), markdown) && !isExcluded(inner, skip))
    .sort(comparePaths);
  if (!listed.length) return missing();
  const files = inside.map((inner) => ({ rel: inner, path: `${revision}:${rel ? `${rel}/` : ''}${inner}`, text: () => git(top, ['show', `${sha}:${rel ? `${rel}/` : ''}${inner}`]) }));
  const built = graphFromFiles(files, profile);
  warnings.push(...built.warnings);
  return { graph: checked(built.graph, profile, built.labels, where, warnings), warnings };
}

// Reads the graph at a second path. The same profile and the same exclude patterns apply.
export function readGraphAtPath(path: string, profile: Profile, exclude: string[]): { graph: Graph; warnings: string[] } {
  const warnings: string[] = [];
  if (isDirectory(path)) {
    const folder = readGraphFolder(path, profile, exclude);
    warnings.push(...folder.warnings);
    return { graph: checked(folder.graph, profile, folder.labels, path, warnings), warnings };
  }
  if (exclude.length) warnings.push('The option --exclude has no effect because the base graph is a file, not a folder.');
  return { graph: checked(readInput(path, 'base graph') as Graph, profile, [], path, warnings), warnings };
}

// The branches and the tags of the repository of a graph path, for the choice of a base in the page.
export function listRefs(graphPath: string): { branches: string[]; tags: string[] } {
  const absolute = resolve(graphPath);
  const cwd = isDirectory(absolute) ? absolute : dirname(absolute);
  const names = (prefix: string): string[] => git(cwd, ['for-each-ref', '--format=%(refname:short)', prefix]).split('\n').map((l) => l.trim()).filter(Boolean);
  return { branches: names('refs/heads'), tags: names('refs/tags') };
}
