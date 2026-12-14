// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The gates of the check command: the gaps of a graph that its profile marks as failing.
import { gapLists, type GraphIndex } from './agent.js';
import { diagramFindings, machineFindingDetail, machineFindings, stepFindingDetail } from './diagrams.js';
import { ruleFindings, type RuleFinding } from './rules.js';
import { signoffPerson } from './signoff.js';

// The detail of a finding of a rule. It has 6 parts in a fixed order, so 2 findings of 1 rule on 1 node differ in some part:
// the edge (kind, source, target), the field, the kind of the violation and the entry or reference that breaks the rule.
const ruleDetail = (f: RuleFinding): string[] => [f.edge?.kind ?? '', f.edge?.source ?? '', f.edge?.target ?? '', f.field ?? '', f.violation, f.entry ?? ''];

export interface GateFinding {
  // A built-in gate kind, or the id of a rule.
  gate: string;
  graph: string;
  node: string;
  message: string;
  // The parts that tell the findings of 1 gate kind on 1 node apart, with no title and no line number. The list can be empty.
  detail: string[];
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
    const add = (gate: string, node: string, message: string, detail: string[] = []) => fail.has(gate) && found.push({ gate, graph: g.id, node, message, detail });
    lists.status.filter((n) => n.tone === 'bad').forEach((n) => add('bad-status', n.id, `The status is "${n.status}", which has the tone bad.`, [n.status]));
    lists.uncheckedParts.forEach((n) => add('no-check', n.id, `The ${n.kind} "${n.title}" has no check.`));
    lists.withoutSource.forEach((n) => add('no-source', n.id, `The ${n.kind} "${n.title}" has no source.`));
    lists.unplaced.forEach((n) => add('unplaced', n.id, `The ${n.kind} "${n.title}" is not placed in the hierarchy.`));
    lists.unresolvedLinks.forEach((u) => add('unresolved-link', u.from, `The edge "${u.edge}" names the node "${u.to}", which is not in the graph.`, [u.edge, u.to]));
    lists.brokenCrossLinks.forEach((c) => add('broken-cross-link', c.from, `The cross link "${c.field}" names the node "${c.to}", which is not in the graph "${c.graph}".`, [c.field, c.graph, c.to]));
    lists.missingDeliverables.forEach((d) => add('missing-deliverable', d.node, d.message, [d.deliverable, d.item]));
    for (const n of g.index.model.nodes) {
      if (!n.signoff) continue;
      if (!n.signoff.entries.length) add('no-signoff', n.id, `The ${n.kind} "${n.title}" has no sign-off.`);
      // The person and the date tell 2 out-of-date entries of 1 node apart.
      for (const e of n.signoff.entries) if (e.state === 'outdated') add('outdated-signoff', n.id, `The sign-off of ${signoffPerson(e)} is out of date. The ${n.kind} "${n.title}" changed after the sign-off.`, [e.email, e.name, e.date]);
    }
    if (fail.has('bad-step')) diagramFindings(g.index).forEach((d) => add('bad-step', d.node, d.message, stepFindingDetail(d)));
    if (fail.has('bad-transition')) machineFindings(g.index).forEach((d) => add('bad-transition', d.node, d.message, machineFindingDetail(d)));
    ruleFindings(g.index.model).forEach((f) => add(f.rule, f.node, f.message, ruleDetail(f)));
  }
  return found;
}

// Returns 1 finding for each finding of a rule that `gates.fail` does not list. The check command shows it as a warning.
export function ruleWarnings(graphs: GraphIndex[]): GateFinding[] {
  const found: GateFinding[] = [];
  for (const g of graphs) {
    const fail = new Set(g.index.profile.gates?.fail ?? []);
    ruleFindings(g.index.model).filter((f) => !fail.has(f.rule)).forEach((f) => found.push({ gate: f.rule, graph: g.id, node: f.node, message: f.message, detail: ruleDetail(f) }));
  }
  return found;
}
