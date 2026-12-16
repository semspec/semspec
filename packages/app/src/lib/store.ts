// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The state store of the page. 1 store holds the active view and, for each view, what the reader did:
// scope, depth, walk, filters, selection, view, layout, canvas viewport, open tree groups, table column
// widths, the dock and the side panel.
//
// The store keeps the state in memory, so a switch of the view restores it. A small adapter writes the
// state of the workspace to the browser storage, so a reload restores it. The hash of the address
// links to a view, a scope and a node. A workspace with no views has 1 view for each graph, with the
// id of the graph, so the keys of the old state and the old links stay valid.
import { create } from 'zustand';
import { CHANGE_VALUES, SIGNOFF_STATES, allowedStates, baseProblem, withChanges, workspaceViews, type GraphDiff, type PageDiff, type ViewFilters, type WorkspaceData } from '@semspec/core';
import { Core, setProfile, type Filters, type Index, type Model, type VEdge, type Walk } from './core';
import { LAYOUTS, type LayoutName } from './layouts';
import { formatLink, parseLink, type LinkValues } from './link';
import { defaultOpen, revealed } from './tree-open';

export type View = 'graph' | 'cards' | 'table';
export type Scope = { type: 'node'; id: string } | { type: 'all' } | null;
export type Panel = 'details' | 'expand';
export type CanvasMode = 'graph' | 'cards';
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}
export type Positions = Record<CanvasMode, { map: Map<string, { x: number; y: number }>; tick: number; key: string }>;

export const EMPTY_FILTERS: Filters = { q: '', kinds: [], lifecycles: [], deliveries: [], modules: [], statuses: [], markers: [], fields: {}, changes: [] };

// The version of the stored state. A state of another version is ignored.
export const STORE_VERSION = 1;
const HISTORY_LIMIT = 10;
const WRITE_DELAY = 200;
// The key of the table widths before the store held them. The store reads it once, then drops it.
const OLD_WIDTHS_PREFIX = 'semspec.table-widths.';

// What the reader did in 1 view.
export interface GraphState {
  scope: Scope;
  depth: number | null;
  filters: Filters;
  view: View;
  selected: string | null;
  // The selected edge. A node and an edge are never selected together.
  selectedEdge: VEdge | null;
  selectSeq: number;
  walk: Walk | null;
  walkRoot: string | null;
  history: (Walk | null)[];
  layoutTick: number;
  // The layout that the reader picked. null means the layout of the profile.
  layoutChoice: LayoutName | null;
  // The position and the zoom of the canvas, for each mode.
  viewport: Partial<Record<CanvasMode, Viewport>>;
  // The id of the diagram that the Graph view shows in place of the graph. null shows the graph.
  diagram: string | null;
  dock: boolean;
  // The colour modes. Only 1 is on at a time: the kind colours, the status colours or the Changes mode.
  statusColour: boolean;
  changes: boolean;
  // True while the review shows in place of the canvas. It lists the nodes that need a person. Only a page of serve can turn it on.
  review: boolean;
  // True while the status review shows in place of the canvas. It goes through the nodes of the view and sets their lifecycle state.
  // A built page shows it too, with no state control.
  statusReview: boolean;
  // The sort of the table. The status review follows it. The id is a column id of the table.
  sort: { id: string; desc: boolean }[];
  // The item that the status review shows and its position. They survive a reload, so the review goes on where it stopped.
  reviewNode: string | null;
  reviewPos: number;
  panel: Panel;
  open: Set<string>;
  // The widths of the table columns, by column id.
  widths: Record<string, number>;
}

// The diff that the page holds. `base` is the revision that the graphs were compared with.
export interface DiffState {
  base: string | null;
  // True when the page can pick another base.
  choose: boolean;
  graphs: Record<string, GraphDiff>;
  // The diff of each view that has its own model, by view id.
  views: Record<string, GraphDiff>;
  // True while the page reads the diff of a new base.
  busy: boolean;
  error: string | null;
  warnings: string[];
}

export const NO_DIFF: DiffState = { base: null, choose: false, graphs: {}, views: {}, busy: false, error: null, warnings: [] };

