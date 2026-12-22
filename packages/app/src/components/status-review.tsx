// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The status review: a person goes through the nodes of the view 1 by 1, reads the title and the statement, optionally expands the
// full node, and sets its lifecycle state. The nodes come in the order of the Table view. A state change is a pending decision of
// the sign-off review, so the bar of that review commits it. A built page and a page with no server show the items with no state control.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ListChecks, TriangleAlert, Undo2, X } from 'lucide-react';
import { allowedStates, decisionBlock, graphPayload, pendingStateOf } from '@semspec/core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Toggle } from '@/components/ui/toggle';
import { DetailsPanel, Text } from '@/components/details-panel';
import { KindBadge } from '@/components/kind';
import { tableOrder } from '@/components/table-view';
import { Core } from '@/lib/core';
import { cn } from '@/lib/utils';
import { setNodeState, stateKey, useSignoffStore, withdrawNodeState } from '@/lib/signoff-store';
import { graphOfView, patchGraph, useAppStore } from '@/lib/store';
import type { Viewer } from '@/lib/use-viewer';

// The ids of the nodes that the review goes through, in the order of the Table view.
// A view with no scope and no walk has an empty table, so the review takes every node of the graph, with the filters of the view.
export function reviewIds(v: Viewer): string[] {
  const base = v.scope || v.walk ? v.tableIds : Core.applyFilters(v.index, v.model.nodes.map((n) => n.id), v.filters);
  // A node of a kind with the role part or check has no lifecycle state, so it is not in the review.
  const kinds = new Map(v.model.nodes.map((n) => [n.id, n.kind]));
  const takes = (id: string): boolean => {
    const role = v.model.profile.kinds.find((k) => k.id === kinds.get(id))?.role;
    return role !== 'part' && role !== 'check';
  };
  return tableOrder(v, base.filter(takes));
}

// The line that names the set of the review: the scope, the kind and lifecycle filters and the number of nodes.
function setLine(v: Viewer, count: number): string {
  const scope = v.scope?.type === 'node' ? (v.index.byId.get(v.scope.id)?.title ?? v.scope.id) : v.walk && v.walkRoot ? `Walk from ${v.index.byId.get(v.walkRoot)?.title ?? v.walkRoot}` : 'Whole graph';
  const parts = [scope];
  if (v.filters.kinds.length) parts.push(`Kind: ${v.filters.kinds.map((k) => Core.KIND_LABEL[k] ?? k).join(', ')}`);
  if (v.filters.lifecycles.length) parts.push(`Lifecycle: ${v.filters.lifecycles.map((x) => Core.fieldLabel(v.model.profile.lifecycle.field, x)).join(', ')}`);
  parts.push(Core.countText(count, 'node', 'nodes'));
  return parts.join(' · ');
}

// True when the view has a filter that the link of the review does not hold. The link holds the kind filter and the lifecycle filter only.
function hasOtherFilters(v: Viewer): boolean {
  const f = v.filters;
  return (
    !!v.walk ||
    !!f.q ||
    [f.deliveries, f.modules, f.statuses, f.markers, f.changes, f.signoffs].some((x) => (x?.length ?? 0) > 0) ||
    Object.values(f.fields ?? {}).some((x) => x.length > 0)
  );
}

// The toggle of the status review in the header. Every page has it.
export function StatusReviewToggle({ v }: { v: Viewer }) {
  return (
    <Toggle variant="outline" size="sm" pressed={v.statusReview} onPressedChange={v.setStatusReview} aria-label="Go through the nodes and set their state" data-testid="status-review-toggle">
      <ListChecks /> Status review
    </Toggle>
  );
}

// True while the page can write a state change: serve gave the sign-off data for the graph.
export function useStateChangeAvailable(view: string): boolean {
  const graph = graphOfView(view);
  return useSignoffStore((s) => s.status === 'ready' && graphPayload(s.payload, graph) !== undefined);
}

