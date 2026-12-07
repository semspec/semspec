// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The changes of a node since the commit of each out-of-date sign-off. The review card shows them.
// The commit of an entry is the commit that added it, found as in the check of the sign-offs (see signoff-verify.ts).
// The changes are those of the Changes mode: the graph at that commit against the graph of the working tree.
// The lists of the sign-offs and of the returns are not part of the changes.
import { graphDiff, nodeKind, nodeSignoff, signoffReturnField, takesSignoff, SIGNOFF_FILE_HASHES_KEY, type ConditionChange, type FieldChange, type SignoffSincePayload } from '@semspec/core';
import type { DecisionGraphRef } from './decisions-api';
import { readGraphAtRevision } from './git-base';
import { ReviewError, loadReviewGraph, type ReviewOptions } from './signoff-review';
import { reviewEnvironment } from './signoff-git';
import { addingCommits, type Pending } from './signoff-verify';

// The changes of the node since each out-of-date entry. A node with no out-of-date entry has none.
// It throws a ReviewError for an unknown node or a kind that takes no sign-off.
export function signoffSince(ref: DecisionGraphRef, nodeId: string, options: ReviewOptions = {}): SignoffSincePayload {
  const env = reviewEnvironment(options.env);
  const g = loadReviewGraph(ref, options);
  const n = g.nodes.get(nodeId);
  if (!n) throw new ReviewError(404, `Unknown node "${nodeId}" in the graph "${ref.id}".`);
  const kind = nodeKind(g.profile, n.node);
  if (!takesSignoff(g.profile, kind)) throw new ReviewError(400, `The kind "${kind}" of the node "${nodeId}" takes no sign-off.`);
  const state = nodeSignoff(g.profile, n.node, g.graph[SIGNOFF_FILE_HASHES_KEY] as Record<string, string> | undefined);
  const outdated = (state?.entries ?? []).filter((e) => e.state === 'outdated');
  const pending: Pending[] = outdated.map((e) => ({ node: nodeId, entry: { name: e.name, email: e.email, date: e.date, fingerprint: e.fingerprint } }));
  if (pending.length) addingCommits(g.top, n.rel, new Map([[nodeId, pending]]), g.profile, env);
  const own = new Set([g.profile.signoff!.field, signoffReturnField(g.profile.signoff!)]);
  const byCommit = new Map<string, { fields: FieldChange[]; conditions: ConditionChange[] } | string>();
  const changesAt = (commit: string): { fields: FieldChange[]; conditions: ConditionChange[] } | string => {
    const hit = byCommit.get(commit);
    if (hit !== undefined) return hit;
    let found: { fields: FieldChange[]; conditions: ConditionChange[] } | string;
    try {
      const base = readGraphAtRevision(ref.graphPath, g.profile, ref.exclude, commit);
      const diff = graphDiff(base.graph, g.graph, g.profile);
      found = { fields: (diff.fields[nodeId] ?? []).filter((f) => !own.has(f.field)), conditions: diff.conditions[nodeId] ?? [] };
    } catch (e) {
      found = `The graph at the commit of the sign-off cannot be read: ${(e as Error).message}`;
    }
    byCommit.set(commit, found);
    return found;
  };
  const entries = pending.map((p) => {
    const person = { name: p.entry.name, email: p.entry.email, date: p.entry.date, fingerprint: p.entry.fingerprint };
    if (!p.commit) return { ...person, fields: [], conditions: [], problem: 'No commit holds this sign-off yet, so the changes since it are not known.' };
    const found = changesAt(p.commit);
    return typeof found === 'string' ? { ...person, commit: p.commit, fields: [], conditions: [], problem: found } : { ...person, commit: p.commit, ...found };
  });
  return { graph: ref.id, node: nodeId, entries };
}
