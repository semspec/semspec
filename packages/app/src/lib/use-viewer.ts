// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The state of the viewer: scope, filters, view, selection and the walk on the canvas.
// The rules live in the core module. This hook only holds the state and calls them.
import { useCallback, useDeferredValue, useMemo, type SetStateAction } from 'react';
import { withChanges } from '@semspec/core';
import { Core, type Model, type VEdge, type Walk } from './core';
import { EMPTY_FILTERS, diffOfView, patchGraph, positionsOf, setChangesMode, setStatusMode, setStatusReviewMode, useAppStore, type CanvasMode, type GraphState, type Panel, type Scope, type View, type Viewport } from './store';
import { revealed } from './tree-open';

export type { Panel, Scope, View };
export { EMPTY_FILTERS };

// 1 field of the state of the graph. The state lives in the store, so a switch of the graph keeps it.
function useField<K extends keyof GraphState>(graph: string, key: K) {
  const value = useAppStore((s) => s.graphs[graph][key]);
  const set = useCallback(
    (next: SetStateAction<GraphState[K]>) =>
      patchGraph(graph, (g) => ({ [key]: typeof next === 'function' ? (next as (prev: GraphState[K]) => GraphState[K])(g[key]) : next }) as Partial<GraphState>),
    [graph, key],
  );
  return [value, set] as const;
}

