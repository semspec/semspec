// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The decision dashboard of a page that serve gave. It lists the open decisions of all graphs of the workspace and the answered ones,
// shows the nodes that each decision concerns, and records the answer of a person.
import { useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeft, Inbox, TriangleAlert } from 'lucide-react';
import type { Decision, WorkspaceData } from '@semspec/core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSwitch } from '@/components/theme-switch';
import { answerCard, draftOf, setDraft, useDecisionsStore } from '@/lib/decisions-store';
import {
  NO_FILTERS,
  answerProblem,
  answerText,
  chooseOption,
  cleanFilters,
  contextOf,
  countOpen,
  facetsOf,
  filtered,
  hasDecisionGraphs,
  itemsOf,
  keyOf,
  routeText,
  sortHistory,
  sortOpen,
  timeText,
  writeOther,
  type DecisionFilters,
  type Item,
} from '@/lib/decisions';
import { openNodeInExplorer, setDashboard, viewOfGraph } from '@/lib/store';
import { cn } from '@/lib/utils';

// The entry in the header. It shows only when the server gave decisions for at least 1 graph. The count marks the blocking decisions.
// The medium layout shows an icon with the count, the same as the phone, but with the size of a header control.
export function DecisionsEntry({ phone = false, compact = false }: { phone?: boolean; compact?: boolean }) {
  const payload = useDecisionsStore((s) => s.payload);
  const status = useDecisionsStore((s) => s.status);
  if (status !== 'ready' || !hasDecisionGraphs(payload)) return null;
  const { open, blocking } = countOpen(payload);
  const name = `Decisions: ${open} open${blocking ? `, ${blocking} blocking` : ''}`;
  if (phone || compact) {
    return (
      <Button variant="outline" size={phone ? 'icon' : 'icon-sm'} className={phone ? 'relative pointer-coarse:size-10' : 'relative shrink-0'} aria-label={name} data-testid="decisions-entry" onClick={() => setDashboard(true)}>
        <Inbox />
        {open > 0 && (
          <Badge variant={blocking ? 'destructive' : 'secondary'} className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 text-[10px]">
            {open}
          </Badge>
        )}
      </Button>
    );
  }
  return (
    <Button variant="outline" size="sm" aria-label={name} data-testid="decisions-entry" onClick={() => setDashboard(true)}>
      <Inbox /> Decisions
      {open > 0 && <Badge variant="secondary">{open}</Badge>}
      {blocking > 0 && <Badge variant="destructive">{blocking} blocking</Badge>}
    </Button>
  );
}

const ALL = '\u0000all';

