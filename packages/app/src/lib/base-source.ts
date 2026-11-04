// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// What the page asks of the server that served it: the diff of a base, and the branches and tags of the repository.
// A built page has no server of this kind. It never calls these functions.
import type { PageDiff } from '@semspec/core';

export interface Refs {
  branches: string[];
  tags: string[];
}

async function read<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body as T;
}

// The diff of each graph against a base. The server reads the files again for each call.
export const fetchDiff = (base: string): Promise<PageDiff> => read<PageDiff>(`/api/diff?base=${encodeURIComponent(base)}`);

export const fetchRefs = (): Promise<Refs> => read<Refs>('/api/refs');
