// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The rules of a profile. A rule checks the model with 1 generic rule type. A rule type knows no kind, no edge and no
// field. The rule names them. The rules read the model, so they see what the explorer sees.
//
// To add a rule type, add a type to `types.ts`, a function to `CHECKS` here and a branch to the schema. The selector,
// the findings and the gate need no change.
import { propsKey } from './edges.js';
import { GATE_KINDS, RULE_TYPES } from './types.js';
import { getPath } from './profile.js';
import type { CountRule, EqualRule, Model, NoOutRule, OneOfRule, Profile, ReachableRule, Rule, RuleField, RuleSelect, SameOwnerRule, TargetKindRule, VEdge, VNode } from './types.js';

export interface RuleFinding {
  // The id of the rule.
  rule: string;
  // The node that breaks the rule. A rule of the type `count` names the owner node.
  node: string;
  message: string;
  // The edge that breaks the rule.
  edge?: { kind: string; source: string; target: string };
  // The field that breaks the rule.
  field?: string;
  // The kind of the violation, for example `unreachable`. It tells apart 2 findings of 1 rule on 1 node. It holds no title.
  violation: string;
  // The entry or the reference that breaks the rule, when a node can hold several of them in 1 field.
  entry?: string;
}

interface Ctx {
  model: Model;
  byId: Map<string, VNode>;
  out: Map<string, VEdge[]>;
  owners: Map<string, VNode | null>;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const filled = (v: unknown): boolean => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
const quote = (items: string[]) => items.map((x) => `"${x}"`).join(', ');

function context(model: Model): Ctx {
  const out = new Map<string, VEdge[]>();
  for (const e of model.edges) out.set(e.s, [...(out.get(e.s) ?? []), e]);
  return { model, byId: new Map(model.nodes.map((n) => [n.id, n])), out, owners: new Map() };
}

// The owner of a node: the nearest node above it of the kind `kind`. The search follows the parent fields of
// the profile (the field `up` of the node), as the scope does. It goes level by level, so the nearest node wins.
// Of 2 nodes at the same distance, the first in the order of the parent fields wins.
function ownerIn(c: Ctx, id: string, kind: string): VNode | undefined {
  const key = `${id}\u0000${kind}`;
  const known = c.owners.get(key);
  if (known !== undefined) return known ?? undefined;
  const seen = new Set([id]);
  let level = [id];
  let found: VNode | undefined;
  while (level.length && !found) {
    const next: string[] = [];
    for (const x of level) {
      for (const up of c.byId.get(x)?.up ?? []) {
        if (seen.has(up)) continue;
        seen.add(up);
        const n = c.byId.get(up);
        if (!n) continue;
        if (n.kind === kind) {
          found = n;
          break;
        }
        next.push(up);
      }
      if (found) break;
    }
    level = next;
  }
  c.owners.set(key, found ?? null);
  return found;
}

// The id of the owner of the node `id`: the nearest node above it of the kind `kind`. A node with no such node has none.
export function ownerOf(model: Model, id: string, kind: string): string | undefined {
  return ownerIn(context(model), id, kind)?.id;
}

// True when the node holds the value in the field, as text or in a list. A number or a boolean matches its text.
function holds(n: VNode, f: RuleField): boolean {
  const v = getPath(n.d, f.name);
  const same = (x: unknown) => x !== null && x !== undefined && typeof x !== 'object' && String(x) === String(f.value);
  return Array.isArray(v) ? v.some(same) : same(v);
}

function selected(c: Ctx, s: RuleSelect): VNode[] {
  return c.model.nodes.filter((n) => n.kind === s.kind && (!s.field || holds(n, s.field)) && (s.lifecycle === undefined || n.lifecycle === s.lifecycle) && (s.owner === undefined || ownerIn(c, n.id, s.owner) !== undefined));
}

// The nodes that the selector picks. A node of the kind in `select.kind` is picked when it holds the field value,
// is in the lifecycle state and has an owner of the kind in `select.owner`, for each part that the selector has.
export function selectNodes(model: Model, select: RuleSelect): VNode[] {
  return selected(context(model), select);
}

const what = (kind: string, where?: RuleField) => `node(s) of the kind "${kind}"${where ? ` with ${where.name} ${String(where.value)}` : ''}`;
const edgeOf = (e: VEdge) => ({ kind: e.k, source: e.s, target: e.t });
const edgeText = (e: VEdge) => `the edge "${e.k}" from "${e.s}" to "${e.t}"`;
const ownerName = (n: VNode | undefined) => (n ? `"${n.id}"` : 'none');

function rangeText(r: CountRule): string {
  if (r.exactly !== undefined) return `exactly ${r.exactly}`;
  if (r.min !== undefined && r.max !== undefined) return `from ${r.min} to ${r.max}`;
  return r.min !== undefined ? `at least ${r.min}` : `at most ${r.max}`;
}

type Check<R extends Rule> = (c: Ctx, r: R, add: (f: Omit<RuleFinding, 'rule' | 'message'> & { detail: string }) => void) => void;

const count: Check<CountRule> = (c, r, add) => {
  const owners = r.select.owner!;
  const counts = new Map<string, number>();
  for (const n of selected(c, r.select)) {
    if (r.where && !holds(n, r.where)) continue;
    const o = ownerIn(c, n.id, owners)!;
    counts.set(o.id, (counts.get(o.id) ?? 0) + 1);
  }
  for (const o of c.model.nodes.filter((n) => n.kind === owners)) {
    const have = counts.get(o.id) ?? 0;
    const ok = r.exactly !== undefined ? have === r.exactly : (r.min === undefined || have >= r.min) && (r.max === undefined || have <= r.max);
    if (!ok) add({ node: o.id, violation: 'count', detail: `The ${owners} "${o.id}" has ${have} ${what(r.select.kind, r.where)} below it. It needs ${rangeText(r)}.` });
  }
};

const reachable: Check<ReachableRule> = (c, r, add) => {
  const ownerKind = r.select.owner!;
  const nodes = selected(c, r.select);
  const reached = new Map<string, Set<string>>();
  const from = (owner: string): Set<string> => {
    const known = reached.get(owner);
    if (known) return known;
    const seen = new Set<string>();
    const todo = nodes.filter((n) => ownerIn(c, n.id, ownerKind)?.id === owner && holds(n, r.start)).map((n) => n.id);
    todo.forEach((id) => seen.add(id));
    while (todo.length) {
      for (const e of c.out.get(todo.pop()!) ?? []) {
        if (r.edges.includes(e.k) && !seen.has(e.t)) {
          seen.add(e.t);
          todo.push(e.t);
        }
      }
    }
    reached.set(owner, seen);
    return seen;
  };
  for (const n of nodes) {
    const owner = ownerIn(c, n.id, ownerKind)!;
    if (!from(owner.id).has(n.id)) add({ node: n.id, violation: 'unreachable', detail: `The node "${n.id}" is not reachable from a node with ${r.start.name} ${String(r.start.value)} below the ${ownerKind} "${owner.id}" along the edges ${quote(r.edges)}.` });
  }
};

const noOut: Check<NoOutRule> = (c, r, add) => {
  for (const n of selected(c, r.select)) {
    if (r.where && !holds(n, r.where)) continue;
    for (const e of c.out.get(n.id) ?? []) if (r.edges.includes(e.k)) add({ node: n.id, edge: edgeOf(e), violation: 'outgoing', detail: `The node "${n.id}" has the outgoing edge "${e.k}" to "${e.t}". It needs no outgoing edge of the kinds ${quote(r.edges)}.` });
  }
};

const sameOwner: Check<SameOwnerRule> = (c, r, add) => {
  const kind = r.select.owner!;
  for (const n of selected(c, r.select)) {
    const mine = ownerIn(c, n.id, kind);
    for (const e of (c.out.get(n.id) ?? []).filter((x) => x.k === r.edge)) {
      const other = c.byId.get(e.t);
      const theirs = other && ownerIn(c, other.id, kind);
      if (!other || theirs?.id !== mine?.id) add({ node: n.id, edge: edgeOf(e), violation: 'owner', detail: `The edge "${e.k}" from "${e.s}" to "${e.t}" joins nodes with different owners of the kind "${kind}": ${ownerName(mine)} and ${ownerName(theirs || undefined)}.` });
      const named = e.p?.[r.property ?? ''];
      if (named === undefined) continue;
      if (typeof named !== 'string') {
        add({ node: n.id, edge: edgeOf(e), field: r.property, violation: 'not-id', entry: JSON.stringify(named), detail: `The property "${r.property}" of ${edgeText(e)} has a value that is not a node id.` });
        continue;
      }
      const node = c.byId.get(named);
      const third = node && ownerIn(c, node.id, kind);
      if (!node) add({ node: n.id, edge: edgeOf(e), field: r.property, violation: 'not-node', entry: named, detail: `The property "${r.property}" of ${edgeText(e)} names "${named}", which is not a node.` });
      else if (third?.id !== mine?.id) add({ node: n.id, edge: edgeOf(e), field: r.property, violation: 'property-owner', entry: named, detail: `The property "${r.property}" of ${edgeText(e)} names the node "${named}" with the owner ${ownerName(third || undefined)}. The edge starts at a node with the owner ${ownerName(mine)}.` });
    }
  }
};

// The entries of a field as a list. A field with no value has no entry. A value that is not a list is 1 entry.
const entriesOf = (n: VNode, field: string): unknown[] => {
  const v = getPath(n.d, field);
  return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
};

const equal: Check<EqualRule> = (c, r, add) => {
  const table = (n: VNode) => {
    const m = new Map<string, unknown>();
    for (const entry of entriesOf(n, r.field)) {
      const id = r.key !== undefined && isObject(entry) && entry[r.key] !== undefined ? String(entry[r.key]) : isObject(entry) || Array.isArray(entry) ? propsKey(entry as Record<string, unknown>) : String(entry);
      if (m.has(id)) twice.get(n.id)!.add(id);
      else m.set(id, entry);
    }
    return m;
  };
  // The identities that a node holds in 2 entries. The result would depend on the order of the entries, so each is a finding.
  const twice = new Map(c.model.nodes.map((n) => [n.id, new Set<string>()]));
  const reported = new Set<string>();
  for (const n of selected(c, r.select)) {
    for (const e of (c.out.get(n.id) ?? []).filter((x) => x.k === r.edge)) {
      const other = c.byId.get(e.t);
      if (!other) continue;
      const a = table(n);
      const b = table(other);
      const repeated = [n, other].filter((x) => twice.get(x.id)!.size && !reported.has(x.id));
      for (const x of repeated) {
        reported.add(x.id);
        add({ node: x.id, edge: edgeOf(e), field: r.field, violation: 'repeated', entry: JSON.stringify([...twice.get(x.id)!].sort()), detail: `The field "${r.field}" of the node "${x.id}" holds more than 1 entry with the identity ${quote([...twice.get(x.id)!])}.` });
      }
      if (twice.get(n.id)!.size || twice.get(other.id)!.size) continue;
      const onlyA = [...a.keys()].filter((k) => !b.has(k));
      const onlyB = [...b.keys()].filter((k) => !a.has(k));
      const differ = [...a.keys()].filter((k) => b.has(k) && propsKey(a.get(k) as Record<string, unknown>) !== propsKey(b.get(k) as Record<string, unknown>));
      if (!onlyA.length && !onlyB.length && !differ.length) continue;
      const parts = [onlyA.length ? `Only "${e.s}" has ${quote(onlyA)}.` : '', onlyB.length ? `Only "${e.t}" has ${quote(onlyB)}.` : '', differ.length ? `The entries ${quote(differ)} differ.` : ''].filter(Boolean);
      add({ node: n.id, edge: edgeOf(e), field: r.field, violation: 'differ', entry: JSON.stringify([onlyA, onlyB, differ]), detail: `The nodes of ${edgeText(e)} hold different entries in the field "${r.field}". ${parts.join(' ')}` });
    }
  }
};

const oneOf: Check<OneOfRule> = (c, r, add) => {
  for (const n of selected(c, r.select)) {
    const held = r.fields.filter((f) => filled(getPath(n.d, f)));
    if (held.length === 1) continue;
    add({ node: n.id, ...(held.length ? { field: held.join(', ') } : {}), violation: held.length ? 'many' : 'none', detail: `The node "${n.id}" holds ${held.length ? `${held.length} of the fields ${quote(held)}` : `none of the fields ${quote(r.fields)}`}. It needs exactly 1 of ${quote(r.fields)}.` });
  }
};

const targetKind: Check<TargetKindRule> = (c, r, add) => {
  // Returns the problem of 1 name, or undefined when it names a node of the kind.
  const problem = (id: string): { text: string; violation: string } | undefined => {
    const t = c.byId.get(id);
    if (!t) return { text: `names "${id}", which is not a node`, violation: 'not-node' };
    return t.kind === r.targetKind ? undefined : { text: `names the node "${id}" of the kind "${t.kind}". It needs the kind "${r.targetKind}"`, violation: 'wrong-kind' };
  };
  for (const n of selected(c, r.select)) {
    if (r.field !== undefined) {
      for (const entry of entriesOf(n, r.field)) {
        const key = r.key ?? 'id';
        const id = typeof entry === 'string' ? entry : isObject(entry) ? entry[key] : undefined;
        const found = typeof id === 'string' ? problem(id) : { text: `has an entry with no node id${isObject(entry) ? ` in the key "${key}"` : ''}`, violation: 'no-id' };
        if (found) add({ node: n.id, field: r.field, violation: found.violation, entry: typeof id === 'string' ? id : JSON.stringify(entry), detail: `The field "${r.field}" of the node "${n.id}" ${found.text}.` });
      }
    }
    if (r.edge !== undefined) {
      for (const e of (c.out.get(n.id) ?? []).filter((x) => x.k === r.edge)) {
        const v = e.p?.[r.property!];
        if (v === undefined) continue;
        const found = typeof v === 'string' ? problem(v) : { text: `has a value that is not a node id`, violation: 'no-id' };
        if (found) add({ node: n.id, edge: edgeOf(e), field: r.property, violation: found.violation, entry: typeof v === 'string' ? v : JSON.stringify(v), detail: `The property "${r.property}" of ${edgeText(e)} ${found.text}.` });
      }
    }
  }
};

const CHECKS: { [T in Rule['type']]: Check<Extract<Rule, { type: T }>> } = { count, reachable, 'no-out': noOut, 'same-owner': sameOwner, equal, 'one-of': oneOf, 'target-kind': targetKind };

// Returns the findings of all rules of the profile of the model, in the order of the rules and then of the model.
// A finding has the id of the rule in front of its text, and the message of the rule at its end.
export function ruleFindings(model: Model): RuleFinding[] {
  const rules = model.profile.rules ?? [];
  if (!rules.length) return [];
  const c = context(model);
  const found: RuleFinding[] = [];
  for (const rule of rules) {
    (CHECKS[rule.type] as Check<Rule>)(c, rule, ({ detail, ...f }) => found.push({ rule: rule.id, ...f, message: `Rule "${rule.id}": ${detail}${rule.message ? ` ${rule.message}` : ''}` }));
  }
  return found;
}

// The fields that a rule reads from the nodes of the selected kind. The rule type one-of has its own check.
function fieldsOf(r: Rule): string[] {
  const named = (f?: RuleField) => (f ? [f.name] : []);
  const own = named(r.select.field);
  switch (r.type) {
    case 'count':
    case 'no-out':
      return [...own, ...named(r.where)];
    case 'reachable':
      return [...own, ...named(r.start)];
    case 'equal':
      return [...own, r.field];
    case 'target-kind':
      return [...own, ...(r.field ? [r.field] : [])];
    default:
      return own;
  }
}

// The warnings for a field that a rule names and that no node of the selected kind holds. A kind with no node has none.
// The fields of a profile are free, so the profile check cannot know them. A graph shows them.
export function ruleFieldProblems(model: Model): string[] {
  const out: string[] = [];
  for (const r of model.profile.rules ?? []) {
    const nodes = model.nodes.filter((n) => n.kind === r.select.kind);
    if (!nodes.length) continue;
    const has = (f: string) => nodes.some((n) => getPath(n.d, f) !== undefined);
    for (const f of fieldsOf(r)) if (!has(f)) out.push(`Rule "${r.id}" names the field "${f}", which no node of the kind "${r.select.kind}" holds.`);
    if (r.type === 'one-of' && !r.fields.some(has)) out.push(`Rule "${r.id}" names the fields ${quote(r.fields)}, which no node of the kind "${r.select.kind}" holds.`);
  }
  return out;
}

// The problems of the key `rules` and of `gates.fail` in a profile: an unknown rule type, an id used twice, and a
// name of a kind, an edge or an edge property that the profile does not define.
export function profileRuleProblems(p: Profile): string[] {
  const out: string[] = [];
  const kinds = new Set(p.kinds.map((k) => k.id));
  const ids = new Set<string>();
  const types: readonly string[] = RULE_TYPES;
  (p.rules ?? []).forEach((r, i) => {
    const own = `profile rule ${i + 1}${typeof r.id === 'string' ? ` "${r.id}"` : ''}`;
    if (!types.includes(r.type)) out.push(`${own} has the unknown rule type "${String(r.type)}". The types are ${types.join(', ')}`);
    if (typeof r.id === 'string') {
      if (ids.has(r.id)) out.push(`${own} uses an id that another rule uses. The id of a rule is unique`);
      ids.add(r.id);
      if ((GATE_KINDS as readonly string[]).includes(r.id)) out.push(`${own} uses the id of the built-in gate kind "${r.id}". Use another id`);
    }
    const kind = (where: string, id: string | undefined) => id !== undefined && !kinds.has(id) && out.push(`${own} ${where} names the unknown kind "${id}"`);
    const edge = (where: string, id: string | undefined) => id !== undefined && !p.edges[id] && out.push(`${own} ${where} names the edge "${id}", which has no entry in edges`);
    const property = (edgeName: string | undefined, name: string | undefined) => {
      const declared = edgeName === undefined ? undefined : p.edges[edgeName]?.properties;
      if (declared && name !== undefined && !declared[name]) out.push(`${own} names the property "${name}", which the edge "${edgeName}" does not declare`);
    };
    kind('select kind', r.select?.kind);
    kind('select owner', r.select?.owner);
    if (!types.includes(r.type)) return;
    const needOwner = () => r.select.owner === undefined && out.push(`${own} of the type ${r.type} needs select.owner`);
    switch (r.type) {
      case 'count':
        needOwner();
        if (r.exactly !== undefined && (r.min !== undefined || r.max !== undefined)) out.push(`${own} has exactly with min or max. Use exactly alone`);
        if (r.exactly === undefined && r.min === undefined && r.max === undefined) out.push(`${own} needs min, max or exactly`);
        if (r.min !== undefined && r.max !== undefined && r.min > r.max) out.push(`${own} has min ${r.min}, which is more than max ${r.max}`);
        break;
      case 'reachable':
        needOwner();
        r.edges.forEach((e) => edge('edges', e));
        break;
      case 'no-out':
        r.edges.forEach((e) => edge('edges', e));
        break;
      case 'same-owner':
        needOwner();
        edge('edge', r.edge);
        property(r.edge, r.property);
        break;
      case 'equal':
        edge('edge', r.edge);
        break;
      case 'target-kind':
        kind('targetKind', r.targetKind);
        edge('edge', r.edge);
        property(r.edge, r.property);
        if ((r.field === undefined) === (r.edge === undefined)) out.push(`${own} needs field, or edge with property. It cannot have both`);
        if (r.edge !== undefined && r.property === undefined) out.push(`${own} has edge with no property`);
        if (r.edge === undefined && r.property !== undefined) out.push(`${own} has property with no edge`);
        break;
      default:
        break;
    }
  });
  for (const g of p.gates?.fail ?? []) {
    if (!(GATE_KINDS as readonly string[]).includes(g) && !ids.has(g)) out.push(`profile gates.fail names the unknown gate kind "${g}". It is not a built-in gate kind or the id of a rule`);
  }
  return out;
}
