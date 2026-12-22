// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Runs the layouts off the main thread. The layout runs in a Web Worker that the build holds inline.
// When the page has no worker (a test, or a browser that blocks it), the same function runs on the main thread
// after the page had a chance to paint, so a loader shows first.
import type { Pos } from './layered';
import { runLayout, type LayoutJob } from './layout-run';

export interface LayoutRequest extends LayoutJob {
  // The number of the request. A reply carries the number back.
  id: number;
}

export type LayoutReply = { id: number; positions: [string, number, number][] } | { id: number; error: string };

// The error of a request that a newer request replaced. The caller ignores it.
export class SupersededError extends Error {
  constructor() {
    super('A newer layout replaced this one.');
  }
}

interface Waiting {
  resolve: (map: Map<string, Pos>) => void;
  reject: (error: Error) => void;
}

let worker: Promise<Worker | null> | undefined;
// Set when the worker cannot start or fails. Every later request runs on the main thread.
let unavailable = false;
// The number of the latest request.
let sequence = 0;
const waiting = new Map<number, Waiting>();

function rejectAll(error: Error) {
  const lost = [...waiting.values()];
  waiting.clear();
  lost.forEach((w) => w.reject(error));
}

// Starts the worker once.
function start(): Promise<Worker | null> {
  worker ??= (async () => {
    if (unavailable || typeof Worker === 'undefined') return null;
    try {
      const { default: LayoutWorker } = await import('./layout.worker?worker&inline');
      const w = new LayoutWorker();
      w.onmessage = (e: MessageEvent<LayoutReply>) => {
        const reply = e.data;
        const found = waiting.get(reply.id);
        if (!found) return;
        waiting.delete(reply.id);
        if ('error' in reply) found.reject(new Error(reply.error));
        else found.resolve(new Map(reply.positions.map(([id, x, y]) => [id, { x, y }])));
      };
      w.onerror = () => {
        unavailable = true;
        w.terminate();
        worker = undefined;
        rejectAll(new Error('The layout worker failed.'));
      };
      return w;
    } catch {
      unavailable = true;
      return null;
    }
  })();
  return worker;
}

// Waits until the page painted: after 2 frames and the timer that follows them. The first frame commits the loader, the second paints it.
function afterPaint(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => setTimeout(resolve, 0);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(done));
    else done();
  });
}

// True while a worker can still run the layout. A page that cannot start one runs the layout on the main thread.
export function workerPossible(): boolean {
  return !unavailable && typeof Worker !== 'undefined';
}

export interface LayoutOptions {
  // Stops the job: the worker restarts, or the layout on the main thread does not start.
  signal?: AbortSignal;
  // Called when the layout runs on the main thread, before it starts. The caller shows its loader at once then.
  onMainThread?: () => void;
}

// Stops the running layout. The next request starts a new worker.
function restart() {
  const old = worker;
  worker = undefined;
  old?.then((w) => w?.terminate());
  rejectAll(new SupersededError());
}

// The layout of the nodes, named by the job. A request that comes while another one runs replaces it: the worker restarts,
// so it does not finish the old layout first. The caller drops a result that it no longer wants.
export async function layoutAsync(job: LayoutJob, options: LayoutOptions = {}): Promise<Map<string, Pos>> {
  const { signal } = options;
  const id = ++sequence;
  const stopped = () => id !== sequence || !!signal?.aborted;
  if (waiting.size) restart();
  const w = await start();
  if (stopped()) throw new SupersededError();
  if (w) {
    // An abort stops the worker job. The worker restarts on the next request.
    const onAbort = () => {
      if (waiting.has(id)) restart();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await new Promise<Map<string, Pos>>((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        w.postMessage({ ...job, id, edges: job.edges.map((e) => ({ s: e.s, t: e.t, k: e.k })) } satisfies LayoutRequest);
      });
    } catch (error) {
      if (error instanceof SupersededError) throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
  options.onMainThread?.();
  await afterPaint();
  if (stopped()) throw new SupersededError();
  return runLayout(job);
}

// Stops the worker and forgets the failure of an earlier worker. Tests use it.
export function resetLayoutClient() {
  restart();
  unavailable = false;
}
