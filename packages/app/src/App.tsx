// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
import { useMemo, useRef, useState, useEffect } from 'react';
import { usePanelRef } from 'react-resizable-panels';
import { ArrowLeft, ChevronDown, ClipboardCheck, GitCompare, Info, Layers, ListChecks, ListTree, Menu, Monitor, Moon, Network, Palette, RotateCcw, Sun, Table2, TriangleAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Canvas, type CenterTarget } from '@/components/canvas';
import { DetailsPanel, ExpandPanel } from '@/components/details-panel';
import { DiagramCanvas, DiagramSwitch } from '@/components/diagram-view';
import { FilterBar } from '@/components/filter-bar';
import { ChangeCounts, KindDot, StatusTreeCounts } from '@/components/kind';
import { TableView } from '@/components/table-view';
import { ThemeSwitch } from '@/components/theme-switch';
import { TreePanel } from '@/components/tree-panel';
import { BaseControl } from '@/components/base-control';
import { DecisionDashboard, DecisionsEntry } from '@/components/decision-dashboard';
import { ReviewPanel, ReviewToggle, SignoffBar, useReviewAvailable } from '@/components/signoff-review';
import { StatusReviewPanel, StatusReviewToggle } from '@/components/status-review';
import { incomingCrossLinks, kindColorCss, workspaceViews, type PageDiff, type WorkspaceData } from '@semspec/core';
import { fetchDiff } from '@/lib/base-source';
import { Core, setProfile, type Model } from '@/lib/core';
import { useLayout } from '@/lib/use-phone';
import { TREE_PANEL } from '@/lib/breakpoint';
import { useTheme } from '@/lib/use-theme';
import type { ThemeChoice } from '@/lib/theme';
import { useViewer, type View, type Viewer } from '@/lib/use-viewer';
import { attachAddress } from '@/lib/address';
import { hasDecisionsToken } from '@/lib/decisions-source';
import { loadDecisions, useDecisionsStore } from '@/lib/decisions-store';
import { onLiveReload, useLiveError } from '@/lib/live';
import { loadSignoff, useSignoffStore } from '@/lib/signoff-store';
import { attachPersistence, diffOfView, hydrate, loadDiff, patchGraph, resetStored, setActive, useAppStore, type GraphState } from '@/lib/store';
import { WorkspaceContext, type WorkspaceApi } from '@/lib/workspace';
import { cn } from '@/lib/utils';

// The toggle of the Changes mode. Without a base it is off, and a tooltip says why.
function ChangesToggle({ v }: { v: Viewer }) {
  const hasDiff = useAppStore((s) => s.diff.base !== null && !!diffOfView(s.diff, v.graph));
  const choose = useAppStore((s) => s.diff.choose);
  const toggle = (
    <Toggle variant="outline" size="sm" pressed={v.changes} disabled={!hasDiff} onPressedChange={v.setChanges} aria-label="Colour the nodes by change">
      <GitCompare /> Changes
    </Toggle>
  );
  if (hasDiff) return toggle;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" data-testid="changes-disabled" />}>{toggle}</TooltipTrigger>
      <TooltipContent>{choose ? 'The Changes mode needs a base. Pick a base to compare with.' : 'The Changes mode needs a base. Build the page with --base <revision>.'}</TooltipContent>
    </Tooltip>
  );
}

