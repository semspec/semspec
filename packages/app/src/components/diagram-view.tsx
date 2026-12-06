// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// A Mermaid diagram of the graph, drawn by pele. The core writes the text. A box and a label that names a node open that node.
// A diagram that pele cannot draw shows the error of pele. The colours come from the theme tokens (see index.css).
import { useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { TriangleAlert } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { DiagramText } from '@/lib/core';
import { draw } from '@/lib/pele';
import type { Viewer } from '@/lib/use-viewer';
import { cn } from '@/lib/utils';

const has = (map: Record<string, string>, key: string | null): key is string => key !== null && Object.prototype.hasOwnProperty.call(map, key);

// Marks each box and each label that stands for a node: the node id, a role and a name for the keyboard.
function mark(root: HTMLElement, diagram: DiagramText, title: (id: string) => string) {
  const set = (el: Element, id: string) => {
    el.setAttribute('data-node', id);
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', `Open ${title(id)}`);
  };
  for (const el of root.querySelectorAll('.pele-node[data-id], .pele-cluster[data-id]')) {
    const key = el.getAttribute('data-id');
    if (has(diagram.boxes, key)) set(el, diagram.boxes[key]);
  }
  for (const el of root.querySelectorAll('.pele-edge-label[data-id]')) {
    const key = el.getAttribute('data-id');
    if (has(diagram.labels, key)) set(el, diagram.labels[key]);
  }
}

export function DiagramView({ v, diagram, className }: { v: Viewer; diagram: DiagramText; className?: string }) {
  const prefix = `d${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const drawn = useMemo(() => draw(diagram.mermaid, prefix), [diagram.mermaid, prefix]);
  const ref = useRef<HTMLDivElement>(null);
  const svg = 'svg' in drawn ? drawn.svg : null;
  const title = (id: string) => v.index.byId.get(id)?.title ?? id;
  // The marks follow the drawn SVG. The selected node gets a class, so the diagram shows where the reader is.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || svg === null) return;
    mark(root, diagram, title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svg, diagram]);
  useLayoutEffect(() => {
    ref.current?.querySelectorAll('[data-node]').forEach((el) => el.classList.toggle('semspec-diagram-selected', el.getAttribute('data-node') === v.selected));
  }, [svg, diagram, v.selected]);
  const open = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest('[data-node]') : null;
    const id = el?.getAttribute('data-node');
    if (id && v.index.byId.has(id)) v.select(id);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target instanceof Element && e.target.closest('[data-node]')) e.preventDefault();
    open(e.target);
  };
  const problems = diagram.problems;
  return (
    <div className={cn('flex flex-col gap-2', className)} data-testid="diagram" data-diagram={diagram.id}>
      {svg !== null ? (
        Object.keys(diagram.boxes).length === 0 ? (
          <p className="text-[13px] text-muted-foreground" data-testid="diagram-empty">
            The diagram has nothing to draw.
          </p>
        ) : (
          <div
            ref={ref}
            className="semspec-diagram max-w-full overflow-auto"
            onClick={(e: MouseEvent) => open(e.target)}
            onKeyDown={onKey}
            // The SVG is the output of pele for text that the core escaped.
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        )
      ) : (
        <div role="alert" className="rounded-md border border-destructive p-2 text-xs" data-testid="diagram-error">
          <div className="mb-1 flex items-center gap-1.5 font-semibold text-destructive">
            <TriangleAlert className="size-3.5" /> The diagram cannot be drawn
          </div>
          <pre className="font-mono break-words whitespace-pre-wrap">{(drawn as { error: string }).error}</pre>
        </div>
      )}
      {problems.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-warn" data-testid="diagram-problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const GRAPH = 'graph';
const choice = (id: string) => `diagram:${id}`;

// The switch of the Graph view between the graph and each diagram of the node of the scope.
export function DiagramSwitch({ v }: { v: Viewer }) {
  const current = v.activeDiagram ? choice(v.activeDiagram.id) : GRAPH;
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-card px-3" data-testid="diagram-switch">
      <span className="text-xs text-muted-foreground">Show</span>
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={0}
        aria-label="Show the graph or a diagram"
        value={[current]}
        onValueChange={(vals) => {
          const next = vals[0];
          if (next === undefined) return;
          v.setDiagram(next === GRAPH ? null : next.slice('diagram:'.length));
        }}
      >
        <ToggleGroupItem value={GRAPH}>Graph</ToggleGroupItem>
        {v.scopeDiagrams.map((d) => (
          <ToggleGroupItem key={d.id} value={choice(d.id)}>
            {d.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

// The diagram in place of the canvas of the Graph view.
export function DiagramCanvas({ v, diagram }: { v: Viewer; diagram: DiagramText }) {
  return (
    <ScrollArea className="h-full" data-testid="diagram-canvas">
      <div className="p-4">
        <DiagramView v={v} diagram={diagram} />
      </div>
    </ScrollArea>
  );
}
