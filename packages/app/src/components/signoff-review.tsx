// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The review of a page that serve gave: the toggle, the list of the nodes that need a person, the review cards, and the bar with
// the Commit and Patch buttons. A page that build wrote has no token, so it has none of these. The person is the git identity
// that serve reports. The page never sends a name.
import { useMemo, useState, type ReactNode } from 'react';
import { ClipboardCheck, Copy, Download, GitCommitHorizontal, TriangleAlert, Undo2 } from 'lucide-react';
import { barLists, decisionBlock, fieldLabel, graphPayload, graphPerson, pendingCount, pendingOf, queueCounts, reviewFieldChanges, reviewMarkers, reviewQueue, signoffBadge, signoffDay, type GraphDiff, type ReviewQueue, type SignoffPendingItem, type SignoffSinceEntry } from '@semspec/core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Toggle } from '@/components/ui/toggle';
import { CheckList, ChangesSection, Text } from '@/components/details-panel';
import { ChangeTag, KindBadge, SignoffBadgeView } from '@/components/kind';
import { Core, type VNode } from '@/lib/core';
import { closePatch, commentOf, commitDecisions, decideNode, loadSince, nodeKey, openPatch, setComment, useSignoffStore, withdrawNode } from '@/lib/signoff-store';
import { diffOfView, graphOfView, openNodeInExplorer, setReviewMode, setStatusReviewMode, useAppStore, viewOfGraph } from '@/lib/store';
import type { Viewer } from '@/lib/use-viewer';
import { useLayout } from '@/lib/use-phone';
import { useWorkspace } from '@/lib/workspace';
import { cn } from '@/lib/utils';

// True when serve gives the review for the graph of the view. A page that build wrote never does.
export function useReviewAvailable(view: string): boolean {
  const graph = graphOfView(view);
  return useSignoffStore((s) => s.status === 'ready' && graphPayload(s.payload, graph) !== undefined);
}

// The toggle of the review in the header. It shows only when serve gives the review. The count is the number of pending decisions.
export function ReviewToggle({ v }: { v: Viewer }) {
  const available = useReviewAvailable(v.graph);
  const pending = useSignoffStore((s) => pendingCount(s.payload));
  if (!available) return null;
  return (
    <Toggle variant="outline" size="sm" pressed={v.review} onPressedChange={v.setReview} aria-label="Review the nodes that need a person" data-testid="review-toggle">
      <ClipboardCheck /> Review
      {pending > 0 && <Badge variant="secondary">{pending}</Badge>}
    </Toggle>
  );
}

const GROUPS: { key: keyof ReviewQueue; label: string }[] = [
  { key: 'changed', label: 'Changed' },
  { key: 'outdated', label: 'Out of date' },
  { key: 'inferred', label: 'Inferred' },
];

// The words that say what a pending decision is.
const pendingText = (d: SignoffPendingItem): string => (d.action === 'signoff' ? 'Pending sign-off' : 'Pending return for revision');

// The changes of a node since the sign-off of 1 person, as the card shows them.
function SinceEntry({ entry, id }: { entry: SignoffSinceEntry; id: string }) {
  const diff: GraphDiff = { nodes: {}, removed: [], removedEdges: [], fields: { [id]: entry.fields }, conditions: { [id]: entry.conditions } };
  const empty = !entry.fields.length && !entry.conditions.length;
  return (
    <li className="flex min-w-0 flex-col gap-1" data-testid="since-entry">
      <div className="text-xs text-muted-foreground">
        Since the sign-off of {entry.name || entry.email} on {signoffDay(entry.date)}
        {entry.commit ? ` (commit ${entry.commit.slice(0, 7)})` : ''}
      </div>
      {entry.problem && <div className="text-sm break-words text-warn">{entry.problem}</div>}
      {!entry.problem && empty && <div className="text-sm text-muted-foreground">No field and no condition changed. The evidence or a test file changed.</div>}
      <ChangesSection diff={diff} id={id} title="Changes since the sign-off" />
    </li>
  );
}

