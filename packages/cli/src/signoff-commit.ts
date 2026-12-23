// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The isolated commit of the pending decisions, and the patch of the same change.
// The commit is built from HEAD with a temporary index, so no other staged or unstaged change of the working tree goes into it.
// Steps: read the committed text of each node file, add the entries (the other lines stay as they are, see signoff-text.ts), write each new text as a blob, fill a temporary index from HEAD, set the blobs, write the tree,
// make a signed commit object with `git commit-tree`, and move the branch with `git update-ref` that checks the old value.
// A failure at any step before the update of the branch changes no file and keeps the pending decisions.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  SIGNOFF_FILE_HASHES_KEY,
  COMBINED_TEXT,
  checkState,
  decisionEntry,
  lifecycleInFingerprint,
  lifecycleOf,
  noLifecycleProblem,
  samePerson,
  signoffCommitMessage,
  signoffEntryFields,
  signoffFingerprint,
  signoffReturnField,
  type SignoffCommitResult,
  type SignoffDecision,
  type SignoffStateChange,
} from '@semspec/core';
import type { DecisionGraphRef } from './decisions-api';
import { loadProfile } from './inputs';
import { changedFiles, ensurePrivatePath, gitIdentity, gitText, headCommit, repoRelative, repoTop, reviewEnvironment } from './signoff-git';
import { ReviewError, fileProblem, graphLocation, loadReviewGraph, readPending, updatePending, withPendingLock, type ReviewGraph, type ReviewOptions } from './signoff-review';
import { applyEntryOps, applyFieldOps, nodePath, readRoot, valueAt, type EntryOp, type FieldOp } from './signoff-text';
import { git } from './signoff-verify';

// ---------- the text of a node file ----------

// The new text of a node file: the committed text with the entries of the decisions added and the lifecycle field of the state changes set.
// See signoff-text.ts. It returns the lifecycle changes too, with the state that the committed file holds now.
// It throws a message when a node is not in the file or changed after its decision.
function newText(text: string, rel: string, items: { d: SignoffDecision; g: ReviewGraph }[]): { text: string; states: SignoffStateChange[] } {
  let root: unknown;
  try {
    root = readRoot(text);
  } catch (e) {
    throw new Error(`The committed file "${rel}" is not valid YAML: ${(e as Error).message}`);
  }
  const ops: EntryOp[] = [];
  const fields: FieldOp[] = [];
  const states: SignoffStateChange[] = [];
  for (const { d, g } of items) {
    const path = nodePath(root, g.profile, d.node);
    if (!path) throw new ReviewError(409, `The committed file "${rel}" has no node "${d.node}". Withdraw the decision.`);
    const node = valueAt(root, path);
    const hashes = g.graph[SIGNOFF_FILE_HASHES_KEY] as Record<string, string> | undefined;
    if (d.action === 'state') {
      const to = checkState(g.profile, d.state);
      const noLifecycle = noLifecycleProblem(g.profile, node);
      if (noLifecycle) throw new ReviewError(409, `${noLifecycle} Withdraw the decision.`);
      if (lifecycleInFingerprint(g.profile) && items.some((x) => x.d.node === d.node && x.d.action !== 'state')) throw new ReviewError(409, COMBINED_TEXT);
      if (signoffFingerprint(g.profile, node, hashes) !== d.fingerprint) throw new ReviewError(409, `The node "${d.node}" changed after the decision of ${d.name}. Withdraw the decision and decide again.`);
      const from = lifecycleOf(g.profile, node);
      if (d.from !== undefined && from !== d.from) throw new ReviewError(409, `The node "${d.node}" has the state "${from}" now, and the person saw "${d.from}". Withdraw the decision and decide again.`);
      if (from === to) throw new ReviewError(409, `The node "${d.node}" has the state "${to}" already. Withdraw the decision.`);
      fields.push({ path, field: g.profile.lifecycle.field, value: to });
      states.push({ node: d.node, from, to });
      continue;
    }
    const spec = g.profile.signoff!;
    const entry = decisionEntry(g.profile, node, d, hashes);
    const names = signoffEntryFields(spec);
    ops.push(d.action === 'signoff' ? { path, field: spec.field, entry, replace: { name: d.name, email: d.email }, names } : { path, field: signoffReturnField(spec), entry, names });
  }
  const withEntries = ops.length ? applyEntryOps(text, ops, rel) : text;
  return { text: fields.length ? applyFieldOps(withEntries, fields, rel) : withEntries, states };
}

// ---------- the plan ----------

interface PlanFile {
  rel: string;
  mode: string;
  oldBlob: string;
  oldText: string;
  newText: string;
  // The blob of the new text. writeTree sets it.
  newBlob: string;
}