function ScopeControl({ v }: { v: Viewer }) {
  if (v.scope?.type === 'node') {
    const n = v.index.byId.get(v.scope.id)!;
    return (
      <span className="inline-flex h-7 min-w-0 pointer-coarse:h-10 max-w-[min(28rem,100%)] items-center gap-1.5 rounded-md border bg-secondary pr-0.5 pl-2 text-[13px]" data-testid="scope-chip">
        <span className="shrink-0 text-muted-foreground">Scope</span>
        <KindDot kind={n.kind} />
        <span className="truncate font-medium" title={n.id}>{n.title}</span>
        <Button variant="ghost" size="icon-xs" className="pointer-coarse:size-10" aria-label="Remove the scope" onClick={() => v.setScope(null)}>
          <X />
        </Button>
      </span>
    );
  }
  if (v.walk && v.walkRoot) {
    const n = v.index.byId.get(v.walkRoot)!;
    return (
      <span className="inline-flex h-7 min-w-0 pointer-coarse:h-10 max-w-[min(28rem,100%)] items-center gap-1.5 rounded-md border bg-secondary pr-0.5 pl-2 text-[13px]" data-testid="scope-chip">
        <span className="shrink-0 text-muted-foreground">Walk from</span>
        <KindDot kind={n.kind} />
        <span className="truncate font-medium">{n.title}</span>
        <Button variant="ghost" size="icon-xs" className="pointer-coarse:size-10" aria-label="Clear the walk" onClick={v.resetWalk}>
          <X />
        </Button>
      </span>
    );
  }
  if (v.scope?.type === 'all') {
    return (
      <span className="inline-flex h-7 min-w-0 pointer-coarse:h-10 max-w-[min(28rem,100%)] items-center gap-1.5 rounded-md border bg-secondary pr-0.5 pl-2 text-[13px] whitespace-nowrap" data-testid="scope-chip">
        <span className="truncate font-medium" title="Whole graph">Whole graph</span>
        <Button variant="ghost" size="icon-xs" className="pointer-coarse:size-10" aria-label="Remove the scope" onClick={() => v.setScope(null)}>
          <X />
        </Button>
      </span>
    );
  }
  return (
    <Button variant="outline" size="sm" className="shrink-0 whitespace-nowrap pointer-coarse:h-10" onClick={() => v.setScope({ type: 'all' })}>
      Whole graph
    </Button>
  );
}

// The number of start nodes that the welcome page shows when the profile names no entry kind.
const FALLBACK_STARTS = 8;

// The start page. The profile names the kind to start from. Without it, the start page lists
// the nodes with the most children.