export interface PageState {
  // The id of the active view.
  active: string;
  // A reset of the view adds 1, so the graph view mounts again.
  epoch: number;
  // The state of each view, by view id.
  graphs: Record<string, GraphState>;
  // The base that the reader wants. The diff holds the base that it was read for. They differ while the page reads a new base.
  base: string | null;
  diff: DiffState;
  // True while the decision dashboard shows in place of the explorer. It belongs to the page, not to a view.
  dashboard: boolean;
}

export const useAppStore = create<PageState>(() => ({ active: '', epoch: 0, graphs: {}, base: null, diff: NO_DIFF, dashboard: false }));

// ---------- the workspace of the page ----------

interface Context {
  key: string;
  // The views by view id. A view has the plain model of its profile, and the index of the model with the removed nodes. The index checks the ids of a link and of a stored state.
  // `graph` is the id of the graph of the view. The diff is by graph id.
  graphs: Map<string, { model: Model; index: Index; graph: string; filters?: ViewFilters }>;
  first: string;
  // The base of the page, when it was built or served with one.
  pageBase: string | null;
  // The link that waits for the diff of its base: the scope and the node of the link.
  pending: LinkValues | null;
}
let ctx: Context | null = null;

// The canvas positions of each view. They live in memory only. A reload lays out again.
const positionStores = new Map<string, { current: Positions }>();
export function positionsOf(graph: string): { current: Positions } {
  let p = positionStores.get(graph);
  if (!p) {
    p = {
      current: {
        graph: { map: new Map(), tick: -1, key: '' },
        cards: { map: new Map(), tick: -1, key: '' },
      },
    };
    positionStores.set(graph, p);
  }
  return p;
}

export function freshGraph(model: Model, filters: Filters = EMPTY_FILTERS): GraphState {
  return {
    scope: null,
    depth: null,
    filters,
    view: 'graph',
    selected: null,
    selectedEdge: null,
    selectSeq: 0,
    walk: null,
    walkRoot: null,
    history: [],
    layoutTick: 0,
    layoutChoice: null,
    viewport: {},
    diagram: null,
    dock: false,
    statusColour: false,
    changes: false,
    review: false,
    statusReview: false,
    sort: [{ id: 'title', desc: false }],
    reviewNode: null,
    reviewPos: 0,
    panel: 'details',
    open: defaultOpen(model),
    widths: {},
  };
}

// A short hash of a text, as 8 hex digits (FNV-1a).
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// The storage key of a workspace: its title and a hash of its graph ids.
export function storageKey(data: WorkspaceData): string {
  return `semspec:${data.title ?? ''}:${shortHash(data.graphs.map((g) => g.id).join('\n'))}`;
}

// ---------- the browser storage ----------