interface Plan {
  top: string;
  head: string;
  person: { name: string; email: string };
  files: PlanFile[];
  decisions: SignoffDecision[];
  signedOff: string[];
  returned: string[];
  states: SignoffStateChange[];
}

// The repositories of the graphs. A graph with no key `signoff` is left out. A graph in no repository gives a ReviewError.
function groupByRepo(refs: DecisionGraphRef[], options: ReviewOptions): Map<string, DecisionGraphRef[]> {
  const env = reviewEnvironment(options.env);
  const groups = new Map<string, DecisionGraphRef[]>();
  for (const ref of refs) {
    let profile;
    try {
      profile = loadProfile(ref.profilePath);
    } catch (e) {
      throw new ReviewError(409, (e as Error).message);
    }
    if (!profile.signoff) continue;
    const top = repoTop(ref.graphPath, env);
    if (!top) throw new ReviewError(409, `The graph "${ref.id}" is in no git repository, so it takes no sign-off.`);
    groups.set(top, [...(groups.get(top) ?? []), ref]);
  }
  return groups;
}

// Builds the plan of a commit for the pending decisions of the graphs in 1 repository. It returns undefined when none is pending.
function plan(top: string, refs: DecisionGraphRef[], options: ReviewOptions): Plan | undefined {
  const env = reviewEnvironment(options.env);
  const graphs = refs.map((ref) => loadReviewGraph(ref, options));
  const keys = new Set(graphs.map((g) => g.key));
  const decisions = readPending(top, env).filter((d) => keys.has(d.graph));
  if (!decisions.length) return undefined;
  let person;
  try {
    person = gitIdentity(top, env);
  } catch (e) {
    throw new ReviewError(409, (e as Error).message);
  }
  for (const d of decisions) {
    if (!samePerson(d, person)) throw new ReviewError(409, `The pending decision for the node "${d.node}" is by ${d.name} <${d.email}>, and the git identity is ${person.name} <${person.email}>. Withdraw the decision, or set the git identity back.`);
  }
  const head = headCommit(top, env);
  const byFile = new Map<string, { d: SignoffDecision; g: ReviewGraph }[]>();
  for (const g of graphs) {
    const changed = changedFiles(top, g.key, env);
    for (const d of decisions.filter((x) => x.graph === g.key)) {
      const n = g.nodes.get(d.node);
      if (!n) throw new ReviewError(409, `The node "${d.node}" is not in the graph "${g.ref.id}" any more. Withdraw the decision.`);
      const problem = fileProblem(g, n, d.node, changed, env);
      if (problem) throw new ReviewError(409, problem);
      byFile.set(n.rel, [...(byFile.get(n.rel) ?? []), { d, g }]);
    }
  }
  const files: PlanFile[] = [];
  const states: SignoffStateChange[] = [];
  for (const [rel, items] of byFile) {
    const tree = gitText(top, ['ls-tree', head, '--', rel], env).trim();
    const [mode, , oldBlob] = tree.split(/\s+/);
    if (!mode || !oldBlob) throw new ReviewError(409, `The file "${rel}" is not in HEAD.`);
    const oldText = gitText(top, ['cat-file', 'blob', oldBlob], env);
    try {
      const made = newText(oldText, rel, items);
      states.push(...made.states);
      files.push({ rel, mode, oldBlob, oldText, newText: made.text, newBlob: '' });
    } catch (e) {
      throw e instanceof ReviewError ? e : new ReviewError(409, (e as Error).message);
    }
  }
  return {
    top,
    head,
    person,
    files,
    decisions,
    signedOff: decisions.filter((d) => d.action === 'signoff').map((d) => d.node),
    returned: decisions.filter((d) => d.action === 'return').map((d) => d.node),
    states,
  };
}

// Writes the tree of the plan with a temporary index. The index file lies in the git folder, and `cleanup` removes it.
function writeTree(p: Plan, env: NodeJS.ProcessEnv, cleanup: (path: string) => void): string {
  const indexPath = ensurePrivatePath(p.top, `semspec/index-${process.pid}-${randomBytes(4).toString('hex')}`, env);
  cleanup(indexPath);
  const indexEnv = { ...env, GIT_INDEX_FILE: indexPath };
  const blobs = p.files.map((f) => gitText(p.top, ['hash-object', '-w', '--stdin'], env, f.newText).trim());
  gitText(p.top, ['read-tree', p.head], indexEnv);
  p.files.forEach((f, i) => {
    f.newBlob = blobs[i];
    gitText(p.top, ['update-index', '--cacheinfo', f.mode, f.newBlob, f.rel], indexEnv);
  });
  return gitText(p.top, ['write-tree'], indexEnv).trim();
}

