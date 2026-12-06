// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The gates of the check command: the gaps of a graph that its profile marks as failing.
import { gapLists, type GraphIndex } from './agent.js';
import { ruleFindings } from './rules.js';
import { signoffPerson } from './signoff.js';

export interface GateFinding {
  // A built-in gate kind, or the id of a rule.
  gate: string;
  graph: string;
  node: string;
  message: string;
}

// Returns 1 finding for each gap whose kind the profile of the graph lists in `gates.fail`.
// A rule id is a gate kind: a finding of a rule in `gates.fail` is a gate finding too.
// A graph with no `gates` has no finding.
export function gateFindings(graphs: GraphIndex[]): GateFinding[] {
  const found: GateFinding[] = [];
  for (const g of graphs) {
    const fail = new Set(g.index.profile.gates?.fail ?? []);
    if (!fail.size) continue;
    const lists = gapLists(graphs, g, new Set(g.index.model.nodes.map((n) => n.id)));
    const add = (gate: string, node: string, message: string) => fail.has(gate) && found.push({ gate, graph: g.id, node, message });
    lists.status.filter((n) => n.tone === 'bad').forEach((n) => add('bad-status', n.id, `The status is "${n.status}", which has the tone bad.`));
    lists.uncheckedParts.forEach((n) => add('no-check', n.id, `The ${n.kind} "${n.title}" has no check.`));
    lists.withoutSource.forEach((n) => add('no-source', n.id, `The ${n.kind} "${n.title}" has no source.`));
    lists.unplaced.forEach((n) => add('unplaced', n.id, `The ${n.kind} "${n.title}" is not placed in the hierarchy.`));
    lists.unresolvedLinks.forEach((u) => add('unresolved-link', u.from, `The edge "${u.edge}" names the node "${u.to}", which is not in the graph.`));
    lists.brokenCrossLinks.forEach((c) => add('broken-cross-link', c.from, `The cross link "${c.field}" names the node "${c.to}", which is not in the graph "${c.graph}".`));
    lists.missingDeliverables.forEach((d) => add('missing-deliverable', d.node, d.message));
    for (const n of g.index.model.nodes) {
      if (!n.signoff) continue;
      if (!n.signoff.entries.length) add('no-signoff', n.id, `The ${n.kind} "${n.title}" has no sign-off.`);
      for (const e of n.signoff.entries) if (e.state === 'outdated') add('outdated-signoff', n.id, `The sign-off of ${signoffPerson(e)} is out of date. The ${n.kind} "${n.title}" changed after the sign-off.`);
    }
    ruleFindings(g.index.model).forEach((f) => add(f.rule, f.node, f.message));
  }
  return found;
}

// Returns 1 finding for each finding of a rule that `gates.fail` does not list. The check command shows it as a warning.
export function ruleWarnings(graphs: GraphIndex[]): GateFinding[] {
  const found: GateFinding[] = [];
  for (const g of graphs) {
    const fail = new Set(g.index.profile.gates?.fail ?? []);
    ruleFindings(g.index.model).filter((f) => !fail.has(f.rule)).forEach((f) => found.push({ gate: f.rule, graph: g.id, node: f.node, message: f.message }));
  }
  return found;
}