// One filter of the Open tab. The first item stands for all values.
function FilterSelect({ label, all, value, values, onChange }: { label: string; all: string; value: string | null; values: { value: string; label: string }[]; onChange: (value: string | null) => void }) {
  const items = [{ value: ALL, label: all }, ...values];
  return (
    <Select items={items} value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : String(v))}>
      <SelectTrigger className="w-full pointer-coarse:h-10" aria-label={label} data-testid={`filter-${label.toLowerCase()}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value} className="pointer-coarse:min-h-10">
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// The nodes that a decision concerns. Each shows its kind, its statement and its status, read from the model that the page holds.
function Context({ item, data }: { item: Item; data: WorkspaceData }) {
  const nodes = useMemo(() => contextOf(item.decision, data.graphs.find((g) => g.id === item.graph)?.model), [item, data]);
  // A graph that the workspace leaves out of its views has no place in the explorer, so its nodes have no link.
  const reachable = useMemo(() => viewOfGraph(item.graph) !== undefined, [item.graph, data]);
  if (!nodes.length) return null;
  return (
    <section aria-label="Concerned nodes" className="flex flex-col gap-1.5" data-testid="decision-context">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Concerns</h3>
      <ul className="flex flex-col gap-2">
        {nodes.map((n) => (
          <li key={n.id} className="min-w-0 rounded-lg border bg-muted/30 p-2.5" data-testid="context-node" data-node={n.id}>
            {n.missing ? (
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="destructive">
                  <TriangleAlert /> Missing
                </Badge>
                <span className="font-mono text-xs break-all">{n.id}</span>
                <span className="text-xs text-muted-foreground">The graph has no node with this id.</span>
              </div>
            ) : (
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{n.kindLabel}</Badge>
                  {reachable ? (
                    <Button variant="link" size="sm" className="h-auto min-w-0 p-0 text-left break-words whitespace-normal pointer-coarse:min-h-10" aria-label={`Open ${n.title} in the explorer`} onClick={() => openNodeInExplorer(item.graph, n.id)}>
                      {n.title}
                    </Button>
                  ) : (
                    <>
                      <span className="min-w-0 text-sm break-words">{n.title}</span>
                      <span className="text-xs text-muted-foreground" data-testid="context-unreachable">
                        Not reachable: the workspace shows no view of this graph.
                      </span>
                    </>
                  )}
                  {n.status && (
                    <Badge variant="secondary" data-testid="context-status">
                      {n.status.label}
                      {n.status.share ? ` · ${n.status.share}` : ''}
                    </Badge>
                  )}
                  {n.lifecycle && <span className="text-xs text-muted-foreground">{n.lifecycle}</span>}
                </div>
                <div className="font-mono text-[11px] break-all text-muted-foreground">{n.id}</div>
                {n.statement && <p className="max-h-40 overflow-y-auto text-sm whitespace-pre-line">{n.statement}</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// The form of an answer: the options, another answer, the reason and the Answer button.
function AnswerForm({ graph, decision, onDone }: { graph: string; decision: Decision; onDone?: () => void }) {
  const key = keyOf(graph, decision.id);
  const draft = useDecisionsStore((s) => draftOf(s, graph, decision.id));
  const busy = useDecisionsStore((s) => !!s.busy[key]);
  const failure = useDecisionsStore((s) => s.failures[key]);
  const problem = answerProblem(draft, decision);
  const base = `d-${decision.id}`;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await answerCard(graph, decision.id)) onDone?.();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" data-testid="answer-form" aria-label={`Answer: ${decision.question}`}>
      <RadioGroup value={draft.choice} onValueChange={(v) => setDraft(graph, decision.id, chooseOption(draft, String(v)))} aria-label="Options" disabled={busy}>
        {decision.options.map((o) => {
          const recommended = decision.recommended.option === o.id;
          return (
            <Label key={o.id} className={cn('min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-2.5 leading-snug font-normal', draft.choice === o.id && 'border-primary bg-primary/5')}>
              <RadioGroupItem value={o.id} className="mt-0.5" aria-labelledby={`${base}-${o.id}`} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span id={`${base}-${o.id}`} className="font-medium break-words">
                    {o.label}
                  </span>
                  {recommended && <Badge variant="secondary">Recommended</Badge>}
                </span>
                {o.description && <span className="text-xs break-words text-muted-foreground">{o.description}</span>}
                {recommended && <span className="text-xs break-words text-muted-foreground">Why: {decision.recommended.reason}</span>}
              </span>
            </Label>
          );
        })}
      </RadioGroup>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${base}-other`} className="text-xs text-muted-foreground">
          Another answer
        </Label>
        <Input id={`${base}-other`} value={draft.other} placeholder="Write another answer" className="pointer-coarse:h-10" disabled={busy} onChange={(e) => setDraft(graph, decision.id, writeOther(draft, e.target.value))} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${base}-reason`} className="text-xs text-muted-foreground">
          Reason (needed for another answer)
        </Label>
        <Textarea id={`${base}-reason`} value={draft.reason} placeholder="Why this answer" disabled={busy} onChange={(e) => setDraft(graph, decision.id, { ...draft, reason: e.target.value })} />
      </div>
      {failure && (
        <div role="alert" className="flex items-start gap-1.5 text-sm break-words text-destructive" data-testid="answer-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {failure}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="pointer-coarse:h-10 max-md:w-full" disabled={!!problem || busy}>
          {busy ? 'Saving' : 'Answer'}
        </Button>
        {problem && draft.other.trim() && <span className="text-xs text-muted-foreground">{problem}</span>}
      </div>
    </form>
  );
}

// The line of badges and facts under the question.
function Facts({ item, children }: { item: Item; children?: ReactNode }) {
  const d = item.decision;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <Badge variant="outline">{item.label}</Badge>
      {d.kind && <Badge variant="outline">{d.kind}</Badge>}
      {d.blocking && <Badge variant="destructive">Blocking</Badge>}
      {children}
    </div>
  );
}

function OpenCard({ item, data }: { item: Item; data: WorkspaceData }) {
  const d = item.decision;
  return (
    <Card className="min-w-0" data-testid="decision-card" data-decision={d.id} data-graph={item.graph} data-blocking={d.blocking}>
      <CardHeader>
        <CardTitle className="break-words">{d.question}</CardTitle>
        <CardDescription className="flex flex-col gap-1.5">
          <Facts item={item}>
            <span>Asked {timeText(d.askedAt)}</span>
            <span>by {d.askedBy.join(', ')}</span>
            <Badge variant="outline" data-testid="decision-route">
              {routeText(d.route)}
            </Badge>
          </Facts>
          {d.blocking && d.meanwhile && (
            <span className="text-sm break-words text-foreground" data-testid="decision-meanwhile">
              Meanwhile: {d.meanwhile}
            </span>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <Context item={item} data={data} />
        <AnswerForm graph={item.graph} decision={d} />
      </CardContent>
    </Card>
  );
}

// The answer of a decision as text, with who took it and when.
function AnswerLine({ decision, answer }: { decision: Decision; answer: NonNullable<Decision['answer']> }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-sm break-words">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant={answer.by.type === 'agent' ? 'secondary' : 'default'}>{answer.by.type === 'agent' ? 'Agent' : 'Person'}</Badge>
        <span>{answer.by.name}</span>
        <span>{timeText(answer.time)}</span>
      </div>
      <div>
        {answer.choice !== undefined ? 'Choice' : 'Other answer'}: <span className="font-medium">{answerText(decision, answer)}</span>
      </div>
      {answer.reason && <div className="text-muted-foreground">Reason: {answer.reason}</div>}
    </div>
  );
}

function HistoryCard({ item, data }: { item: Item; data: WorkspaceData }) {
  const d = item.decision;
  const answer = d.answer!;
  const [editing, setEditing] = useState(false);
  return (
    <Card className="min-w-0" data-testid="history-card" data-decision={d.id} data-graph={item.graph}>
      <CardHeader>
        <CardTitle className="break-words">{d.question}</CardTitle>
        <CardDescription>
          <Facts item={item}>
            <span>by {d.askedBy.join(', ')}</span>
          </Facts>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <div data-testid="history-answer">
          <AnswerLine decision={d} answer={answer} />
        </div>
        {d.history.length > 0 && (
          <section aria-label="Earlier answers" className="flex flex-col gap-1.5" data-testid="decision-history">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Earlier answers</h3>
            <ol className="flex flex-col gap-2">
              {[...d.history].reverse().map((a, i) => (
                <li key={i} className="rounded-lg border bg-muted/30 p-2.5">
                  <AnswerLine decision={d} answer={a} />
                </li>
              ))}
            </ol>
          </section>
        )}
        <Context item={item} data={data} />
        {answer.by.type === 'agent' &&
          (editing ? (
            <div className="flex flex-col gap-2 rounded-lg border p-3">
              <AnswerForm graph={item.graph} decision={d} onDone={() => setEditing(false)} />
              <Button variant="ghost" size="sm" className="self-start pointer-coarse:h-10" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div>
              <Button variant="outline" size="sm" className="pointer-coarse:h-10" onClick={() => setEditing(true)}>
                Decide as a person
              </Button>
            </div>
          ))}
      </CardContent>
    </Card>
  );
}

export function DecisionDashboard({ data }: { data: WorkspaceData }) {
  const payload = useDecisionsStore((s) => s.payload);
  const status = useDecisionsStore((s) => s.status);
  const error = useDecisionsStore((s) => s.error);
  const [tab, setTab] = useState<'open' | 'history'>('open');
  const [picked, setPicked] = useState<DecisionFilters>(NO_FILTERS);
  const open = useMemo(() => sortOpen(itemsOf(payload, 'open')), [payload]);
  const history = useMemo(() => sortHistory(itemsOf(payload, 'answered')), [payload]);
  const facets = useMemo(() => facetsOf(open), [open]);
  // A value that no open decision has any more, as after an answer, counts as all.
  const filters = cleanFilters(picked, facets);
  const shown = filtered(open, filters);
  const failed = payload?.graphs.filter((g) => g.error) ?? [];
  return (
    <div className="flex h-screen max-md:h-dvh flex-col overflow-hidden bg-background text-[13px] text-foreground" data-testid="decision-dashboard">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-3 py-2 max-md:px-2">
        <Button variant="outline" size="sm" className="pointer-coarse:h-10" onClick={() => setDashboard(false)}>
          <ArrowLeft /> Back to the explorer
        </Button>
        <h1 className="text-sm font-semibold">Decisions</h1>
        {payload && (
          <span className="min-w-0 text-xs break-words text-muted-foreground max-md:basis-full" data-testid="decision-person">
            Answers are recorded as {payload.person}
          </span>
        )}
        <div className="ml-auto max-md:hidden">
          <ThemeSwitch />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 p-4 max-md:p-3">
          {status !== 'ready' && !payload && <p className="text-sm text-muted-foreground">{error ?? 'Reading the decisions.'}</p>}
          {error && payload && (
            <div role="alert" className="text-sm text-destructive">
              The list is not current: {error}
            </div>
          )}
          {failed.map((g) => (
            <div key={g.id} role="alert" className="text-sm break-words text-destructive" data-testid="graph-error">
              {g.label}: {g.error}
            </div>
          ))}
          {payload && (
            <>
              <Tabs value={tab} onValueChange={(v) => setTab(v as 'open' | 'history')}>
                <TabsList aria-label="Decisions" className="w-full group-data-horizontal/tabs:h-9 pointer-coarse:group-data-horizontal/tabs:h-12">
                  <TabsTrigger value="open">Open ({open.length})</TabsTrigger>
                  <TabsTrigger value="history">History ({history.length})</TabsTrigger>
                </TabsList>
              </Tabs>
              {tab === 'open' ? (
                <>
                  <div className="grid grid-cols-3 gap-2 max-md:grid-cols-1" data-testid="decision-filters">
                    <FilterSelect label="Project" all="All projects" value={filters.graph} values={facets.graphs.map((g) => ({ value: g.id, label: g.label }))} onChange={(graph) => setPicked({ ...filters, graph })} />
                    <FilterSelect label="Kind" all="All kinds" value={filters.kind} values={facets.kinds.map((k) => ({ value: k, label: k }))} onChange={(kind) => setPicked({ ...filters, kind })} />
                    <FilterSelect label="Agent" all="All agents" value={filters.agent} values={facets.agents.map((a) => ({ value: a, label: a }))} onChange={(agent) => setPicked({ ...filters, agent })} />
                  </div>
                  <div className="flex min-w-0 flex-col gap-3" data-testid="open-list">
                    {shown.map((i) => (
                      <OpenCard key={keyOf(i.graph, i.decision.id)} item={i} data={data} />
                    ))}
                    {!shown.length && <p className="text-sm text-muted-foreground">{open.length ? 'No open decision matches the filters.' : 'No open decision.'}</p>}
                  </div>
                </>
              ) : (
                <div className="flex min-w-0 flex-col gap-3" data-testid="history-list">
                  {history.map((i) => (
                    <HistoryCard key={keyOf(i.graph, i.decision.id)} item={i} data={data} />
                  ))}
                  {!history.length && <p className="text-sm text-muted-foreground">No answered decision.</p>}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