// The button that reads the changes since the sign-off, and the changes. Only a node with an out-of-date sign-off has it.
function SinceBlock({ graph, id }: { graph: string; id: string }) {
  const state = useSignoffStore((s) => s.since[nodeKey(graph, id)]);
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="since-block">
      {!state && (
        <div>
          <Button variant="outline" size="sm" className="pointer-coarse:h-10" onClick={() => void loadSince(graph, id)}>
            Show the changes since the sign-off
          </Button>
        </div>
      )}
      {state?.status === 'loading' && <p className="text-sm text-muted-foreground">Reading the changes since the sign-off.</p>}
      {state?.status === 'error' && (
        <div role="alert" className="text-sm break-words text-destructive">
          {state.error}
        </div>
      )}
      {state?.status === 'ready' && (
        <ul className="flex min-w-0 flex-col gap-3">
          {state.payload!.entries.map((e, i) => (
            <SinceEntry key={i} entry={e} id={id} />
          ))}
          {!state.payload!.entries.length && <li className="text-sm text-muted-foreground">No out-of-date sign-off.</li>}
        </ul>
      )}
    </div>
  );
}

// The conditions of a node, each with its evidence: the titles of the checks, the source of each check and the last result.
function Conditions({ v, node }: { v: Viewer; node: VNode }) {
  const parts = (Core.profile.parts ?? []).filter((p) => p.owner === node.kind);
  return (
    <>
      {parts.map((part) => {
        const list = (v.index.inc.get(node.id) ?? []).filter((e) => e.k === part.edge).map((e) => v.index.byId.get(e.s)!);
        return (
          <section key={part.kind} className="flex min-w-0 flex-col gap-2" aria-label={part.sectionTitle ?? Core.KIND_PLURAL[part.kind]} data-testid="review-conditions">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{part.sectionTitle ?? Core.KIND_PLURAL[part.kind]}</h3>
            {!list.length && <p className="text-sm text-muted-foreground">None.</p>}
            {list.map((c) => {
              const checks = (c.d.checks ?? []) as Record<string, any>[];
              const result = v.index.model.derived ? c.d.verification : undefined;
              return (
                <div key={c.id} className={cn('flex min-w-0 flex-col gap-1.5 rounded-md border px-2.5 py-2', !checks.length && 'border-l-2 border-l-warn')} data-testid="review-condition" data-condition={c.id}>
                  <Text>{c.statement}</Text>
                  {result && (
                    <span className="text-xs text-muted-foreground" data-testid="last-result">
                      Last result: {String(result.outcome ?? 'not-run')}
                      {result.stale ? ' (stale)' : ''}
                    </span>
                  )}
                  {checks.length ? <CheckList list={checks} /> : <span className="text-xs text-warn">{Core.profile.checks?.noneText ?? 'No check.'}</span>}
                </div>
              );
            })}
          </section>
        );
      })}
    </>
  );
}