// Runs `fn` with the lock of the pending file, and removes the temporary index at the end.
function locked<T>(top: string, env: NodeJS.ProcessEnv, fn: (cleanup: (path: string) => void) => T): T {
  const temporary: string[] = [];
  return withPendingLock(top, env, () => {
    try {
      return fn((path) => void temporary.push(path));
    } finally {
      for (const path of temporary) {
        rmSync(path, { force: true });
        rmSync(`${path}.lock`, { force: true });
      }
    }
  });
}

// ---------- the patch ----------

// The patch of the pending decisions against HEAD, with the entries only. `git apply --cached` applies it to a clean node file.
// The graphs of 1 repository only. It throws a ReviewError when no decision is pending.
export function patchPending(refs: DecisionGraphRef[], options: ReviewOptions = {}): string {
  const env = reviewEnvironment(options.env);
  const found = [...groupByRepo(refs, options)].filter(([top, group]) => readPending(top, env).some((d) => group.some((r) => graphLocation(r, options).key === d.graph)));
  if (!found.length) throw new ReviewError(404, 'There is no pending decision.');
  if (found.length > 1) throw new ReviewError(409, 'The pending decisions are in more than 1 repository, so 1 patch cannot hold them. Use the command with 1 graph at a time.');
  const [top, group] = found[0];
  return locked(top, env, (cleanup) => {
    const p = plan(top, group, options)!;
    const tree = writeTree(p, env, cleanup);
    return gitText(top, ['diff', '--no-ext-diff', '--no-color', '--no-renames', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', p.head, tree, '--', ...p.files.map((f) => f.rel)], env);
  });
}

// ---------- the commit ----------

// Makes the commit of the pending decisions of the graphs of 1 repository.
function commitGroup(top: string, group: DecisionGraphRef[], options: ReviewOptions): SignoffCommitResult | undefined {
  const env = reviewEnvironment(options.env);
  return locked(top, env, (cleanup) => {
    const p = plan(top, group, options);
    if (!p) return undefined;
    const tree = writeTree(p, env, cleanup);
    const message = signoffCommitMessage(p.person, p.signedOff, p.returned, p.states);
    const made = git(top, ['commit-tree', tree, '-p', p.head, '-S', '-m', message], env);
    if (made.status !== 0) throw new ReviewError(409, `git could not make the signed commit: ${made.stderr.trim() || `status ${String(made.status)}`}`);
    const commit = made.stdout.toString('utf8').trim();
    const moved = git(top, ['update-ref', '-m', `review: ${message.split('\n')[0]}`, 'HEAD', commit, p.head], env);
    if (moved.status !== 0) throw new ReviewError(409, `The branch changed while the commit was made, so git did not move it: ${moved.stderr.trim() || `status ${String(moved.status)}`}`);
    // The commit exists. The decisions are done, so the pending file loses them.
    const done = p.decisions;
    updatePending(top, env, (list) => ({ list: list.filter((x) => !done.some((d) => d.graph === x.graph && d.node === x.node && samePerson(d, x))), value: undefined }));
    return { commit, signedOff: p.signedOff, returned: p.returned, ...(p.states.length ? { stateChanged: p.states } : {}), warnings: refreshWorkingTree(p, env) };
  });
}

// Writes the new text into each node file of the working tree, and sets the new blob in the real index, so `git status` shows no change for them.
// A file or an index entry that changed while the commit ran stays as it is, with a warning. No other path changes.
function refreshWorkingTree(p: Plan, env: NodeJS.ProcessEnv): string[] {
  const warnings: string[] = [];
  for (const f of p.files) {
    const path = `${p.top}/${f.rel}`;
    const file = (() => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return undefined;
      }
    })();
    const index = git(p.top, ['ls-files', '--stage', '--', f.rel], env).stdout.toString('utf8').trim().split(/\s+/);
    if (file !== f.oldText || index[1] !== f.oldBlob) {
      warnings.push(`The file "${f.rel}" changed while the commit ran, so Semspec left it as it is. The entries are in the commit. Merge them into the file by hand.`);
      continue;
    }
    try {
      writeFileSync(path, f.newText);
      gitText(p.top, ['update-index', '--cacheinfo', f.mode, f.newBlob, f.rel], env);
    } catch (e) {
      warnings.push(`The commit is made, but the file "${f.rel}" could not be refreshed: ${(e as Error).message.trim()}`);
    }
  }
  return warnings;
}

// Makes 1 signed commit for each repository that holds pending decisions of the graphs. A graph with no key `signoff` is left out.
// It throws a ReviewError when no decision is pending, or at the first failure. A commit that was made before the failure stays.
export function commitPending(refs: DecisionGraphRef[], options: ReviewOptions = {}): SignoffCommitResult[] {
  const results: SignoffCommitResult[] = [];
  for (const [top, group] of groupByRepo(refs, options)) {
    const r = commitGroup(top, group, options);
    if (r) results.push(r);
  }
  if (!results.length) throw new ReviewError(404, 'There is no pending decision.');
  return results;
}