// The state choice of 1 item: a button for each state that the profile allows, and the pending change with its Withdraw button.
function StateControl({ v, id, graph, fingerprint, onSet }: { v: Viewer; id: string; graph: string; fingerprint: string; onSet: (sent: string) => void }) {
  const payload = useSignoffStore((s) => s.payload);
  const key = stateKey(graph, id);
  const busy = useSignoffStore((s) => !!s.busy[key]);
  const failure = useSignoffStore((s) => s.failures[key]);
  const node = v.index.byId.get(id)!;
  const pending = pendingStateOf(payload, graph, id);
  const block = decisionBlock(payload, graph, id, v.model.files?.[id], 'state');
  const label = (state: string) => Core.fieldLabel(v.model.profile.lifecycle.field, state);
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="state-control">
      {pending && (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="pending-state">
            <Badge variant="secondary">Pending state: {label(pending.state ?? '')}</Badge>
            <span className="min-w-0 break-words text-muted-foreground">by {pending.name}. The commit in the bar saves it.</span>
          </div>
          {!pending.clean && pending.problem && (
            <div role="alert" className="flex items-start gap-1.5 text-sm break-words text-destructive" data-testid="pending-problem">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {pending.problem}
            </div>
          )}
          <div>
            <Button variant="outline" size="sm" className="pointer-coarse:h-10" disabled={busy} onClick={() => void withdrawNodeState(graph, id)}>
              <Undo2 /> Withdraw
            </Button>
          </div>
        </div>
      )}
      {block ? (
        <div className="flex items-start gap-1.5 text-sm break-words text-muted-foreground" data-testid="state-block">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {block}
        </div>
      ) : (
        <div role="group" aria-label="Set the state" className="flex flex-wrap items-center gap-2">
          {allowedStates(v.model.profile).map((state) => (
            <Button
              key={state}
              variant={pending?.state === state ? 'default' : 'outline'}
              size="sm"
              className="pointer-coarse:h-10"
              aria-pressed={pending?.state === state || (!pending && node.lifecycle === state)}
              disabled={busy || (!pending && node.lifecycle === state)}
              data-state-value={state}
              onClick={async () => {
                if (await setNodeState(graph, id, state, node.lifecycle, fingerprint)) onSet(id);
              }}
            >
              {label(state)}
            </Button>
          ))}
        </div>
      )}
      {failure && (
        <div role="alert" className="flex items-start gap-1.5 text-sm break-words text-destructive" data-testid="state-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {failure}
        </div>
      )}
    </div>
  );
}

// One card of the review: the node with its summary, the inline details and the state choice.
function ReviewCard({ v, id, graph, canChange, focused, onFocus }: { v: Viewer; id: string; graph: string; canChange: boolean; focused: boolean; onFocus: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const node = v.index.byId.get(id);
  if (!node) return null;
  const fingerprint = node.fingerprint;
  const label = (state: string) => Core.fieldLabel(v.model.profile.lifecycle.field, state);
  return (
    <Card className={cn('min-w-0', focused && 'ring-2 ring-primary')} data-testid="status-item" data-node={id} data-focused={focused ? 'true' : 'false'} onClick={onFocus}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-1.5">
          <KindBadge kind={node.kind} />
          {node.lifecycle && (
            <Badge variant="outline" data-testid="item-state">
              {label(node.lifecycle)}
            </Badge>
          )}
        </div>
        <CardTitle className="break-words">{node.title}</CardTitle>
        <code className="font-mono text-[11px] break-all text-muted-foreground">{id}</code>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {node.statement && <Text>{node.statement}</Text>}
        <div>
          <Button variant="outline" size="sm" className="pointer-coarse:h-10" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? <ChevronUp /> : <ChevronDown />} {expanded ? 'Collapse' : 'Expand'}
          </Button>
        </div>
        {expanded && (
          <div className="border-t pt-2" data-testid="item-details">
            <DetailsPanel bare v={{ ...v, selected: id, selectedEdge: null }} />
          </div>
        )}
        {canChange && fingerprint !== undefined && !node.removed && <StateControl v={v} id={id} graph={graph} fingerprint={fingerprint} onSet={() => undefined} />}
        {canChange && (fingerprint === undefined || node.removed) && <p className="text-sm text-muted-foreground">This node takes no state change.</p>}
      </CardContent>
    </Card>
  );
}

