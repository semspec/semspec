// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The Web Worker of the layouts. It reads a request, runs the pure layout and sends back the positions.
import { runLayout } from './layout-run';
import type { LayoutReply, LayoutRequest } from './layout-client';

const scope = self as unknown as { onmessage: ((e: MessageEvent<LayoutRequest>) => void) | null; postMessage(message: LayoutReply): void };

scope.onmessage = (e) => {
  const { id } = e.data;
  try {
    const map = runLayout(e.data);
    scope.postMessage({ id, positions: Array.from(map, ([node, p]) => [node, p.x, p.y] as [string, number, number]) });
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