// The buttons and the comment of a card. A node with a pending decision has the decision and the Withdraw button.
function Decide({ graph, id, file, fingerprint }: { graph: string; id: string; file?: string; fingerprint: string }) {
  const payload = useSignoffStore((s) => s.payload);
  const key = nodeKey(graph, id);
  const busy = useSignoffStore((s) => !!s.busy[key]);
  const failure = useSignoffStore((s) => s.failures[key]);
  const comment = useSignoffStore((s) => commentOf(s, graph, id));
  const pending = pendingOf(payload, graph, id);
  const block = decisionBlock(payload, graph, id, file);
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="review-decide">
      {pending ? (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="pending-decision">
            <Badge variant="secondary">{pendingText(pending)}</Badge>
            <span className="min-w-0 break-words text-muted-foreground">
              by {pending.name}. The commit in the bar saves it.
            </span>
          </div>
          {pending.comment && <Text className="text-muted-foreground">{pending.comment}</Text>}
          {!pending.clean && pending.problem && (
            <div role="alert" className="flex items-start gap-1.5 text-sm break-words text-destructive" data-testid="pending-problem">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {pending.problem}
            </div>
          )}
          <div>
            <Button variant="outline" size="sm" className="pointer-coarse:h-10" disabled={busy} onClick={() => void withdrawNode(graph, id)}>
              <Undo2 /> Withdraw
            </Button>
          </div>
        </div>
      ) : block ? (
        <div className="flex items-start gap-1.5 text-sm break-words text-muted-foreground" data-testid="decision-block">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {block}
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor={`rc-${key}`} className="text-xs text-muted-foreground">
            Comment (needed to return the node for revision)
          </Label>
          <Textarea id={`rc-${key}`} value={comment} disabled={busy} placeholder="What must change" onChange={(e) => setComment(graph, id, e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="pointer-coarse:h-10" disabled={busy} onClick={() => void decideNode(graph, id, 'signoff', fingerprint)}>
              Sign off
            </Button>
            <Button variant="outline" size="sm" className="pointer-coarse:h-10" disabled={busy || !comment.trim()} onClick={() => void decideNode(graph, id, 'return', fingerprint)}>
              Return for revision
            </Button>
          </div>
        </div>
      )}
      {failure && (
        <div role="alert" className="flex items-start gap-1.5 text-sm break-words text-destructive" data-testid="decision-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {failure}
        </div>
      )}
    </div>
  );
}

// The review card of a node: the statement, the conditions with their evidence, the changes, and the decision.
function ReviewCard({ v, id, graph, diff }: { v: Viewer; id: string; graph: string; diff: GraphDiff | undefined }) {
  const node = v.index.byId.get(id);
  if (!node) return null;
  const badge = signoffBadge(node);
  const openReturns = (node.signoff?.returns ?? []).filter((r) => r.state === 'open');
  const own = diff ? { ...diff, fields: { [id]: reviewFieldChanges(v.model.profile, diff, id) } } : undefined;
  const isNew = diff?.nodes[id] === 'new';
  return (
    <Card className="min-w-0" data-testid="review-card" data-node={id}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-1.5">
          <KindBadge kind={node.kind} />
          {badge && <SignoffBadgeView badge={badge} />}
          {isNew && <ChangeTag change="new" />}
        </div>
        <CardTitle className="break-words">
          <Button variant="link" size="sm" className="h-auto min-w-0 p-0 text-left text-base font-medium break-words whitespace-normal pointer-coarse:min-h-10" onClick={() => v.select(id)}>
            {node.title}
          </Button>
        </CardTitle>
        <code className="font-mono text-[11px] break-all text-muted-foreground">{id}</code>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {node.statement && <Text>{node.statement}</Text>}
        {openReturns.map((r, i) => (
          <div key={i} className="rounded-md bg-warn/10 px-2.5 py-2 text-sm" data-testid="open-return">
            <div className="text-xs text-muted-foreground">
              Returned for revision by {r.name || r.email} on {signoffDay(r.date)}
            </div>
            <Text>{r.comment}</Text>
          </div>
        ))}
        <Conditions v={v} node={node} />
        {own && !isNew && (
          <div data-testid="review-changes">
            <ChangesSection diff={own} id={id} title="Changes against the base" />
          </div>
        )}
        {badge?.state === 'outdated' && <SinceBlock graph={graph} id={id} />}
        <Decide graph={graph} id={id} file={v.model.files?.[id]} fingerprint={node.signoff?.fingerprint ?? ''} />
      </CardContent>
    </Card>
  );
}

// The number of cards that the review draws at first.
const FIRST_CARDS = 50;

// The review: the groups with their counts, the person, and the cards of the group.
export function ReviewPanel({ v }: { v: Viewer }) {
  const graph = graphOfView(v.graph);
  const diff = useAppStore((s) => diffOfView(s.diff, v.graph));
  const payload = useSignoffStore((s) => s.payload);
  const who = graphPerson(payload, graph);
  const queue = useMemo(() => reviewQueue(v.model, diff), [v.model, diff]);
  const counts = queueCounts(queue);
  const groups = GROUPS.filter((g) => g.key !== 'inferred' || reviewMarkers(v.model.profile).length > 0);
  const [picked, setPicked] = useState<keyof ReviewQueue | null>(null);
  const [more, setMore] = useState(false);
  const active = groups.find((g) => g.key === picked)?.key ?? groups.find((g) => counts[g.key] > 0)?.key ?? 'changed';
  const ids = queue[active];
  const shown = more ? ids : ids.slice(0, FIRST_CARDS);
  const label = (key: keyof ReviewQueue) => {
    if (key !== 'inferred') return GROUPS.find((g) => g.key === key)!.label;
    const first = reviewMarkers(v.model.profile)[0];
    return Core.markerConcept(first)?.label ?? first;
  };
  return (
    <div className="h-full min-h-0 overflow-y-auto overflow-x-hidden" data-testid="review-panel">
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3 p-4 max-md:p-3">
        {who.person ? (
          <p className="text-xs break-words text-muted-foreground" data-testid="review-person">
            You decide as {who.person.name} &lt;{who.person.email}&gt;. This is the git identity of the repository.
          </p>
        ) : (
          <div role="alert" className="flex items-start gap-1.5 text-sm break-words text-destructive" data-testid="review-person">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            {who.personError ?? 'Git has no identity for this repository. Run "git config user.name <your name>" and "git config user.email <your email>".'}
          </div>
        )}
        <Tabs
          value={active}
          onValueChange={(val) => {
            setPicked(val as keyof ReviewQueue);
            setMore(false);
          }}
        >
          <TabsList aria-label="Review groups" className="w-full group-data-horizontal/tabs:h-9 pointer-coarse:group-data-horizontal/tabs:h-10">
            {groups.map((g) => (
              <TabsTrigger key={g.key} value={g.key}>
                {label(g.key)} ({counts[g.key]})
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {active === 'changed' && !diff && <p className="text-sm text-muted-foreground">Pick a base to list the nodes that changed against it.</p>}
        <div className="flex min-w-0 flex-col gap-3" data-testid="review-list" data-group={active}>
          {shown.map((id) => (
            <ReviewCard key={`${active}:${id}`} v={v} id={id} graph={graph} diff={diff} />
          ))}
          {!ids.length && !(active === 'changed' && !diff) && <p className="text-sm text-muted-foreground">No node in this group.</p>}
          {ids.length > shown.length && (
            <div>
              <Button variant="outline" size="sm" className="pointer-coarse:h-10" onClick={() => setMore(true)}>
                Show {ids.length - shown.length} more
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// The title of a node of any graph of the workspace.
function useTitleOf(): (graph: string, node: string) => string {
  const ws = useWorkspace();
  return (graph, node) => ws.nodeOf(graph, node)?.title ?? node;
}

function BarList({ label, count, children, testId }: { label: string; count: number; children: ReactNode; testId: string }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="pointer-coarse:h-10" disabled={count === 0} data-testid={testId} aria-label={`${count} ${label}`} />}>
        <Badge variant="secondary">{count}</Badge> {label}
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-80 w-[min(28rem,calc(100vw-2rem))] overflow-y-auto">
        {children}
      </PopoverContent>
    </Popover>
  );
}

// Opens a node in the explorer, in the first view of its graph. The review of that view closes.
function openNode(graph: string, node: string): void {
  const view = viewOfGraph(graph);
  if (view !== undefined) {
    setReviewMode(view, false);
    setStatusReviewMode(view, false);
  }
  openNodeInExplorer(graph, node);
}

// The dialog with the patch of the pending decisions, with a Copy button and a Download button.
function PatchDialog() {
  const patch = useSignoffStore((s) => s.patch);
  const [note, setNote] = useState<string | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(patch.text ?? '');
      setNote('Copied.');
    } catch {
      setNote('The browser did not allow the copy. Select the text and copy it by hand.');
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([patch.text ?? ''], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'signoff.patch';
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Dialog
      open={patch.open}
      onOpenChange={(open) => {
        if (!open) {
          setNote(null);
          closePatch();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] sm:max-w-2xl" data-testid="patch-dialog">
        <DialogHeader>
          <DialogTitle>Patch of the pending decisions</DialogTitle>
          <DialogDescription>The patch holds the decision entries only. Apply it to a clean node file with git apply --cached.</DialogDescription>
        </DialogHeader>
        {patch.busy && <p className="text-sm text-muted-foreground">Reading the patch.</p>}
        {patch.error && (
          <div role="alert" className="text-sm break-words text-destructive">
            {patch.error}
          </div>
        )}
        {patch.text !== null && <pre className="max-h-[50dvh] min-w-0 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap" data-testid="patch-text">{patch.text}</pre>}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={patch.text === null} onClick={() => void copy()}>
            <Copy /> Copy
          </Button>
          <Button variant="outline" disabled={patch.text === null} onClick={download}>
            <Download /> Download
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The bar at the bottom of the page: the counts of the pending sign-offs, of the nodes returned for revision and of the other
// changed nodes, a list for each count, the Commit button and the Patch button. It shows while the review is on or a decision is pending.
export function SignoffBar({ v }: { v: Viewer }) {
  const available = useReviewAvailable(v.graph);
  const payload = useSignoffStore((s) => s.payload);
  const commit = useSignoffStore((s) => s.commit);
  const titleOf = useTitleOf();
  const ws = useWorkspace();
  // The file of a node as the model of its graph names it, or the id of the node.
  const fileOf = (graph: string, node: string): string => ws.graphs.find((g) => g.id === graph)?.model.files?.[node] ?? node;
  // The label of a state comes from the profile of the graph of the decision, not from the active view.
  const stateLabel = (graph: string, state: string): string => {
    const m = ws.graphs.find((g) => g.id === graph)?.model;
    return m ? fieldLabel(m.profile, m.profile.lifecycle.field, state) : state;
  };
  // Below the wide layout the bar takes 1 row.
  const compact = useLayout() !== 'wide';
  const lists = barLists(payload);
  const pending = lists.signoffs.length + lists.returns.length + lists.states.length;
  if (!available || !(v.review || v.statusReview || pending > 0 || commit.error || commit.done)) return null;
  const decisionList = (items: { graph: string; item: SignoffPendingItem }[]) => (
    <ul className="flex flex-col gap-2 text-sm">
      {items.map(({ graph, item }) => (
        <li key={`${graph}:${item.node}`} className="flex min-w-0 flex-col gap-0.5" data-testid="bar-item" data-node={item.node}>
          <Button variant="link" size="sm" className="h-auto min-w-0 justify-start p-0 text-left break-words whitespace-normal pointer-coarse:min-h-10" onClick={() => openNode(graph, item.node)}>
            {titleOf(graph, item.node)}
          </Button>
          <code className="font-mono text-[11px] break-all text-muted-foreground">{item.file || item.node}</code>
          {item.comment && <span className="text-xs break-words text-muted-foreground">{item.comment}</span>}
          {item.state !== undefined && <span className="text-xs break-words text-muted-foreground">New state: {stateLabel(graph, item.state)}</span>}
          {!item.clean && item.problem && <span className="text-xs break-words text-destructive">{item.problem}</span>}
        </li>
      ))}
    </ul>
  );
  const othersList = (
    <>
      <p className="mb-2 text-xs text-muted-foreground">The file of each node below has changes that are not committed. The commit leaves them out, and the node takes no decision.</p>
      <ul className="flex flex-col gap-2 text-sm">
        {lists.others.map(({ graph, node }) => (
          <li key={`${graph}:${node}`} className="flex min-w-0 flex-col gap-0.5" data-testid="bar-item" data-node={node}>
            <Button variant="link" size="sm" className="h-auto min-w-0 justify-start p-0 text-left break-words whitespace-normal pointer-coarse:min-h-10" onClick={() => openNode(graph, node)}>
              {titleOf(graph, node)}
            </Button>
            <code className="font-mono text-[11px] break-all text-muted-foreground">{fileOf(graph, node)}</code>
          </li>
        ))}
      </ul>
    </>
  );
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t bg-card px-3 py-2" data-testid="signoff-bar" role="region" aria-label="Pending decisions">
      <div className="flex flex-wrap items-center gap-2">
        {compact ? (
          <Popover>
            <PopoverTrigger render={<Button variant="outline" size="sm" className="pointer-coarse:h-10" disabled={pending + lists.others.length === 0} data-testid="bar-pending" aria-label={`${pending} pending`} />}>
              <Badge variant="secondary">{pending}</Badge> pending
            </PopoverTrigger>
            <PopoverContent align="start" className="max-h-[70dvh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto" data-testid="bar-pending-lists">
              <div className="flex flex-col gap-3">
                {[
                  { key: 'signoffs', label: lists.signoffs.length === 1 ? 'sign-off pending' : 'sign-offs pending', items: lists.signoffs },
                  { key: 'returns', label: 'returned for revision', items: lists.returns },
                  { key: 'states', label: lists.states.length === 1 ? 'state change pending' : 'state changes pending', items: lists.states },
                ].map((g) => (
                  <section key={g.key} data-testid={`pending-${g.key}`}>
                    <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
                      {g.items.length} {g.label}
                    </h3>
                    {decisionList(g.items)}
                  </section>
                ))}
                <section data-testid="pending-others">
                  <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
                    {lists.others.length} {lists.others.length === 1 ? 'other changed node' : 'other changed nodes'}
                  </h3>
                  {othersList}
                </section>
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          <>
        <BarList label={lists.signoffs.length === 1 ? 'sign-off pending' : 'sign-offs pending'} count={lists.signoffs.length} testId="bar-signoffs">
          {decisionList(lists.signoffs)}
        </BarList>
        <BarList label="returned for revision" count={lists.returns.length} testId="bar-returns">
          {decisionList(lists.returns)}
        </BarList>
        <BarList label={lists.states.length === 1 ? 'state change pending' : 'state changes pending'} count={lists.states.length} testId="bar-states">
          {decisionList(lists.states)}
        </BarList>
        <BarList label={lists.others.length === 1 ? 'other changed node' : 'other changed nodes'} count={lists.others.length} testId="bar-others">
          {othersList}
        </BarList>
          </>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2 max-md:ml-0">
          <Button variant="outline" size="sm" className="pointer-coarse:h-10" disabled={pending === 0} onClick={() => void openPatch()}>
            <Download /> Patch
          </Button>
          <Button size="sm" className="pointer-coarse:h-10" disabled={pending === 0 || commit.busy} onClick={() => void commitDecisions()}>
            <GitCommitHorizontal /> {commit.busy ? 'Committing' : 'Commit'}
          </Button>
        </div>
      </div>
      {commit.error && (
        <div role="alert" className="flex items-start gap-1.5 text-sm break-words text-destructive" data-testid="commit-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> The commit failed: {commit.error} The pending decisions stay.
        </div>
      )}
      {commit.done && (
        <div className="text-sm break-words text-muted-foreground" data-testid="commit-done">
          {commit.done.map((c) => `Committed ${c.commit.slice(0, 7)}: ${c.signedOff.length} signed off, ${c.returned.length} returned${c.stateChanged?.length ? `, ${c.stateChanged.length} with a new state` : ''}.`).join(' ')}
          {commit.done.flatMap((c) => c.warnings).map((w, i) => (
            <span key={i} className="block text-warn">
              {w}
            </span>
          ))}
        </div>
      )}
      <PatchDialog />
    </div>
  );
}