// The status review: the set line and the list of cards. The keys J and K move the focus.
export function StatusReviewPanel({ v }: { v: Viewer }) {
  const graph = graphOfView(v.graph);
  const canChange = useStateChangeAvailable(v.graph);
  // The ids come from the sort, the scope and the filters of the view. Each part that the order reads is a dependency.
  const ids = useMemo(() => reviewIds(v), [v.index, v.sort, v.tableIds, v.scope, v.walk, v.filters, v.changes]); // eslint-disable-line react-hooks/exhaustive-deps
  // The store keeps the focused card and its position for each view. A card that left the list gives its old position, or the last one.
  const current = useAppStore((s) => s.graphs[v.graph].reviewNode);
  const last = useAppStore((s) => s.graphs[v.graph].reviewPos);
  const found = current === null ? -1 : ids.indexOf(current);
  const pos = ids.length ? (found >= 0 ? found : Math.min(last, ids.length - 1)) : 0;
  const id = ids[pos] as string | undefined;
  useEffect(() => {
    if (id !== undefined) patchGraph(v.graph, { reviewNode: id, reviewPos: pos });
  }, [v.graph, id, pos]);
  // The focused card scrolls into view, also on the first render after a reload.
  useEffect(() => {
    if (id === undefined) return;
    const el = document.querySelector(`[data-testid="status-item"][data-node="${CSS.escape(id)}"]`) as HTMLElement | null;
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [id]);

  const go = (delta: number) => {
    const next = ids[Math.min(Math.max(pos + delta, 0), ids.length - 1)];
    if (next !== undefined && next !== id) patchGraph(v.graph, { reviewNode: next, reviewPos: ids.indexOf(next) });
  };
  // The key handler reads the newest `go`.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable || target.closest?.('[contenteditable]:not([contenteditable="false"])'))) return;
      const key = e.key.toLowerCase();
      if (key === 'j') goRef.current(1);
      else if (key === 'k') goRef.current(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="h-full min-h-0 overflow-y-auto overflow-x-hidden" data-testid="status-review">
      <div className="mx-auto flex w-full max-w-[720px] min-w-0 flex-col gap-3 p-4 max-md:p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Status review</h2>
          <Button variant="ghost" size="icon-xs" className="ml-auto pointer-coarse:size-10" aria-label="Close the status review" data-testid="review-close" onClick={() => v.setStatusReview(false)}>
            <X />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground" data-testid="review-set">
          {setLine(v, ids.length)}
        </p>
        {!v.scope && !v.walk && ids.length > 0 && <p className="text-xs text-muted-foreground">The view has no scope, so the review takes the nodes of the whole graph.</p>}
        {hasOtherFilters(v) && (
          <p className="text-xs text-muted-foreground" data-testid="review-filter-note">
            The link of this review holds the scope, the kind filter and the lifecycle filter. It does not hold the other filters or the walk.
          </p>
        )}
        {!canChange && (
          <p className="text-xs text-muted-foreground" data-testid="review-read-only">
            This page cannot write a file, so it shows the nodes and no state control.
          </p>
        )}
        {ids.length === 0 && <p className="text-sm text-muted-foreground">The view shows no node. Pick a scope in the tree or change the filters.</p>}
        {ids.map((x) => (
          <ReviewCard key={x} v={v} id={x} graph={graph} canChange={canChange} focused={x === id} onFocus={() => x !== id && patchGraph(v.graph, { reviewNode: x, reviewPos: ids.indexOf(x) })} />
        ))}
      </div>
    </div>
  );
}
