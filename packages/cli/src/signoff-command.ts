// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The command `semspec signoff`: it commits the pending decisions of a review, writes them as a patch, or lists them.
// The command makes no decision. Only serve takes a decision, from a page on the same machine.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { SignoffCommitResult, SignoffPayload } from '@semspec/core';
import { UsageError } from './check';
import type { DecisionGraphRef } from './decisions-api';
import { commitPending, patchPending } from './signoff-commit';
import { listReview } from './signoff-review';

export interface SignoffArgs {
  graph?: string;
  profile?: string;
  workspace?: string;
  exclude: string[];
  mode: 'commit' | 'patch' | 'list';
  out?: string;
}

// Reads the arguments after `signoff`. A wrong use throws a UsageError.
export function parseSignoffArgs(args: string[]): SignoffArgs {
  const modes: SignoffArgs['mode'][] = [];
  const out: Omit<SignoffArgs, 'mode'> = { exclude: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--commit' || a === '--patch' || a === '--list') modes.push(a.slice(2) as SignoffArgs['mode']);
    else if (a === '--graph' || a === '--profile' || a === '--workspace' || a === '--exclude' || a === '--out') {
      const value = args[++i];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`The option ${a} needs a value.`);
      if (a === '--exclude') out.exclude.push(value);
      else out[a.slice(2) as 'graph' | 'profile' | 'workspace' | 'out'] = value;
    } else throw new UsageError(a.startsWith('--') ? `Unknown option "${a}".` : `Unexpected argument "${a}".`);
  }
  if (modes.length !== 1) throw new UsageError('Use exactly 1 of the options --commit, --patch and --list.');
  if (out.out !== undefined && modes[0] !== 'patch') throw new UsageError('The option --out goes with --patch only.');
  if (out.workspace !== undefined) {
    if (out.graph !== undefined || out.profile !== undefined || out.exclude.length) throw new UsageError('The option --workspace cannot combine with --graph, --profile or --exclude.');
  } else if (!out.graph || !out.profile) throw new UsageError('The options --graph and --profile are required, or the option --workspace.');
  return { ...out, mode: modes[0] };
}

const ACTION_TEXT = { signoff: 'sign off', return: 'return for revision', state: 'set the state' };

// The lines of the pending decisions.
export function formatPending(payload: SignoffPayload): string[] {
  const lines: string[] = [];
  for (const g of payload.graphs) {
    if (g.error) lines.push(`${g.id}: ${g.error.replace(/\s*\n\s*/g, ' ')}`);
    for (const p of g.pending) lines.push(`${g.id}: ${p.node}: ${ACTION_TEXT[p.action]}${p.state !== undefined ? ` to "${p.state}"` : ''} by ${p.name} <${p.email}> at ${p.time}${p.comment ? `: ${p.comment.replace(/\s+/g, ' ')}` : ''}${p.problem ? ` (it cannot be committed now: ${p.problem})` : ''}`);
  }
  return lines.length ? lines : ['There is no pending decision.'];
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The line of a commit.
export const formatCommit = (r: SignoffCommitResult): string =>
  `Committed ${r.commit.slice(0, 7)}: ${count(r.signedOff.length, 'node signed off', 'nodes signed off')}, ${count(r.returned.length, 'node returned for revision', 'nodes returned for revision')}${r.stateChanged?.length ? `, ${count(r.stateChanged.length, 'node with a new state', 'nodes with a new state')}` : ''}.`;

// Runs the command on the graphs. It returns the lines to print, and the text of a patch when it is not written to a file.
export function runSignoff(args: SignoffArgs, refs: DecisionGraphRef[]): { lines: string[]; patch?: string } {
  if (args.mode === 'list') return { lines: formatPending(listReview(refs)) };
  if (args.mode === 'commit') {
    const lines: string[] = [];
    for (const r of commitPending(refs)) {
      lines.push(formatCommit(r));
      r.warnings.forEach((w) => lines.push(`warning: ${w}`));
    }
    return { lines };
  }
  const patch = patchPending(refs);
  if (args.out === undefined) return { lines: [], patch };
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(args.out, patch);
  return { lines: [`wrote ${args.out}`] };
}