function Welcome({ v, onStart }: { v: Viewer; onStart?: () => void }) {
  const entry = v.model.profile.entry;
  const kind = entry?.kind;
  const childKind = entry?.childKind;
  // The singular of the count text. The profile gives the plural in `countLabel`.
  const childOne = childKind ? Core.KIND_LABEL[childKind].toLowerCase() : 'child';
  const unplaced = v.model.stats.unplacedLive;
  const starts = v.model.nodes
    .filter((n) => (kind ? n.kind === kind : Core.kindSpec(n.kind)?.role === 'hierarchy'))
    .map((n) => ({ n, count: (v.index.scopeChildren.get(n.id) ?? []).filter((c) => !childKind || v.index.byId.get(c)!.kind === childKind).length }))
    .sort((a, b) => b.count - a.count);
  // A profile with an entry kind lists every node of that kind. The fallback lists the largest hierarchy nodes only.
  const shown = kind ? starts : starts.slice(0, FALLBACK_STARTS);
  const left = starts.length - shown.length;
  return (
    <div className="flex h-full overflow-auto p-8" data-testid="welcome">
      <div className="m-auto flex w-full max-w-xl flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{entry?.title ?? 'Pick a node to see what it contains'}</h2>
          <p className="text-sm text-muted-foreground">{kind ? 'Select a node in the tree, or start with one below.' : 'Select a node in the tree, or start with one of the largest.'} The scope shows the node, everything below it, and the linked nodes that connect to it.</p>
        </div>
        <div className="grid gap-1.5">
          {shown.map(({ n, count }) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                onStart?.();
                v.setScope({ type: 'node', id: n.id });
              }}
              className="@container flex items-center gap-3 rounded-lg border bg-card px-3 py-2 text-left text-[13px] transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <KindDot kind={n.kind} className="size-2.5" />
              <span className="min-w-16 flex-1 truncate font-medium">{n.title}</span>
              {v.changes && <ChangeCounts counts={Core.changesBelow(v.index, n.id)} />}
              {v.statusColour && <StatusTreeCounts counts={Core.statusCountsBelow(v.index, n.id)} />}
              <span className="text-xs text-muted-foreground tabular-nums">{Core.countText(count, childOne, entry?.countLabel ?? 'children')}</span>
            </button>
          ))}
        </div>
        {v.changes && (
          <div>
            <Button onClick={v.showChanges}>Show the changes</Button>
          </div>
        )}
        {left > 0 && <p className="text-xs text-muted-foreground">{left} more in the tree.</p>}
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {unplaced > 0 && (
            <span className="inline-flex items-center gap-1.5 text-warn">
              <TriangleAlert className="size-3.5" />
              {Core.countText(unplaced, 'live node is', 'live nodes are')} not placed under {unplaced === 1 ? 'its' : 'their'} parent kind. See the warning groups in the tree.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function CenterView({ v, onStart, center, onCentered }: { v: Viewer; onStart?: () => void; center?: CenterTarget | null; onCentered?: (seq: number) => void }) {
  // The review shows in place of the canvas. A stored review state does nothing on a page that has no review.
  const reviewAvailable = useReviewAvailable(v.graph);
  // The status review shows on every page. Only its state control needs serve.
  if (v.review && reviewAvailable) return <ReviewPanel v={v} />;
  if (!v.scope && !v.walk) return <Welcome v={v} onStart={onStart} />;
  if (v.view === 'table') return <TableView v={v} />;
  const mode = v.view === 'cards' ? 'cards' : 'graph';
  // The Graph view of a node that owns a diagram can show the diagram in place of the graph.
  const switchable = mode === 'graph' && v.scopeDiagrams.length > 0;
  const canvas = switchable && v.activeDiagram ? <DiagramCanvas v={v} diagram={v.activeDiagram} /> : <Canvas key={mode} v={v} mode={mode} center={center} onCentered={onCentered} />;
  const body = !v.dock ? (
    canvas
  ) : (
    <ResizablePanelGroup orientation="vertical">
      <ResizablePanel defaultSize="62%" minSize="25%">
        {canvas}
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize="38%" minSize="15%">
        <TableView v={v} compact />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
  if (!switchable) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <DiagramSwitch v={v} />
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}

interface Focus {
  node: string;
  seq: number;
  // A jump centers the node on the canvas. Back does not.
  center: boolean;
}

// The time that a pick waits before it opens a sheet. A double click inside this time opens no sheet.
const DOUBLE_CLICK_MS = 300;

// The workspace state: the trail of jumps. The store holds the active view and the state of each view.
export function App({ data, diff }: { data: WorkspaceData; diff?: PageDiff }) {
  // The store loads the stored state and the hash once for each workspace, before the first render of a graph.
  const [loaded, setLoaded] = useState<WorkspaceData | null>(null);
  if (loaded !== data) {
    hydrate(data, undefined, diff);
    setLoaded(data);
  }
  // A new base reads the diff again from the server. The base comes from the choice, the link or the stored state.
  const wanted = useAppStore((s) => s.base);
  const shown = useAppStore((s) => s.diff.base);
  useEffect(() => {
    if (wanted !== shown) void loadDiff(fetchDiff);
  }, [wanted, shown]);
  // A page that serve gave reads the decisions. A page with no token of serve has no dashboard.
  useEffect(() => {
    void loadDecisions();
  }, [data]);
  // A page that serve gave reads the sign-offs when a graph takes them. A page with no token of serve has no review.
  // The page reads the list again after each reload event of serve.
  const takesSignoff = data.graphs.some((g) => g.model.profile.signoff !== undefined);
  useEffect(() => {
    if (!takesSignoff) return undefined;
    void loadSignoff();
    return onLiveReload(() => {
      useSignoffStore.setState({ since: {} });
      void loadSignoff();
    });
  }, [data, takesSignoff]);
  const dashboard = useAppStore((s) => s.dashboard);
  const decisionsStatus = useDecisionsStore((s) => s.status);
  const showDashboard = dashboard && hasDecisionsToken() && decisionsStatus !== 'unavailable';
  useEffect(() => {
    const detach = attachPersistence();
    const detachAddress = attachAddress();
    return () => {
      detachAddress();
      detach();
    };
  }, [data]);
  const activeId = useAppStore((s) => s.active);
  const epoch = useAppStore((s) => s.epoch);
  const [trail, setTrail] = useState<{ view: string; node: string | null; viewport: GraphState['viewport'] }[]>([]);
  const [focus, setFocus] = useState<Focus | null>(null);
  const seq = useRef(0);
  const incoming = useMemo(() => incomingCrossLinks(data.graphs), [data]);
  const nodes = useMemo(() => new Map(data.graphs.map((g) => [g.id, new Map(g.model.nodes.map((n) => [n.id, n]))])), [data]);
  const views = useMemo(() => workspaceViews(data), [data]);
  const view = views.find((v) => v.id === activeId) ?? views[0];
  // The profile is global for the app. The view that shows is the only one that reads it.
  setProfile(view.model.profile);

  // A cross link names a graph. It opens in the first view of the graph.
  const jumpFrom = (target: string, node: string, from: string | null) => {
    // The trail keeps the canvas viewport of the source view, so Back returns to the same place.
    setTrail((t) => [...t, { view: activeId, node: from, viewport: useAppStore.getState().graphs[activeId]?.viewport ?? {} }]);
    setActive((views.find((v) => v.graph === target) ?? view).id);
    setFocus({ node, seq: ++seq.current, center: true });
  };
  const last = trail[trail.length - 1];
  const root: Omit<WorkspaceApi, 'jump'> & { jumpFrom: typeof jumpFrom } = {
    graphs: data.graphs,
    views,
    activeId,
    setActive: (id) => {
      setTrail([]);
      setFocus(null);
      setActive(id);
    },
    jumpFrom,
    back: () => {
      if (!last) return;
      setTrail((t) => t.slice(0, -1));
      patchGraph(last.view, { viewport: last.viewport });
      setActive(last.view);
      setFocus(last.node ? { node: last.node, seq: ++seq.current, center: false } : null);
    },
    canBack: trail.length > 0,
    backLabel: last ? views.find((v) => v.id === last.view)?.label : undefined,
    incoming: (node) => incoming.get(view.graph)?.get(node) ?? [],
    nodeOf: (g, node) => nodes.get(g)?.get(node),
    resetView: () => {
      setTrail([]);
      setFocus(null);
      resetStored();
    },
  };
  return (
    <>
      {showDashboard ? <DecisionDashboard data={data} /> : <GraphApp key={`${view.id}:${epoch}`} graph={view.id} label={view.label} model={view.model} root={root} focus={focus} />}
      <LiveError />
    </>
  );
}

// The error of the last change of the files. The page keeps the last valid graph. The next valid save removes the error.
function LiveError() {
  const error = useLiveError();
  if (error === null) return null;
  return (
    <div role="alert" data-testid="live-error" className="fixed right-3 bottom-10 z-50 max-h-64 w-[min(40rem,calc(100%-1.5rem))] overflow-auto rounded-md border border-destructive bg-card p-3 text-xs shadow-lg">
      <div className="mb-1 flex items-center gap-1.5 font-semibold text-destructive">
        <TriangleAlert className="size-3.5" /> The files changed and are not valid
      </div>
      <div className="mb-1 text-muted-foreground">The page shows the last valid graph. Save a valid file to remove this message.</div>
      <pre className="font-mono break-words whitespace-pre-wrap">{error}</pre>
    </div>
  );
}

function GraphApp({
  graph,
  label,
  model,
  root,
  focus,
}: {
  graph: string;
  label: string;
  model: Model;
  root: Omit<WorkspaceApi, 'jump'> & { jumpFrom: (graph: string, node: string, from: string | null) => void };
  focus: Focus | null;
}) {
  const v = useViewer(model, graph);
  const ws: WorkspaceApi = { ...root, jump: (graph, node) => root.jumpFrom(graph, node, v.selected) };
  // A jump or a Back selects the node. The scope shows the node when the canvas does not.
  useEffect(() => {
    if (!focus || !v.index.byId.has(focus.node)) return;
    if (v.canvasSet.has(focus.node)) v.select(focus.node, { panel: 'details' });
    else v.setScope({ type: 'node', id: focus.node });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  const active = v.scope || v.walk;
  // The canvas centers the node of a jump once. A later render or a new canvas does not center it again.
  const centered = useRef(0);
  const center = focus?.center && focus.seq !== centered.current ? { node: focus.node, seq: focus.seq } : null;
  // The nodes of the scope that have no source, when the profile has a source field.
  const noSource = active ? Core.missingSource(v.index, v.baseIds) : null;
  const status = `${Core.countText(v.canvasIds.length, 'node', 'nodes')} · ${Core.countText(v.canvasEdges.length, 'edge', 'edges')}${v.walk ? ' · walk' : ''}${noSource ? ` · ${noSource.missing} of ${noSource.total} without a source` : ''}`;

  // Below 768 px the tree and the details panel open as sheets. Below 1280 px the details panel opens as a sheet.
  const layout = useLayout();
  // The theme listeners (system colour, other tabs) run at each width, also when no switch or menu shows.
  useTheme();
  const phone = layout === 'phone';
  const sheets = layout !== 'wide';
  const [treeOpen, setTreeOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const treeRef = usePanelRef();
  const firstSeq = useRef(v.selectSeq);
  // A pick in the start list or in the tree side panel sets the scope. The canvas shows then, not the details.
  const skipOpen = useRef(false);
  // A pick opens the details sheet after the double-click interval. A double click on the canvas cancels it,
  // so the backdrop of the sheet does not take the second click of the double click.
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelOpen = () => {
    if (openTimer.current !== null) clearTimeout(openTimer.current);
    openTimer.current = null;
  };
  useEffect(() => cancelOpen, []);
  // A pick of a node or an edge opens the details sheet. A pick in the tree sheet closes the tree sheet instead.
  useEffect(() => {
    if (v.selectSeq === firstSeq.current) return;
    firstSeq.current = v.selectSeq;
    // Each pick uses the skip flag up, in each layout, so the flag does not stay for a later pick.
    const skip = skipOpen.current;
    skipOpen.current = false;
    if (!sheets || skip || v.statusReview) return;
    if (treeOpen) {
      setTreeOpen(false);
      return;
    }
    cancelOpen();
    openTimer.current = setTimeout(() => {
      openTimer.current = null;
      setDetailsOpen(true);
    }, DOUBLE_CLICK_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.selectSeq]);
  // A sheet does not stay open after the layout changes. The first render is not a change.
  const lastLayout = useRef(layout);
  useEffect(() => {
    if (lastLayout.current === layout) return;
    lastLayout.current = layout;
    skipOpen.current = false;
    cancelOpen();
    setTreeOpen(false);
    setDetailsOpen(false);
    // The tree panel keeps its place in the page, so it takes the size of the new layout with a call.
    if (layout !== 'phone') treeRef.current?.resize(TREE_PANEL[layout].defaultSize);
  }, [layout]);

  const panelTitle = v.panel === 'details' ? 'Details' : 'Neighbours';
  // The header shows the label of the graph and no counts. In the medium layout with more than 1 view, the view button shows the label, so the header has no subtitle.
  const subtitle = layout === 'medium' && ws.views.length > 1 && !v.statusReview ? undefined : label;
  const backText = `Back${ws.backLabel ? ` to ${ws.backLabel}` : ''}`;
  const panelBody = <ScrollArea className="min-h-0 flex-1">{v.panel === 'details' ? <DetailsPanel v={v} /> : <ExpandPanel v={v} />}</ScrollArea>;
  // The status review takes the whole page below the header. The tree, the filter bar, the canvas and the panels are not there.
  const reviewColumn = (
    <main className="min-h-0 flex-1" data-testid="review-page">
      <StatusReviewPanel v={v} />
    </main>
  );
  const mainColumn = (
    <main className="flex h-full min-h-0 flex-col" onDoubleClickCapture={cancelOpen}>
      <FilterBar v={v} />
      <div className="min-h-0 flex-1">
        <CenterView v={v} onStart={() => (skipOpen.current = true)} center={center} onCentered={(s) => (centered.current = s)} />
      </div>
      <div className="flex h-8 shrink-0 items-center gap-3 border-t bg-card px-3 text-xs text-muted-foreground" role="status" aria-live="polite">
        <span className="truncate tabular-nums">{active ? status : 'No scope'}</span>
        {active && v.view !== 'table' && !phone && (
          <Button variant={v.dock ? 'secondary' : 'ghost'} size="xs" className="ml-auto" onClick={() => v.setDock(!v.dock)}>
            <Table2 /> {v.dock ? 'Hide the table' : 'Show the table under the canvas'}
          </Button>
        )}
      </div>
    </main>
  );

  return (
    <WorkspaceContext.Provider value={ws}>
      {/* The kinds of each graph have their own colours. These variables replace those of the page. */}
      <style>{kindColorCss(model.profile)}</style>
    <TooltipProvider delay={300}>
      <div className="flex h-screen max-md:h-dvh flex-col overflow-hidden bg-background text-[13px] text-foreground">
        {phone ? (
          <PhoneHeader v={v} ws={ws} label={label} model={model} onTree={() => setTreeOpen(true)} onDetails={() => setDetailsOpen(true)} />
        ) : (
        <header className="flex h-12 shrink-0 items-center gap-4 border-b bg-card px-3 whitespace-nowrap max-xl:gap-2" data-testid="header">
          {/* Each line of the title stays on 1 line. A line that does not fit ends with an ellipsis. */}
          <div className="flex min-w-0 shrink items-center gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Network className="size-4" />
            </span>
            <div className="min-w-0 leading-tight" data-testid="header-title">
              <div className="truncate text-sm font-semibold">Semspec</div>
              {subtitle !== undefined && (
                <div className="truncate text-[11px] text-muted-foreground" title={subtitle} data-testid="graph-label">
                  {subtitle}
                </div>
              )}
            </div>
          </div>
          {ws.views.length > 1 && !v.statusReview && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" aria-label="Views" title={label} className="min-w-0 shrink" />}>
                <Layers /> <span className="truncate">{label}</span> <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup value={ws.activeId} onValueChange={(id: string) => ws.setActive(id)}>
                  {ws.views.map((x) => (
                    <DropdownMenuRadioItem key={x.id} value={x.id}>
                      {x.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {ws.canBack && !v.statusReview && (
            // In the medium layout the button shows only Back, so the scope chip keeps its room. The hover text names the view.
            <Button variant="outline" size="sm" className={cn(!sheets && 'min-w-0 shrink')} title={backText} aria-label={backText} onClick={ws.back}>
              <ArrowLeft /> <span className="truncate">{sheets ? 'Back' : backText}</span>
            </Button>
          )}
          {!v.statusReview && <ScopeControl v={v} />}
          <div className="ml-auto flex shrink-0 items-center gap-3 max-xl:gap-2">
            {!sheets && !v.statusReview && model.profile.status && (
              <Toggle variant="outline" size="sm" pressed={v.statusColour} onPressedChange={v.setStatusColour} aria-label={`Colour the nodes by ${model.profile.status.label.toLowerCase()}`}>
                <Palette /> {model.profile.status.label}
              </Toggle>
            )}
            {!sheets && !v.statusReview && <ChangesToggle v={v} />}
            {!sheets && !v.statusReview && <ReviewToggle v={v} />}
            {!sheets && <StatusReviewToggle v={v} />}
            {!v.statusReview && (
              <>
                <BaseControl className="shrink" />
                <DecisionsEntry compact={sheets} />
                <Tabs value={v.view} onValueChange={(val) => v.setView(val as View)}>
                  <TabsList aria-label="View">
                    <TabsTrigger value="graph">Graph</TabsTrigger>
                    <TabsTrigger value="cards">Cards</TabsTrigger>
                    <TabsTrigger value="table">Table</TabsTrigger>
                  </TabsList>
                </Tabs>
              </>
            )}
            {!sheets ? (
              <ThemeSwitch />
            ) : (
              !v.statusReview && (
                <Button variant="outline" size="icon-sm" aria-label="Open the details" onClick={() => setDetailsOpen(true)}>
                  <Info />
                </Button>
              )
            )}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label="Menu" />}>
                <Menu />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {sheets ? (
                  <MenuItems v={v} ws={ws} model={model} />
                ) : (
                  <DropdownMenuItem onClick={ws.resetView}>
                    <RotateCcw /> Reset the view
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        )}
        {v.statusReview ? (
          reviewColumn
        ) : phone ? (
          <div className="min-h-0 flex-1">{mainColumn}</div>
        ) : (
        // The group stays mounted between the medium and the wide layout, so the tree search and the table state stay.
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel panelRef={treeRef} {...TREE_PANEL[layout === 'medium' ? 'medium' : 'wide']} className="bg-sidebar" data-testid="tree-column">
            <TreePanel v={v} onPick={sheets ? () => (skipOpen.current = true) : undefined} />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel {...(sheets ? {} : { defaultSize: '51%' })} minSize="30%">
            {mainColumn}
          </ResizablePanel>
          {!sheets && <ResizableHandle />}
          {!sheets && (
          <ResizablePanel defaultSize="28%" minSize="20%" maxSize="45%">
            <aside className="flex h-full min-h-0">
              <div className="flex min-w-0 flex-1 flex-col bg-card">
                <div className="flex h-9 shrink-0 items-center border-b px-4 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {panelTitle}
                </div>
                {panelBody}
              </div>
              <nav aria-label="Side panels" className="flex w-10 shrink-0 flex-col items-center gap-1 border-l bg-sidebar py-2">
                {(
                  [
                    ['details', 'Details', <Info key="i" />],
                    ['expand', 'Neighbours and expand', <Network key="n" />],
                  ] as const
                ).map(([key, label, icon]) => (
                  <Tooltip key={key}>
                    <TooltipTrigger
                      render={<Button variant={v.panel === key ? 'secondary' : 'ghost'} size="icon-sm" aria-label={label} aria-pressed={v.panel === key} onClick={() => v.setPanel(key)} className={cn(v.panel === key && 'text-primary')} />}
                    >
                      {icon}
                    </TooltipTrigger>
                    <TooltipContent side="left">{label}</TooltipContent>
                  </Tooltip>
                ))}
              </nav>
            </aside>
          </ResizablePanel>
          )}
        </ResizablePanelGroup>
        )}
        <SignoffBar v={v} />
        {phone && (
            <Sheet open={treeOpen} onOpenChange={setTreeOpen}>
              <SheetContent side="left" className="w-[88vw] gap-0 bg-sidebar" data-testid="tree-sheet">
                <SheetHeader className="border-b py-3 pr-12">
                  <SheetTitle>Tree</SheetTitle>
                </SheetHeader>
                <div className="min-h-0 flex-1">
                  <TreePanel v={v} />
                </div>
              </SheetContent>
            </Sheet>
        )}
        {sheets && (
            <Sheet open={detailsOpen} onOpenChange={setDetailsOpen}>
              <SheetContent side="right" className="w-[92vw] gap-0 bg-card" data-testid="details-sheet">
                <SheetHeader className="gap-2 border-b py-3 pr-12">
                  <SheetTitle>{panelTitle}</SheetTitle>
                  <Tabs value={v.panel} onValueChange={(val) => v.setPanel(val as 'details' | 'expand')}>
                    <TabsList aria-label="Side panels" className={cn('w-full', phone && 'group-data-horizontal/tabs:h-12')}>
                      <TabsTrigger value="details">Details</TabsTrigger>
                      <TabsTrigger value="expand">Neighbours</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </SheetHeader>
                {panelBody}
              </SheetContent>
            </Sheet>
        )}
      </div>
    </TooltipProvider>
    </WorkspaceContext.Provider>
  );
}

// The items of the header menu below 1280 px: the status colour, the Changes mode, the review, the theme and the reset of the view.
function MenuItems({ v, ws, model }: { v: Viewer; ws: WorkspaceApi; model: Model }) {
  const { choice, setChoice } = useTheme();
  const status = model.profile.status;
  const hasDiff = useAppStore((s) => s.diff.base !== null && !!diffOfView(s.diff, v.graph));
  const reviewAvailable = useReviewAvailable(v.graph);
  return (
    <>
      {status && !v.statusReview && (
        <DropdownMenuCheckboxItem checked={v.statusColour} onCheckedChange={v.setStatusColour}>
          <Palette /> Colour by {status.label.toLowerCase()}
        </DropdownMenuCheckboxItem>
      )}
      {!v.statusReview && (
        <DropdownMenuCheckboxItem checked={v.changes} disabled={!hasDiff} onCheckedChange={v.setChanges}>
          <GitCompare /> Colour by change{hasDiff ? '' : ' (needs a base)'}
        </DropdownMenuCheckboxItem>
      )}
      {reviewAvailable && !v.statusReview && (
        <DropdownMenuCheckboxItem checked={v.review} onCheckedChange={v.setReview} data-testid="review-menu-item">
          <ClipboardCheck /> Review
        </DropdownMenuCheckboxItem>
      )}
      <DropdownMenuCheckboxItem checked={v.statusReview} onCheckedChange={v.setStatusReview} data-testid="status-review-menu-item">
        <ListChecks /> Status review
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={choice} onValueChange={(c: string) => setChoice(c as ThemeChoice)}>
          <DropdownMenuRadioItem value="light"><Sun /> Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark"><Moon /> Dark</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system"><Monitor /> System</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={ws.resetView}>
        <RotateCcw /> Reset the view
      </DropdownMenuItem>
    </>
  );
}

// The header below 768 px. The tree and the details panel open from 2 buttons. The view menu, the
// status colour and the theme are in a menu. The view tabs, the scope and the base share a second row. It wraps only when it does not fit.
function PhoneHeader({
  v,
  ws,
  label,
  model,
  onTree,
  onDetails,
}: {
  v: Viewer;
  ws: WorkspaceApi;
  label: string;
  model: Model;
  onTree: () => void;
  onDetails: () => void;
}) {
  return (
    <header className="flex shrink-0 flex-col gap-1.5 border-b bg-card px-2 py-1.5" data-testid="phone-header">
      <div className="flex items-center gap-1.5">
        {!v.statusReview && (
          <Button variant="outline" size="icon" className="pointer-coarse:size-10" aria-label="Open the tree" onClick={onTree}>
            <ListTree />
          </Button>
        )}
        <div className="min-w-0 flex-1 px-1 leading-tight">
          <div className="truncate text-sm font-semibold">Semspec</div>
          <div className="truncate text-[11px] text-muted-foreground" title={label} data-testid="graph-label">
            {label}
          </div>
        </div>
        {!v.statusReview && (
          <Button variant="outline" size="icon" className="pointer-coarse:size-10" aria-label="Open the details" onClick={onDetails}>
            <Info />
          </Button>
        )}
        {!v.statusReview && <DecisionsEntry phone />}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="icon" className="pointer-coarse:size-10" aria-label="Menu" />}>
            <Menu />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {ws.views.length > 1 && (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Views</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={ws.activeId} onValueChange={(id: string) => ws.setActive(id)}>
                    {ws.views.map((x) => (
                      <DropdownMenuRadioItem key={x.id} value={x.id}>
                        {x.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
              </>
            )}
            {ws.canBack && (
              <DropdownMenuItem onClick={ws.back}>
                <ArrowLeft /> Back{ws.backLabel ? ` to ${ws.backLabel}` : ''}
              </DropdownMenuItem>
            )}
            <MenuItems v={v} ws={ws} model={model} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!v.statusReview && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="phone-header-row2">
          <Tabs value={v.view} onValueChange={(val) => v.setView(val as View)} className="shrink-0">
            <TabsList aria-label="View" className="w-fit pointer-coarse:group-data-horizontal/tabs:h-12">
              <TabsTrigger value="graph">Graph</TabsTrigger>
              <TabsTrigger value="cards">Cards</TabsTrigger>
              <TabsTrigger value="table">Table</TabsTrigger>
            </TabsList>
          </Tabs>
          <ScopeControl v={v} />
          <BaseControl className="pointer-coarse:h-10" />
        </div>
      )}
    </header>
  );
}
