// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// A Mermaid diagram of the graph, drawn by pele. The core writes the text. A box and a label that names a node open that node.
// A diagram that pele cannot draw shows the error of pele. The colours come from the theme tokens (see index.css).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Maximize, TriangleAlert, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { DiagramText } from '@/lib/core';
import { draw, type Drawn } from '@/lib/pele';
import { MIN_SCALE, fit, lowerBound, panBy, pinchStep, toTransform, zoomAt, type Point, type View } from '@/lib/pan-zoom';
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

// The titles of the boxes and the names of the rows. The value stays the same while the content stays the same, so the diagram draws once.
function useNames(diagram: DiagramText) {
  const key = JSON.stringify([diagram.titles ?? {}, diagram.rowLabels ?? {}]);
  return useMemo(() => {
    const [titles, rowLabels] = JSON.parse(key) as [DiagramText['titles'], DiagramText['rowLabels']];
    return { titles, rowLabels };
  }, [key]);
}

// The drawing of a diagram: the SVG of pele or its error. The canvas draws once and gives the result to the view.
interface Drawing {
  prefix: string;
  drawn: Drawn;
}

// The empty state and the error of a diagram that has no SVG to show. It is null for a diagram with an SVG.
function DiagramFallback({ diagram, drawn }: { diagram: DiagramText; drawn: Drawn }) {
  if (!('svg' in drawn)) {
    return (
      <div role="alert" className="rounded-md border border-destructive p-2 text-xs" data-testid="diagram-error">
        <div className="mb-1 flex items-center gap-1.5 font-semibold text-destructive">
          <TriangleAlert className="size-3.5" /> The diagram cannot be drawn
        </div>
        <pre className="font-mono break-words whitespace-pre-wrap">{drawn.error}</pre>
      </div>
    );
  }
  if (Object.keys(diagram.boxes).length === 0) {
    return (
      <p className="text-[13px] text-muted-foreground" data-testid="diagram-empty">
        The diagram has nothing to draw.
      </p>
    );
  }
  return null;
}