function storage(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function readJson(key: string): unknown {
  try {
    const text = storage()?.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

// ---------- the cleaning of a stored state ----------

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function walkOut(w: Walk | null) {
  return w ? { shown: [...w.shown], intro: [...w.intro].map(([k, v]) => [k, [...v]]) } : null;
}

// A walk without the nodes that the graph lacks. An empty walk is no walk.
function cleanWalk(raw: unknown, has: (id: string) => boolean): Walk | null {
  if (!isRecord(raw)) return null;
  const shown = new Set(strings(raw.shown).filter(has));
  if (!shown.size) return null;
  const intro = new Map<string, Set<string>>();
  if (Array.isArray(raw.intro)) {
    for (const entry of raw.intro) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !shown.has(entry[0])) continue;
      // The introducer '' marks a node that was on the canvas at the start.
      intro.set(entry[0], new Set(strings(entry[1]).filter((s) => s === '' || has(s))));
    }
  }
  return { shown, intro };
}

function cleanFilters(raw: unknown, index: Index): Filters {
  if (!isRecord(raw)) return EMPTY_FILTERS;
  const all = index.model.nodes.map((n) => n.id);
  const valid = (key: string) => (key === 'changes' ? new Set<string>(CHANGE_VALUES) : new Set(Core.facetCounts(index, all, EMPTY_FILTERS, key).keys()));
  const out: Filters = { ...EMPTY_FILTERS, q: typeof raw.q === 'string' ? raw.q : '', fields: {} };
  for (const key of ['kinds', 'lifecycles', 'deliveries', 'modules', 'statuses', 'markers', 'changes'] as const) {
    // A facet that the profile does not define keeps no value.
    if ((key === 'deliveries' && !index.profile.fields.delivery) || (key === 'lifecycles' && !index.profile.lifecycle?.field)) continue;
    const ok = valid(key);
    // A kind of the profile and a lifecycle state of the profile stay as a filter value when no node has it now. A review of such a value is empty.
    if (key === 'kinds') index.profile.kinds.forEach((k) => ok.add(k.id));
    if (key === 'lifecycles') [...allowedStates(index.profile), ...Object.values(index.profile.lifecycle.byKind ?? {})].forEach((s) => ok.add(s));
    out[key] = strings(raw[key]).filter((v) => ok.has(v));
  }
  // The sign-off filter is not in the default filters, so a state is kept only when it holds a value.
  const states = strings(raw.signoffs).filter((v) => (SIGNOFF_STATES as string[]).includes(v));
  if (states.length && index.profile.signoff) out.signoffs = states;
  if (isRecord(raw.fields)) {
    const known = new Set((index.profile.fieldFilters ?? []).map((f) => f.field));
    for (const [field, list] of Object.entries(raw.fields)) {
      if (!known.has(field)) continue;
      const ok = valid(`field:${field}`);
      const values = strings(list).filter((v) => ok.has(v));
      if (values.length) out.fields![field] = values;
    }
  }
  return out;
}

function cleanViewport(raw: unknown): Viewport | undefined {
  return isRecord(raw) && finite(raw.x) && finite(raw.y) && finite(raw.zoom) && raw.zoom > 0 ? { x: raw.x, y: raw.y, zoom: raw.zoom } : undefined;
}

// A stored state of 1 view, without what the graph no longer has. Without a stored state, the view
// starts with its default filters.
export function cleanGraph(raw: unknown, model: Model, index: Index, defaults?: ViewFilters): GraphState {
  const out = freshGraph(model, defaults ? cleanFilters(defaults, index) : EMPTY_FILTERS);
  if (!isRecord(raw)) return out;
  const has = (id: string) => index.byId.has(id);
  if (isRecord(raw.scope)) {
    if (raw.scope.type === 'all') out.scope = { type: 'all' };
    else if (raw.scope.type === 'node' && typeof raw.scope.id === 'string' && has(raw.scope.id)) out.scope = { type: 'node', id: raw.scope.id };
  }
  if (out.scope?.type === 'node' && finite(raw.depth) && raw.depth >= 0) out.depth = Math.floor(raw.depth);
  out.filters = cleanFilters(raw.filters, index);
  if (raw.view === 'graph' || raw.view === 'cards' || raw.view === 'table') out.view = raw.view;
  if (typeof raw.selected === 'string' && has(raw.selected)) out.selected = raw.selected;
  if (isRecord(raw.selectedEdge) && !out.selected) {
    const e = raw.selectedEdge;
    // The canvas compares edges by identity, so the state keeps the edge object of the model.
    out.selectedEdge = index.model.edges.find((x) => x.s === e.s && x.t === e.t && x.k === e.k) ?? null;
  }
  out.walk = cleanWalk(raw.walk, has);
  if (out.walk && typeof raw.walkRoot === 'string' && out.walk.shown.has(raw.walkRoot)) out.walkRoot = raw.walkRoot;
  if (out.walk && Array.isArray(raw.history)) out.history = raw.history.slice(-HISTORY_LIMIT).map((w) => cleanWalk(w, has));
  if (typeof raw.layoutChoice === 'string' && (LAYOUTS as string[]).includes(raw.layoutChoice)) out.layoutChoice = raw.layoutChoice as LayoutName;
  if (isRecord(raw.viewport)) {
    for (const mode of ['graph', 'cards'] as const) {
      const vp = cleanViewport(raw.viewport[mode]);
      if (vp) out.viewport[mode] = vp;
    }
  }
  if (typeof raw.diagram === 'string' && (index.profile.diagrams ?? []).some((d) => d.id === raw.diagram)) out.diagram = raw.diagram;
  if (typeof raw.dock === 'boolean') out.dock = raw.dock;
  if (typeof raw.statusColour === 'boolean') out.statusColour = raw.statusColour;
  // A state with both modes on keeps the Changes mode.
  if (typeof raw.changes === 'boolean') out.changes = raw.changes;
  if (out.changes) out.statusColour = false;
  if (typeof raw.review === 'boolean') out.review = raw.review;
  if (typeof raw.statusReview === 'boolean') out.statusReview = raw.statusReview;
  // The 2 reviews exclude each other. A state with both on keeps the status review.
  if (out.statusReview) out.review = false;
  if (typeof raw.reviewNode === 'string' && has(raw.reviewNode)) out.reviewNode = raw.reviewNode;
  if (finite(raw.reviewPos) && raw.reviewPos >= 0) out.reviewPos = Math.floor(raw.reviewPos);
  if (raw.panel === 'details' || raw.panel === 'expand') out.panel = raw.panel;
  // A group key starts with "g:". Any other key is a node id.
  if (Array.isArray(raw.open)) out.open = new Set(strings(raw.open).filter((k) => k.startsWith('g:') || has(k)));
  if (isRecord(raw.widths)) {
    for (const [id, w] of Object.entries(raw.widths)) if (finite(w) && w > 0) out.widths[id] = w;
  }
  return out;
}

function serialize(state: PageState) {
  const graphs: Record<string, unknown> = {};
  for (const [id, g] of Object.entries(state.graphs)) {
    graphs[id] = {
      scope: g.scope,
      depth: g.depth,
      filters: g.filters,
      view: g.view,
      selected: g.selected,
      selectedEdge: g.selectedEdge ? { s: g.selectedEdge.s, t: g.selectedEdge.t, k: g.selectedEdge.k } : null,
      walk: walkOut(g.walk),
      walkRoot: g.walkRoot,
      history: g.history.slice(-HISTORY_LIMIT).map(walkOut),
      layoutChoice: g.layoutChoice,
      viewport: g.viewport,
      diagram: g.diagram,
      dock: g.dock,
      statusColour: g.statusColour,
      changes: g.changes,
      // The review is written only when it is on, as the dashboard is.
      ...(g.review ? { review: true } : {}),
      ...(g.statusReview ? { statusReview: true, reviewNode: g.reviewNode, reviewPos: g.reviewPos } : {}),
      panel: g.panel,
      open: [...g.open],
      widths: g.widths,
    };
  }
  // `cleared` names the base of the command that the reader cleared, so a reload keeps the choice of the reader.
  const cleared = state.base === null && ctx?.pageBase ? { cleared: ctx.pageBase } : {};
  return { version: STORE_VERSION, active: state.active, base: state.base, ...cleared, ...(state.dashboard ? { dashboard: true } : {}), graphs };
}

// ---------- the load ----------

// The diff state of a page from its diff part. A page with no diff part has no base and no choice.
function diffStateOf(page: PageDiff | undefined): DiffState {
  return page ? { ...NO_DIFF, base: page.base, choose: page.choose, graphs: page.graphs, views: page.views ?? {}, error: page.error ?? null, warnings: page.warnings ?? [] } : NO_DIFF;
}

// The index of a graph with the change of each node and the removed nodes. It checks the ids of a link and of a stored state.
function fullIndex(model: Model, diff: GraphDiff | undefined): Index {
  return Core.buildIndex(withChanges(model, diff, { removed: true }));
}

// The entries of the views of a workspace, with the index of each. Views that share a model share the index.
function viewEntries(views: { id: string; graph: string; model: Model; filters?: ViewFilters }[], diff: DiffState): Map<string, { model: Model; index: Index; graph: string; filters?: ViewFilters }> {
  const indexes = new Map<Model, Index>();
  const indexOf = (m: Model, view: string, graph: string) => indexes.get(m) ?? indexes.set(m, fullIndex(m, diff.views[view] ?? diff.graphs[graph])).get(m)!;
  return new Map(views.map((v) => [v.id, { model: v.model, index: indexOf(v.model, v.id, v.graph), graph: v.graph, filters: v.filters }]));
}

// Loads the state of a workspace: the stored state, cleaned, then the link of the address.
// Every view of the workspace gets a state. The diff part of the page gives the base and the change of each node.
export function hydrate(data: WorkspaceData, hash = currentHash(), page?: PageDiff): void {
  const key = storageKey(data);
  const diff = diffStateOf(page);
  const views = workspaceViews(data);
  const graphs = viewEntries(views, diff);
  ctx = { key, graphs, first: views[0].id, pageBase: diff.base, pending: null };
  positionStores.clear();
  const raw = readJson(key);
  const stored = isRecord(raw) && raw.version === STORE_VERSION && isRecord(raw.graphs) ? raw : null;
  const state: Record<string, GraphState> = {};
  let migrated = false;
  const oldKeys = new Set<string>();
  for (const [id, { model, index, filters }] of graphs) {
    state[id] = cleanGraph(stored?.graphs && (stored.graphs as Record<string, unknown>)[id], model, index, filters);
    // The widths of the old key move into the store once.
    const oldKey = OLD_WIDTHS_PREFIX + model.profile.project;
    const old = readJson(oldKey);
    if (isRecord(old)) {
      if (!Object.keys(state[id].widths).length) {
        for (const [col, w] of Object.entries(old)) if (finite(w) && w > 0) state[id].widths[col] = w;
      }
      migrated = true;
    }
    if (old !== null) oldKeys.add(oldKey);
  }
  for (const oldKey of oldKeys) {
    try {
      storage()?.removeItem(oldKey);
    } catch {
      // Blocked storage. Nothing to remove.
    }
  }
  const active = typeof stored?.active === 'string' && graphs.has(stored.active) ? stored.active : ctx.first;
  const epoch = useAppStore.getState().epoch;
  const link = parseLink(hash);
  // A page that cannot choose a base keeps the base of the build. Else the link wins, then the base of the command, then the stored base.
  const kept = typeof stored?.base === 'string' && !baseProblem(stored.base) ? stored.base : null;
  const cleared = diff.base !== null && stored?.cleared === diff.base;
  const wanted = !diff.choose ? diff.base : link.base ?? (cleared ? null : diff.base ?? kept);
  const pre: PageState = { active, epoch, graphs: state, base: wanted, diff, dashboard: stored?.dashboard === true };
  for (const id of Object.keys(state)) state[id] = prune(state[id], visible(id, state[id], pre));
  useAppStore.setState(pre);
  // A link to a node of another base waits for the diff of that base.
  if (wanted !== diff.base) ctx.pending = { ...link, base: undefined };
  applyLink(link);
  if (migrated) writeNow();
}

function currentHash(): string {
  try {
    return window.location.hash;
  } catch {
    return '';
  }
}

// ---------- the link ----------

// The link values of the active view. The key `graph` holds the id of the view.
export function linkOf(state: PageState = useAppStore.getState()): LinkValues {
  const g = state.graphs[state.active];
  if (!g) return {};
  return {
    graph: state.active,
    scope: g.scope?.type === 'node' ? g.scope.id : undefined,
    node: g.selected ?? undefined,
    depth: g.scope?.type === 'node' && g.depth !== null ? g.depth : undefined,
    base: state.diff.choose ? state.base ?? undefined : undefined,
    colour: g.changes ? 'changes' : undefined,
    // The status review adds its flag and the 2 filters that define its set of nodes.
    review: g.statusReview ? 'status' : undefined,
    kinds: g.statusReview ? g.filters.kinds : undefined,
    lifecycles: g.statusReview ? g.filters.lifecycles : undefined,
  };
}

// The diff of a view: its own diff when the view has its own model, else the diff of its graph.
export function diffOfView(diff: DiffState, view: string): GraphDiff | undefined {
  return diff.views[view] ?? diff.graphs[graphOfView(view)];
}

// The id of the graph of a view. The diff is by graph id, and the state is by view id.
export function graphOfView(view: string): string {
  return ctx?.graphs.get(view)?.graph ?? view;
}

// The id of the view that a link names. A link can name a view, or a graph, which opens in the first
// view of the graph. An unknown name gives nothing.
export function viewOfLink(name: string | undefined): string | undefined {
  if (!ctx || !name) return undefined;
  if (ctx.graphs.has(name)) return name;
  for (const [id, v] of ctx.graphs) if (v.graph === name) return id;
  return undefined;
}

// Applies a link. It wins over the stored state. An unknown view, scope or node is ignored.
export function applyLink(link: LinkValues): void {
  if (!ctx) return;
  const state = useAppStore.getState();
  const id = viewOfLink(link.graph) ?? state.active;
  const { model, index } = ctx.graphs.get(id)!;
  let g = state.graphs[id];
  setProfile(model.profile);
  if (link.colour === 'changes' && !g.changes) g = { ...g, changes: true, statusColour: false };
  // The status review of a link has exactly the set that the link names: its scope, its depth, its kind filter and its lifecycle filter.
  // An absent filter is empty, and the other filters, the walk and the Changes mode of the receiver go, so the stored state of the receiver does not change the set.
  const wantReview = link.review === 'status';
  if (wantReview && !g.statusReview) g = { ...g, statusReview: true, review: false, reviewNode: null, reviewPos: 0 };
  if (wantReview && link.colour !== 'changes' && g.changes) {
    const off = { ...g, changes: false };
    g = prune(off, visible(id, off, state));
  }
  if (wantReview || link.kinds !== undefined || link.lifecycles !== undefined) {
    const cleaned = cleanFilters({ ...(wantReview ? EMPTY_FILTERS : g.filters), kinds: link.kinds ?? (wantReview ? [] : g.filters.kinds), lifecycles: link.lifecycles ?? (wantReview ? [] : g.filters.lifecycles) }, index);
    g = { ...g, filters: cleaned };
    if (wantReview) g = { ...g, scope: null, depth: null, walk: null, walkRoot: null, history: [], layoutTick: g.layoutTick + 1, viewport: {} };
  }
  // A link to a node that the view does not show, such as a removed node outside the Changes mode, is ignored.
  const shown = visible(id, g, state);
  if (link.base !== undefined && state.diff.choose && link.base !== state.base && !baseProblem(link.base)) {
    ctx.pending = { ...link, base: undefined };
    useAppStore.setState({ base: link.base });
  }
  if (link.scope && index.byId.has(link.scope) && shown(link.scope)) {
    const same = g.scope?.type === 'node' && g.scope.id === link.scope;
    if (!same) {
      g = { ...g, scope: { type: 'node', id: link.scope }, depth: null, walk: null, walkRoot: null, history: [], viewport: {}, layoutTick: g.layoutTick + 1 };
      g = { ...g, selected: link.scope, selectedEdge: null, selectSeq: g.selectSeq + 1, open: revealed(index, g.open, link.scope) };
    }
    if (link.depth !== undefined && g.depth !== link.depth) g = { ...g, depth: link.depth, viewport: {}, layoutTick: g.layoutTick + 1 };
  }
  if (link.node && index.byId.has(link.node) && shown(link.node)) {
    g = { ...g, selected: link.node, selectedEdge: null, selectSeq: g.selectSeq + 1, open: revealed(index, g.open, link.node) };
    // A link to a node alone shows the node as the scope.
    if (!g.scope && !g.walk && !wantReview) g = { ...g, scope: { type: 'node', id: link.node }, viewport: {}, layoutTick: g.layoutTick + 1 };
  }
  if (id === state.active && g === state.graphs[id]) return;
  useAppStore.setState({ active: id, graphs: { ...state.graphs, [id]: g } });
}

// ---------- the base and the Changes mode ----------

// True when the id names a node of the graph as the page shows it now: the nodes of the graph, and the removed nodes in the Changes mode.
function visible(id: string, g: GraphState, state: PageState): (node: string) => boolean {
  const removed = new Set(g.changes && state.diff.base !== null ? (diffOfView(state.diff, id)?.removed ?? []).map((n) => n.id) : []);
  const plain = new Set(ctx!.graphs.get(id)!.model.nodes.map((n) => n.id));
  return (node) => plain.has(node) || removed.has(node);
}

// The state of a graph without the ids that the page no longer shows: a removed node after the Changes mode ends or the base changes.
function prune(g: GraphState, has: (id: string) => boolean): GraphState {
  const next = { ...g };
  if (next.scope?.type === 'node' && !has(next.scope.id)) next.scope = null;
  if (next.selected && !has(next.selected)) next.selected = null;
  if (next.selectedEdge && (!has(next.selectedEdge.s) || !has(next.selectedEdge.t))) next.selectedEdge = null;
  if (next.walk && [...next.walk.shown].some((x) => !has(x))) next.walk = cleanWalk(walkOut(next.walk), has);
  if (next.walkRoot && !has(next.walkRoot)) next.walkRoot = null;
  if (next.history.length) next.history = next.history.map((w) => (w && [...w.shown].some((x) => !has(x)) ? cleanWalk(walkOut(w), has) : w));
  return next;
}

function sameState(a: GraphState, b: GraphState): boolean {
  return (Object.keys(a) as (keyof GraphState)[]).every((k) => a[k] === b[k]);
}

// Turns the Changes mode of a graph on or off. The mode turns the status colours off. The end of the mode drops the Change filter and the removed nodes.
export function setChangesMode(id: string, on: boolean): void {
  if (!ctx) return;
  const state = useAppStore.getState();
  const g = state.graphs[id];
  if (!g || g.changes === on) return;
  const turned: GraphState = { ...g, changes: on, statusColour: on ? false : g.statusColour, filters: on ? g.filters : { ...g.filters, changes: [] } };
  const next = prune(turned, visible(id, turned, state));
  useAppStore.setState({ graphs: { ...state.graphs, [id]: sameState(next, turned) ? turned : { ...next, layoutTick: next.layoutTick + 1, viewport: {} } } });
}

// Turns the status colours of a graph on or off. The status colours turn the Changes mode off.
export function setStatusMode(id: string, on: boolean): void {
  const state = useAppStore.getState();
  const g = state.graphs[id];
  if (!g) return;
  if (on && g.changes) setChangesMode(id, false);
  patchGraph(id, { statusColour: on });
}

// Asks for another base. The page reads the diff of the base, and `setDiff` or `failDiff` ends the read.
// A base with a problem is refused with its message. The base null clears the diff.
export function chooseBase(base: string | null): string | null {
  const state = useAppStore.getState();
  if (!state.diff.choose) return 'This page cannot pick a base.';
  const problem = base === null ? null : baseProblem(base);
  if (problem) return problem;
  if (base !== state.base) useAppStore.setState({ base, diff: { ...state.diff, error: null } });
  return null;
}

let diffSeq = 0;

// Every change of the wanted base, also to none, ends the open reads of the diff: a read that ends later is dropped.
// A read that the wanted base left behind no longer makes the page busy.
useAppStore.subscribe((s, prev) => {
  if (s.base === prev.base) return;
  diffSeq++;
  if (s.diff.busy && s.base === s.diff.base) useAppStore.setState({ diff: { ...s.diff, busy: false } });
});

// Reads the diff of the wanted base with `read`, and puts it into the store. A newer read replaces an older one.
// A read that fails keeps the old diff and sets the error.
export async function loadDiff(read: (base: string) => Promise<PageDiff>): Promise<void> {
  const state = useAppStore.getState();
  const wanted = state.base;
  if (!ctx || !state.diff.choose || wanted === state.diff.base) return;
  const seq = ++diffSeq;
  if (wanted === null) {
    applyDiff({ base: null, choose: true, graphs: {} });
    return;
  }
  useAppStore.setState({ diff: { ...state.diff, busy: true, error: null } });
  try {
    const page = await read(wanted);
    if (seq === diffSeq) applyDiff({ ...page, choose: true });
  } catch (e) {
    if (seq !== diffSeq) return;
    const now = useAppStore.getState();
    useAppStore.setState({ base: now.diff.base, diff: { ...now.diff, busy: false, error: (e as Error).message } });
  }
}

// Puts a diff into the store. It rebuilds the index of the ids, drops the ids that the new base no longer shows, and applies the link that waited.
function applyDiff(page: PageDiff): void {
  if (!ctx) return;
  const diff = diffStateOf(page);
  ctx.graphs = viewEntries([...ctx.graphs].map(([id, e]) => ({ id, ...e })), diff);
  const state = useAppStore.getState();
  const graphs: Record<string, GraphState> = {};
  const next: PageState = { ...state, base: page.base, diff };
  for (const [id, g] of Object.entries(state.graphs)) {
    // The Change filter has no control without a diff. A page with no base drops it.
    const kept = page.base === null && g.filters.changes?.length ? { ...g, filters: { ...g.filters, changes: [] } } : g;
    graphs[id] = prune(kept, visible(id, kept, next));
  }
  useAppStore.setState({ base: page.base, diff, graphs });
  const pending = ctx.pending;
  ctx.pending = null;
  if (pending) applyLink(pending);
}

// ---------- the decision dashboard ----------

// Opens or closes the decision dashboard. The page keeps the choice in the stored state, so a reload shows the same part.
export function setDashboard(open: boolean): void {
  if (useAppStore.getState().dashboard !== open) useAppStore.setState({ dashboard: open });
}

// The id of the first view of a graph, or undefined when the workspace shows no view of it. A view id can equal the id of another graph, so the lookup goes by the graph of each view.
export function viewOfGraph(graph: string): string | undefined {
  if (!ctx) return undefined;
  for (const [id, v] of ctx.graphs) if (v.graph === graph) return id;
  return undefined;
}

// Closes the dashboard and shows a node in the first view of its graph. It does nothing when the graph has no view.
export function openNodeInExplorer(graph: string, node: string): void {
  const view = viewOfGraph(graph);
  if (view === undefined) return;
  setDashboard(false);
  applyLink({ graph: view, scope: node, node });
}

// Turns the review of a view on or off. The review shows in place of the canvas. It belongs to the view and the stored state keeps it.
export function setReviewMode(id: string, on: boolean): void {
  patchGraph(id, { review: on });
}

// Turns the status review of a view on or off. The status review shows in place of the canvas and turns the sign-off review off.
export function setStatusReviewMode(id: string, on: boolean): void {
  patchGraph(id, on ? { statusReview: true, review: false } : { statusReview: false });
}

// ---------- the update of a graph ----------

export function setActive(id: string): void {
  if (useAppStore.getState().graphs[id]) useAppStore.setState({ active: id });
}

export function patchGraph(id: string, patch: Partial<GraphState> | ((g: GraphState) => Partial<GraphState>)): void {
  useAppStore.setState((s) => {
    const g = s.graphs[id];
    if (!g) return s;
    const p = typeof patch === 'function' ? patch(g) : patch;
    if (Object.entries(p).every(([k, v]) => g[k as keyof GraphState] === v)) return s;
    return { graphs: { ...s.graphs, [id]: { ...g, ...p } } };
  });
}

// ---------- the write ----------

let timer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

function writeNow(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  dirty = false;
  if (!ctx) return;
  try {
    storage()?.setItem(ctx.key, JSON.stringify(serialize(useAppStore.getState())));
  } catch {
    // The storage is blocked or full. The page works and keeps the state in memory.
  }
}

function schedule(): void {
  dirty = true;
  if (!timer) timer = setTimeout(writeNow, WRITE_DELAY);
}

// Writes each change to the storage, after a short delay. The returned function writes at once and stops.
export function attachPersistence(): () => void {
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (s.graphs !== prev.graphs || s.active !== prev.active || s.base !== prev.base || s.dashboard !== prev.dashboard) schedule();
  });
  const flush = () => {
    if (dirty) writeNow();
  };
  window.addEventListener('pagehide', flush);
  return () => {
    unsubscribe();
    window.removeEventListener('pagehide', flush);
    flush();
  };
}

// Forgets the stored state of the workspace and starts fresh in every view.
export function resetStored(): void {
  if (!ctx) return;
  const graphs: Record<string, GraphState> = {};
  for (const [id, { model, index, filters }] of ctx.graphs) graphs[id] = freshGraph(model, filters ? cleanFilters(filters, index) : EMPTY_FILTERS);
  positionStores.clear();
  useAppStore.setState((s) => ({ active: ctx!.first, epoch: s.epoch + 1, graphs, base: s.diff.choose ? ctx!.pageBase : s.base, dashboard: false }));
  if (timer) clearTimeout(timer);
  timer = null;
  dirty = false;
  try {
    storage()?.removeItem(ctx.key);
  } catch {
    // Blocked storage. Nothing to remove.
  }
}
