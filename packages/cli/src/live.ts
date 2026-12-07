// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The live mode of serve: a watcher of the input files and a channel of Server-Sent Events to the open pages.
import { existsSync, realpathSync, statSync, watch, type FSWatcher } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { basename, dirname, sep } from 'node:path';

// A burst of changes within this time gives 1 call of `onChange`.
export const DEBOUNCE_MS = 100;

interface Target {
  dir: string;
  // A folder is watched with all folders below it. A file is watched through its folder.
  recursive: boolean;
  // The name of the file in the folder. Other names in the folder are ignored.
  only?: string;
}

// The nearest folder that exists, from a path up.
function nearestFolder(path: string): string {
  let dir = path;
  while (!existsSync(dir) || !statSync(dir).isDirectory()) {
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return dir;
}

// What to watch for 1 path. A path that does not exist yet is watched through its nearest folder.
function targetOf(path: string): Target {
  if (!existsSync(path)) return { dir: nearestFolder(path), recursive: false };
  if (statSync(path).isDirectory()) return { dir: path, recursive: true };
  return { dir: dirname(path), recursive: false, only: basename(path) };
}

// The identity of a target. A folder that is deleted and made again has a new inode, so the key changes.
const keyOf = (t: Target) => {
  let ino = 0;
  try {
    ino = statSync(t.dir).ino;
  } catch {
    // The folder is gone. The next call of `paths` finds a new target.
  }
  return `${t.dir}\0${t.recursive}\0${t.only ?? ''}\0${ino}`;
};

// The real path of a folder on the disk, or `undefined` when the folder does not exist.
function realPath(dir: string): string | undefined {
  try {
    return realpathSync(dir);
  } catch {
    return undefined;
  }
}

// True when `dir` is `root` or lies inside `root`. The check uses a separator boundary, so `graph-old` is not inside `graph`.
const isInside = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);

// Watches the paths that `paths` returns, and calls `onChange` once after a burst of changes.
// After a change, the function reads the list again, so a folder that a restage replaced is watched again.
// `rewatch` reads the list on demand.
// On macOS, all directory watchers of the process share 1 event stream. Each open or close of a directory watcher restarts that stream, and an event in the gap is lost for every watcher.
// So the function keeps the set of directory watchers as stable as it can: a watcher that stays in the list stays open, and a file inside a folder with a recursive watch gets no watcher of its own.
// A new target still opens a watcher. A save in the short gap after that can give no event.
export function watchFiles(paths: () => string[], onChange: () => void, delay = DEBOUNCE_MS): { rewatch: () => void; close: () => void } {
  // One watcher for each target, by key. `recursive` tells if the watcher opened as a recursive watch.
  const watchers = new Map<string, { w: FSWatcher; recursive: boolean }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const trigger = (only: string | undefined) => (_event: string, name: string | Buffer | null) => {
    if (closed || (only !== undefined && name && String(name) !== only)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (closed) return;
      rebuild();
      onChange();
    }, delay);
  };

  // Opens the watcher of a target, or does nothing when the target has one. A recursive watch that fails falls back to a plain watch of the top folder.
  const ensure = (key: string, t: Target) => {
    if (watchers.has(key)) return;
    const open = (recursive: boolean) => watch(t.dir, { recursive }, trigger(t.only));
    let w: FSWatcher;
    let recursive = t.recursive;
    try {
      w = open(t.recursive);
    } catch {
      try {
        // A platform with no recursive watch watches the top folder only.
        recursive = false;
        w = open(false);
      } catch {
        return;
      }
    }
    w.on('error', () => {
      // Node closes a failed watcher. The next `rebuild` opens a new one for this target.
      w.close();
      if (watchers.get(key)?.w === w) watchers.delete(key);
    });
    watchers.set(key, { w, recursive });
  };

  const drop = (key: string) => {
    watchers.get(key)?.w.close();
    watchers.delete(key);
  };

  const rebuild = () => {
    const targets = new Map<string, Target>();
    for (const p of paths()) {
      const t = targetOf(p);
      targets.set(keyOf(t), t);
    }
    // A target that stays keeps its watcher. A new watcher is not armed at once on some platforms, so a save right after would be missed.
    for (const key of [...watchers.keys()]) if (!targets.has(key)) drop(key);
    // Folders first: a file inside a folder that is open as a recursive watch needs no watcher.
    for (const [key, t] of targets) if (t.recursive) ensure(key, t);
    const covering: string[] = [];
    for (const [key, t] of targets) {
      const real = t.recursive && watchers.get(key)?.recursive ? realPath(t.dir) : undefined;
      if (real !== undefined) covering.push(real);
    }
    for (const [key, t] of targets) {
      if (t.recursive) continue;
      // A folder that fell back to a plain watch covers no sub folder, so its files keep their watchers.
      // The real path of the folder: a recursive watch does not report a change below a link to a folder outside its tree.
      const real = realPath(t.dir);
      if (real !== undefined && covering.some((root) => isInside(real, root))) drop(key);
      else ensure(key, t);
    }
  };

  rebuild();
  return {
    // Reads the list again. The caller uses it when the list changes with no file event.
    rewatch: () => {
      if (!closed) rebuild();
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
      watchers.forEach(({ w }) => w.close());
      watchers.clear();
    },
  };
}

// The channel of Server-Sent Events to the open pages.
// Event `reload` tells the page to read the new data. Event `invalid` carries the error as JSON `{ message }`.
export class Channel {
  private clients = new Set<ServerResponse>();
  // The error of the last change. A page that connects while it is set gets it at once.
  private error: string | undefined;

  get size(): number {
    return this.clients.size;
  }

  add(res: ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-content-type-options': 'nosniff' });
    res.write(': semspec\n\n');
    if (this.error !== undefined) res.write(frame('invalid', { message: this.error }));
    this.clients.add(res);
    res.on('close', () => this.clients.delete(res));
  }

  reload(): void {
    this.error = undefined;
    this.send(frame('reload', 1));
  }

  invalid(message: string): void {
    // The pages show this error already.
    if (message === this.error) return;
    this.error = message;
    this.send(frame('invalid', { message }));
  }

  close(): void {
    this.clients.forEach((c) => c.end());
    this.clients.clear();
  }

  private send(text: string): void {
    this.clients.forEach((c) => c.write(text));
  }
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