// With `free`, the SVG keeps its natural size and the parent moves and scales it. Without it, the SVG fits the width.
// A free view shows only the SVG. The canvas shows the empty state, the error and the problems outside the moved part.
export function DiagramView({ v, diagram, className, free, drawing }: { v: Viewer; diagram: DiagramText; className?: string; free?: boolean; drawing?: Drawing }) {
  const prefix = `d${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const names = useNames(diagram);
  const own = useMemo(() => (drawing ? null : draw(diagram.mermaid, prefix, names)), [diagram.mermaid, names, prefix, drawing]);
  const drawn = drawing ? drawing.drawn : own!;
  const ref = useRef<HTMLDivElement>(null);
  const svg = 'svg' in drawn ? drawn.svg : null;
  const hasBoxes = Object.keys(diagram.boxes).length > 0;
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
  return (
    <div className={cn('flex flex-col gap-2', className)} data-testid="diagram" data-diagram={diagram.id}>
      {svg !== null && hasBoxes && (
        <div
          ref={ref}
          className={cn('semspec-diagram', free ? 'semspec-diagram-free' : 'max-w-full overflow-auto')}
          onClick={(e: MouseEvent) => open(e.target)}
          onKeyDown={onKey}
          // The SVG is the output of pele for text that the core escaped.
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
      {!free && <DiagramFallback diagram={diagram} drawn={drawn} />}
      {!free && <DiagramProblems problems={diagram.problems} />}
    </div>
  );
}

function DiagramProblems({ problems, className }: { problems: string[]; className?: string }) {
  if (problems.length === 0) return null;
  return (
    <ul className={cn('flex flex-col gap-1 text-xs text-warn', className)} data-testid="diagram-problems">
      {problems.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

// The problems in the canvas have a height limit and their own scroll, so the rest of the canvas stays usable.
function CanvasProblems({ problems }: { problems: string[] }) {
  if (problems.length === 0) return null;
  return (
    <ScrollArea className="absolute top-2 right-2 left-2 max-h-40 rounded-md border bg-card/95 [&>[data-slot=scroll-area-viewport]]:max-h-40" data-testid="diagram-problems-box">
      <DiagramProblems problems={problems} className="p-2" />
    </ScrollArea>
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

const ZOOM_STEP = 1.25;
const DRAG_LIMIT = 4;

// The natural size of the drawn SVG, from its width and height or its viewBox.
function naturalSize(svg: SVGSVGElement): { width: number; height: number } {
  const box = svg.viewBox?.baseVal;
  const width = parseFloat(svg.getAttribute('width') ?? '') || box?.width || 0;
  const height = parseFloat(svg.getAttribute('height') ?? '') || box?.height || 0;
  return { width, height };
}

// The diagram in place of the canvas of the Graph view. The reader zooms it with the wheel, a pinch and the buttons, and pans it with a drag.
export function DiagramCanvas({ v, diagram }: { v: Viewer; diagram: DiagramText }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const pending = useRef(false);
  const drag = useRef<{ id: number; startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  // The lowest scale of a manual zoom. It is lower than the least scale when the fit needs that.
  const floor = useRef(MIN_SCALE);
  const prefix = `d${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const names = useNames(diagram);
  const drawn = useMemo(() => draw(diagram.mermaid, prefix, names), [diagram.mermaid, names, prefix]);
  const drawing = useMemo(() => ({ prefix, drawn }), [prefix, drawn]);
  // The pointers that are down, with their last positions. 2 pointers make a pinch.
  const pointers = useRef(new Map<number, Point>());

  const fitNow = useCallback(() => {
    const el = viewport.current;
    if (!el) return;
    // Only the SVG that pele drew counts. The empty state and the error are outside the viewport and have no SVG of this kind.
    const svg = el.querySelector<SVGSVGElement>('.semspec-diagram > svg');
    if (!svg) {
      pending.current = false;
      floor.current = MIN_SCALE;
      setView({ x: 0, y: 0, scale: 1 });
      return;
    }
    const size = { width: el.clientWidth, height: el.clientHeight };
    // A viewport with no size has no layout yet. The observer fits the diagram when the size comes.
    pending.current = !(size.width > 0 && size.height > 0);
    if (pending.current) return;
    const fitted = fit(naturalSize(svg), size);
    floor.current = lowerBound(fitted.scale);
    setView(fitted);
  }, []);

  // Opens fitted, and fits again when the diagram changes.
  useLayoutEffect(() => {
    fitNow();
  }, [diagram.id, diagram.mermaid, fitNow]);

  useEffect(() => {
    const el = viewport.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pending.current) fitNow();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fitNow]);

  // A native listener is not passive, so preventDefault stops the page from scrolling. A pinch of a trackpad is a wheel event with ctrlKey.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.002));
      setView((cur) => zoomAt(cur, factor, { x: e.clientX - rect.left, y: e.clientY - rect.top }, floor.current));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (factor: number) => {
    const el = viewport.current;
    setView((cur) => zoomAt(cur, factor, { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 }, floor.current));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    if (e.button !== 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2) {
      // A gesture of 2 pointers is a drag, so the click after it opens no node.
      dragged.current = true;
      for (const id of pointers.current.keys()) if (!e.currentTarget.hasPointerCapture(id)) e.currentTarget.setPointerCapture(id);
      drag.current = null;
      return;
    }
    drag.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const map = pointers.current;
    const before = map.get(e.pointerId);
    // A mouse that moves with no button held has lost its release, for example outside the canvas before the capture. The drag ends.
    if (before && e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      map.delete(e.pointerId);
      drag.current = null;
      return;
    }
    if (before && map.size === 2) {
      // The view is relative to the canvas. The pointers are relative to the page, so the origin of the canvas goes off.
      const rect = e.currentTarget.getBoundingClientRect();
      const inCanvas = (p: Point): Point => ({ x: p.x - rect.left, y: p.y - rect.top });
      const old = [...map.values()].map(inCanvas) as [Point, Point];
      map.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = [...map.values()].map(inCanvas) as [Point, Point];
      setView((cur) => pinchStep(cur, old, now, floor.current));
      return;
    }
    if (before) map.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) <= DRAG_LIMIT) return;
      d.moved = true;
      dragged.current = true;
      // The capture starts with the first real move, so a click with no move still reaches the box.
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const dx = e.clientX - d.lastX;
    const dy = e.clientY - d.lastY;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    setView((cur) => panBy(cur, dx, dy));
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const map = pointers.current;
    if (!map.delete(e.pointerId)) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (map.size === 1) {
      // The pointer that stays starts a pan from its own position, so the view does not jump.
      const [[id, at]] = [...map.entries()];
      drag.current = { id, startX: at.x, startY: at.y, lastX: at.x, lastY: at.y, moved: true };
      return;
    }
    drag.current = null;
  };
  // A touch that starts on a part of the SVG has the implicit capture of that part. When the viewport takes the capture, the part loses it
  // and the event bubbles here. That loss does not end the drag or the pinch. Only the loss of the viewport itself does.
  const onLostCapture = (e: PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    onPointerEnd(e);
  };
  // The click that ends a drag opens no node.
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!dragged.current) return;
    dragged.current = false;
    e.stopPropagation();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') zoomBy(ZOOM_STEP);
    else if (e.key === '-') zoomBy(1 / ZOOM_STEP);
    else if (e.key === '0') fitNow();
    else return;
    e.preventDefault();
  };

  return (
    <div className="relative h-full" data-testid="diagram-canvas">
      <div
        ref={viewport}
        role="group"
        aria-label="Diagram canvas"
        tabIndex={0}
        data-testid="diagram-viewport"
        className="absolute inset-0 cursor-grab touch-none overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onLostCapture}
        onClickCapture={onClickCapture}
        onKeyDown={onKeyDown}
      >
        <div data-testid="diagram-transform" className="absolute top-0 left-0 w-max origin-top-left" style={{ transform: toTransform(view), transformOrigin: '0 0' }}>
          <DiagramView v={v} diagram={diagram} free drawing={drawing} />
        </div>
        <div className="absolute top-0 left-0 max-w-full p-4" data-testid="diagram-fallback">
          <DiagramFallback diagram={diagram} drawn={drawn} />
        </div>
      </div>
      <CanvasProblems problems={diagram.problems} />
      <div className="absolute bottom-11.5 left-2.5 flex flex-col gap-1" data-testid="diagram-controls">
        <Button variant="outline" size="icon" aria-label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}>
          <ZoomIn />
        </Button>
        <Button variant="outline" size="icon" aria-label="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <ZoomOut />
        </Button>
        <Button variant="outline" size="icon" aria-label="Fit the diagram" onClick={fitNow}>
          <Maximize />
        </Button>
      </div>
    </div>
  );
}