// The state of a viewer: scope, filters, view, selection and the walk on the canvas. The store holds
// it for each graph. The hook reads and writes through the store.
export function useViewer(plain: Model, graph: string) {
  // The Changes mode needs a diff of the graph. It adds the change of each node and the removed nodes to the model.
  const [changesChosen] = useField(graph, 'changes');
  const graphDiff = useAppStore((s) => diffOfView(s.diff, graph));
  const changes = changesChosen && !!graphDiff;
  const model = useMemo(() => (changes ? withChanges(plain, graphDiff, { removed: true }) : plain), [plain, graphDiff, changes]);
  const index = useMemo(() => Core.buildIndex(model), [model]);
  const [scope] = useField(graph, 'scope');
  const [depth, setDepth] = useField(graph, 'depth');
  const [filters, setFilters] = useField(graph, 'filters');
  const [view, setView] = useField(graph, 'view');
  const [selected, setSelected] = useField(graph, 'selected');
  const [selectedEdge, setSelectedEdge] = useField(graph, 'selectedEdge');
  const [walk] = useField(graph, 'walk');
  const [walkRoot] = useField(graph, 'walkRoot');
  const [history] = useField(graph, 'history');
  const [layoutTick] = useField(graph, 'layoutTick');
  const [layoutChoice, setLayoutChoice] = useField(graph, 'layoutChoice');
  const [dock, setDock] = useField(graph, 'dock');
  const [diagramChoice, setDiagram] = useField(graph, 'diagram');
  // The canvas colours each node by its status. It is off by default. The Changes mode and the status colours exclude each other.
  const [statusColour] = useField(graph, 'statusColour');
  const setStatusColour = useCallback((on: boolean) => setStatusMode(graph, on), [graph]);
  const setChanges = useCallback((on: boolean) => setChangesMode(graph, on), [graph]);
  // The review shows in place of the canvas. A page that serve did not give has no way to turn it on.
  const [review] = useField(graph, 'review');
  // The sign-off review and the status review exclude each other. The review that turns on turns the other off.
  const setReview = useCallback((on: boolean) => patchGraph(graph, on ? { review: true, statusReview: false } : { review: false }), [graph]);
  const [statusReview] = useField(graph, 'statusReview');
  const setStatusReview = useCallback((on: boolean) => setStatusReviewMode(graph, on), [graph]);
  const [sort, setSort] = useField(graph, 'sort');
  const [panel, setPanel] = useField(graph, 'panel');
  const [open] = useField(graph, 'open');
  const [widths, setWidths] = useField(graph, 'widths');
  const selectSeq = useAppStore((s) => s.graphs[graph].selectSeq);

  // The nodes of the scope, before the filters.
  const scopeIds = useMemo<string[]>(() => {
    if (!scope) return [];
    if (scope.type === 'all') return model.nodes.map((n) => n.id);
    return Array.from(Core.computeScope(index, { id: scope.id, maxDepth: depth }).ids);
  }, [scope, depth, index, model]);

  // The diagrams of the node of the scope, and the one that the Graph view shows. A scope that is no node, or whose
  // kind owns no diagram of the choice, shows the graph.
  // The diagrams come from the current model. The index of the Changes mode holds removed nodes and their old edges, which no diagram may show.
  const diagramIndex = useMemo(() => (changes ? Core.buildIndex(plain) : index), [changes, plain, index]);
  const scopeDiagrams = useMemo(() => (scope?.type === 'node' ? Core.nodeDiagrams(diagramIndex, scope.id) : []), [scope, diagramIndex]);
  const activeDiagram = scopeDiagrams.find((d) => d.id === diagramChoice) ?? null;

  // The nodes that the facets count: the walk when one is on the canvas, else the scope.
  const baseIds = useMemo<string[]>(() => (walk ? Array.from(walk.shown) : scopeIds), [walk, scopeIds]);
  // The search box shows each key at once. The views and the counts apply the text after the input, so a fast typist never waits for a filter of the whole graph.
  // The stored filters and the address keep the text of the box.
  const deferredQ = useDeferredValue(filters.q);
  const searchPending = deferredQ !== filters.q;
  // Each key makes a new `filters` object. The views keep the same object until the deferred text or another filter changes, so a key that the views wait for filters nothing and counts nothing again.
  const otherFilters = JSON.stringify({ ...filters, q: '' });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const viewFilters = useMemo(() => ({ ...filters, q: deferredQ }), [otherFilters, deferredQ]);
  const filteredIds = useMemo(() => Core.applyFilters(index, baseIds, viewFilters), [index, baseIds, viewFilters]);
  // The canvas shows the whole walk, or the filtered scope. The table follows the canvas.
  const canvasIds = useMemo(() => (walk ? baseIds : filteredIds), [walk, baseIds, filteredIds]);
  const canvasSet = useMemo(() => new Set(canvasIds), [canvasIds]);
  const canvasEdges = useMemo<VEdge[]>(() => Core.scopedEdges(index, canvasSet), [index, canvasSet]);
  const tableIds = filteredIds;

  const select = useCallback(
    (id: string | null, opts?: { panel?: Panel }) => {
      patchGraph(graph, (g) => ({
        selected: id,
        selectedEdge: null,
        ...(id ? { open: revealed(index, g.open, id), selectSeq: g.selectSeq + 1, ...(opts?.panel ? { panel: opts.panel } : {}) } : {}),
      }));
    },
    [graph, index],
  );

  const selectEdge = useCallback(
    (edge: VEdge | null) => {
      // Each pick of an edge counts as a pick, so a pick of the same edge again opens the sheet again.
      patchGraph(graph, (g) => (edge ? { selectedEdge: edge, selected: null, panel: 'details', selectSeq: g.selectSeq + 1 } : { selectedEdge: null }));
    },
    [graph],
  );

  // A new scope, a new walk and a new layout drop the stored viewport, so the canvas fits.
  const setScope = useCallback(
    (next: Scope) => {
      patchGraph(graph, (g) => ({ scope: next, walk: null, walkRoot: null, history: [], depth: null, viewport: {}, layoutTick: g.layoutTick + 1 }));
      if (next && next.type === 'node') select(next.id);
    },
    [graph, select],
  );

  const commit = useCallback(
    (next: Walk | null) => {
      patchGraph(graph, (g) => ({ history: [...g.history.slice(-49), walk], walk: next, diagram: null }));
    },
    [graph, walk],
  );

  const startFrom = useCallback(
    (id: string) => {
      patchGraph(graph, (g) => ({ scope: null, history: [], walk: Core.walkStart([id]), walkRoot: id, viewport: {}, layoutTick: g.layoutTick + 1, diagram: null }));
      select(id);
    },
    [graph, select],
  );

  const expand = useCallback(
    (id: string, filter?: { k?: string; dir?: string; kind?: string }) => {
      const base = walk ?? Core.walkStart(canvasIds);
      const { walk: next, added } = Core.walkExpand(index, base, id, filter);
      if (!added.length) return [] as string[];
      commit(next);
      return added;
    },
    [walk, canvasIds, index, commit],
  );

  const collapse = useCallback(
    (id: string) => {
      if (!walk) return;
      commit(Core.walkCollapse(walk, id));
    },
    [walk, commit],
  );

  const hide = useCallback(
    (id: string) => {
      const base = walk ?? Core.walkStart(canvasIds);
      commit(Core.walkHide(base, id));
      if (selected === id) setSelected(null);
    },
    [walk, canvasIds, commit, selected, setSelected],
  );

  const undo = useCallback(() => {
    patchGraph(graph, (g) => (g.history.length ? { walk: g.history[g.history.length - 1], history: g.history.slice(0, -1) } : {}));
  }, [graph]);

  const resetWalk = useCallback(() => {
    patchGraph(graph, (g) => ({ walk: null, walkRoot: null, history: [], viewport: {}, layoutTick: g.layoutTick + 1 }));
  }, [graph]);

  // The Show the changes action. It keeps the scope, or takes the whole graph when there is none.
  // It sets the Change filter to new, changed and removed, and draws those nodes with their direct neighbours.
  const showChanges = useCallback(() => {
    patchGraph(graph, (g) => {
      const next: Scope = g.scope ?? { type: 'all' };
      const ids = next.type === 'all' ? model.nodes.map((n) => n.id) : Array.from(Core.computeScope(index, { id: next.id, maxDepth: g.depth }).ids);
      const filters = { ...g.filters, changes: ['new', 'changed', 'removed'] };
      const kept = Core.applyFilters(index, ids, filters);
      return { scope: next, filters, walk: Core.changeWalk(index, kept), walkRoot: null, history: [], viewport: {}, layoutTick: g.layoutTick + 1, diagram: null };
    });
  }, [graph, index, model]);

  const relayout = useCallback(() => patchGraph(graph, (g) => ({ viewport: {}, layoutTick: g.layoutTick + 1 })), [graph]);
  const toggleOpen = useCallback(
    (key: string) => {
      patchGraph(graph, (g) => {
        const next = new Set(g.open);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return { open: next };
      });
    },
    [graph],
  );

  // The canvas positions of each mode. A switch between Graph and Cards keeps the walk and the
  // positions of each mode.
  const positions = positionsOf(graph);

  // The viewport of the canvas. It is not reactive, because a pan must not render the viewer.
  const viewportOf = useCallback((mode: CanvasMode) => useAppStore.getState().graphs[graph]?.viewport[mode], [graph]);
  const saveViewport = useCallback(
    (mode: CanvasMode, vp: Viewport) => patchGraph(graph, (g) => ({ viewport: { ...g.viewport, [mode]: vp } })),
    [graph],
  );

  return {
    model,
    index,
    scope,
    setScope,
    depth,
    setDepth,
    filters,
    // The filters that the views apply. The text of the search is the deferred text.
    viewFilters,
    // The views show the result of an earlier search text while the page applies the new one.
    searchPending,
    setFilters,
    view,
    setView,
    selected,
    select,
    selectedEdge,
    selectEdge,
    selectSeq,
    walk,
    walkRoot,
    canUndo: history.length > 0,
    undo,
    expand,
    collapse,
    hide,
    startFrom,
    resetWalk,
    showChanges,
    layoutTick,
    relayout,
    dock,
    setDock,
    diagramIndex,
    scopeDiagrams,
    activeDiagram,
    setDiagram,
    statusColour: statusColour && !changes && !!model.profile.status,
    setStatusColour,
    changes,
    setChanges,
    diff: changes ? graphDiff : undefined,
    review,
    setReview,
    statusReview,
    setStatusReview,
    sort,
    setSort,
    panel,
    setPanel,
    open,
    toggleOpen,
    scopeIds,
    baseIds,
    canvasIds,
    canvasSet,
    canvasEdges,
    tableIds,
    filteredCount: filteredIds.length,
    positions,
    graph,
    layoutChoice,
    setLayoutChoice,
    widths,
    setWidths,
    viewportOf,
    saveViewport,
  };
}

export type Viewer = ReturnType<typeof useViewer>;
