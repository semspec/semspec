// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The type of a worker that Vite builds into the bundle. The page may open from a `file:` address, so the worker code is inline.
declare module '*?worker&inline' {
  const Worker: new () => globalThis.Worker;
  export default Worker;
}
