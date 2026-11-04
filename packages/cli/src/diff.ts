// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The command `semspec diff`: reports what the current graph adds, changes and removes against a base version, as Markdown or as JSON.
// The base is a git revision (--base) or a second graph path (--base-graph). The command writes no file.
// The MCP tool diff gives the same answer for a revision.
import { diffGraphs, diffMarkdownAll, type DiffResult, type Graph, type Profile } from '@semspec/core';
import { UsageError } from './check';
import { readGraphAtPath, readGraphAtRevision } from './git-base';
import { loadInputs } from './inputs';
import { loadWorkspace } from './workspace';

export interface DiffArgs {
  flags: Record<string, string>;
  exclude: string[];
  json: boolean;
}

const VALUE_FLAGS = ['graph', 'profile', 'workspace', 'in', 'exclude', 'base', 'base-graph'];

// Reads the arguments after the command name. It throws a UsageError for a wrong use.
export function parseDiffArgs(argv: string[]): DiffArgs {
  const args: DiffArgs = { flags: {}, exclude: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a.startsWith('--')) {
      const name = a.slice(2);
      if (!VALUE_FLAGS.includes(name)) throw new UsageError(`Unknown option "${a}".`);
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`The option ${a} needs a value.`);
      args.flags[name] = value;
      if (name === 'exclude') args.exclude.push(value);
    } else throw new UsageError(`Unexpected argument "${a}".`);
  }
  const { flags } = args;
  if (flags.workspace !== undefined ? flags.graph !== undefined || flags.profile !== undefined || args.exclude.length : !flags.graph || !flags.profile) {
    throw new UsageError('Use --workspace alone, or use --graph and --profile.');
  }
  if (flags.in !== undefined && flags.workspace === undefined) throw new UsageError('The option --in needs --workspace.');
  if ((flags.base === undefined) === (flags['base-graph'] === undefined)) throw new UsageError('Give the base with --base <revision>, or with --base-graph <path>. Not both.');
  if (flags['base-graph'] !== undefined && flags.workspace !== undefined && flags.in === undefined) throw new UsageError('With --workspace, the option --base-graph needs --in.');
  return args;
}

export interface DiffReport {
  graph: string;
  label: string;
  result: DiffResult;
}

interface Source {
  id: string;
  label: string;
  graph: Graph;
  profile: Profile;
  graphPath: string;
  exclude: string[];
}

// Reads the current graph or graphs. A graph that has evidence keeps its derived status.
function sourcesOf(args: DiffArgs): { sources: Source[]; warnings: string[] } {
  const { flags } = args;
  if (flags.workspace === undefined) {
    const loaded = loadInputs(flags.graph, flags.profile, args.exclude, { evidenceErrors: 'warn' });
    return { sources: [{ id: 'graph', label: loaded.profile.project, graph: loaded.graph, profile: loaded.profile, graphPath: flags.graph, exclude: args.exclude }], warnings: loaded.warnings };
  }
  const { data, sources, warnings } = loadWorkspace(flags.workspace, { evidenceErrors: 'warn' });
  const chosen = flags.in === undefined ? data.graphs : data.graphs.filter((g) => g.id === flags.in);
  if (!chosen.length) throw new Error(`Unknown graph "${flags.in}". The graphs are: ${data.graphs.map((g) => g.id).join(', ')}.`);
  return { sources: chosen.map((g) => ({ id: g.id, label: g.label, ...sources.get(g.id)! })), warnings };
}

// Builds the reports. It throws an error with a message for the user.
export function diffInputs(args: DiffArgs): { reports: DiffReport[]; base: string; warnings: string[] } {
  const { flags } = args;
  const { sources, warnings } = sourcesOf(args);
  const base = flags.base ?? flags['base-graph'];
  const reports = sources.map((s) => {
    const found = flags.base !== undefined ? readGraphAtRevision(s.graphPath, s.profile, s.exclude, flags.base) : readGraphAtPath(flags['base-graph'], s.profile, s.exclude);
    warnings.push(...found.warnings.map((w) => (sources.length > 1 ? `Graph "${s.id}": ${w}` : w)));
    return { graph: s.id, label: s.label, result: diffGraphs(found.graph, s.graph, s.profile) };
  });
  return { reports, base, warnings };
}

export const formatDiff = (reports: DiffReport[], base: string, json: boolean): string =>
  json ? JSON.stringify({ base, graphs: reports.map((r) => ({ graph: r.graph, label: r.label, ...r.result })) }) : diffMarkdownAll(reports.map((r) => ({ id: r.graph, label: r.label, result: r.result }))).trimEnd();
