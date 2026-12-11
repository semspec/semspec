// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// A seeded generator of an invented large graph for the speed tests. No large file is checked in.
// It builds the graph for a profile of the fixtures from the kinds and the fields of that profile,
// so a hard-coded term fails a test. The same seed gives the same graph.
import { readFileSync } from 'node:fs';
import { buildModel, type Graph, type Model, type ProfileInput } from '@semspec/core';

// The names of 1 profile of the fixtures, and the words that the generator uses for it.
interface Shape {
  fixture: string;
  list: string;
  id: string;
  kind: string;
  text: string;
  // The hierarchy from the top: the kind, the field that names the parent, and the share of the nodes.
  levels: { kind: string; parent?: string; share: number }[];
  // The kind that holds a field with a few values, and the field.
  level: { field: string; values: string[] };
  // The list field of the nodes of the lowest level, and its values.
  tags: { field: string; values: string[] };
  // A link between nodes: the lowest kind links to a linked kind through the field.
  link: { kind: string; field: string; share: number; extra: Record<string, unknown> };
}

const SHAPES: Record<string, Shape> = {
  product: {
    fixture: 'product',
    list: 'nodes',
    id: 'id',
    kind: 'kind',
    text: 'summary',
    levels: [
      { kind: 'product', share: 0 },
      { kind: 'epic', parent: 'products', share: 0.02 },
      { kind: 'story', parent: 'epics', share: 0.8 },
    ],
    level: { field: 'priority', values: ['low', 'medium', 'high'] },
    tags: { field: 'teams', values: ['web', 'checkout', 'search', 'mobile'] },
    link: { kind: 'decision', field: 'follows', share: 0.1, extra: {} },
  },
  safety: {
    fixture: 'safety',
    list: 'items',
    id: 'key',
    kind: 'type',
    text: 'claim',
    levels: [
      { kind: 'goal', share: 0 },
      { kind: 'subgoal', parent: 'goals', share: 0.02 },
      { kind: 'mitigation', parent: 'subgoals', share: 0.8 },
    ],
    level: { field: 'integrity', values: ['low', 'medium', 'high'] },
    tags: { field: 'parts', values: ['psu.fuse', 'psu.relay', 'mcu.watchdog', 'mcu.clock'] },
    link: { kind: 'hazard', field: 'addresses', share: 0.1, extra: { severity: 'critical' } },
  },
};

export const LARGE_PROFILES = Object.keys(SHAPES);

// A small seeded random number generator (mulberry32). It returns a number in [0, 1).
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['basket', 'card', 'price', 'order', 'search', 'refund', 'sensor', 'valve', 'alarm', 'report', 'limit', 'review', 'export', 'login', 'stock', 'filter', 'heater', 'relay', 'timer', 'label'];

export interface LargeGraph {
  profile: ProfileInput;
  graph: Graph;
  model: Model;
  // The words that the node texts hold, so a test can search for one of them.
  words: string[];
}

// Builds a graph of `count` nodes: 1 root, a share of nodes in the middle level, most nodes in the lowest level,
// and linked nodes that the lowest nodes point at. Each lowest node has a title with 3 words and a statement.
export function largeGraph(name: string, count = 5000, seed = 1): LargeGraph {
  const shape = SHAPES[name];
  const dir = `${process.cwd()}/fixtures/${shape.fixture}/`;
  const profile = JSON.parse(readFileSync(`${dir}profile.json`, 'utf8')) as ProfileInput;
  const rnd = seeded(seed);
  const pick = <T,>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const sentence = () => `${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)} of the ${pick(WORDS)}`;
  const nodes: Record<string, unknown>[] = [];
  const [top, mid, low] = shape.levels;
  const make = (kind: string, n: number, extra: Record<string, unknown>) => {
    const prefix = (profile as any).kinds.find((k: any) => k.id === kind)?.prefix ?? `${kind}-`;
    const id = `${prefix}${n}`;
    nodes.push({ [shape.id]: id, [shape.kind]: kind, [shape.text]: sentence(), ...extra });
    return id;
  };
  const root = make(top.kind, 0, {});
  const mids = Math.max(1, Math.round(count * mid.share));
  const midIds: string[] = [];
  for (let i = 0; i < mids; i++) midIds.push(make(mid.kind, i + 1, { [mid.parent!]: [root] }));
  const linked = Math.max(1, Math.round(count * shape.link.share));
  const lows = count - 1 - mids - linked;
  const lowIds: string[] = [];
  for (let i = 0; i < lows; i++) {
    const tags = shape.tags.values.filter(() => rnd() < 0.4);
    const peers = lowIds.length && rnd() < 0.3 ? [pick(lowIds)] : [];
    lowIds.push(
      make(low.kind, i + 1, {
        [low.parent!]: [pick(midIds)],
        [shape.level.field]: pick(shape.level.values),
        [shape.tags.field]: tags.length ? tags : [shape.tags.values[0]],
        ...(peers.length && name === 'product' ? { follows: peers } : {}),
      }),
    );
  }
  const linkIds: string[] = [];
  for (let i = 0; i < linked; i++) linkIds.push(make(shape.link.kind, i + 1, { ...shape.link.extra }));
  // The link field of a lowest node that points at a linked node. A graph of the product profile has the linked
  // decisions pointing at the nodes, and the safety profile has the lowest nodes pointing at the linked hazards.
  if (name === 'safety') {
    const byId = new Map(nodes.map((n) => [n[shape.id] as string, n]));
    lowIds.forEach((id) => {
      if (rnd() < 0.3) byId.get(id)![shape.link.field] = [pick(linkIds)];
    });
  }
  const graph = { [shape.list]: nodes } as unknown as Graph;
  const model = buildModel(graph, profile);
  return { profile, graph, model, words: WORDS };
}
