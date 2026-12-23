// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// What the page asks of serve for the review. Only a page that serve gave has the secret token of the server run,
// so only that page can decide. A built page has no token, makes no request and shows no review action.
// The page never sends a name. The person is the git identity that GET /api/signoff gives.
import type { SignoffCommitResult, SignoffDecideBody, SignoffDecideResult, SignoffPayload, SignoffSincePayload, SignoffStateBody, SignoffWithdrawBody } from '@semspec/core';
import { TOKEN_HEADER, serveToken } from './decisions-source';

async function failure(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return new Error(body.error ?? `The server answered ${res.status}.`);
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  const token = serveToken();
  if (token) headers[TOKEN_HEADER] = token;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

export const fetchSignoff = (): Promise<SignoffPayload> => get<SignoffPayload>('/api/signoff');

export const fetchSince = (graph: string, node: string): Promise<SignoffSincePayload> =>
  get<SignoffSincePayload>(`/api/signoff/since?graph=${encodeURIComponent(graph)}&node=${encodeURIComponent(node)}`);

export async function fetchPatch(): Promise<string> {
  const res = await fetch('/api/signoff/patch');
  if (!res.ok) throw await failure(res);
  return res.text();
}

export const sendDecision = (body: SignoffDecideBody): Promise<SignoffDecideResult> => post<SignoffDecideResult>('/api/signoff/decide', body);

export const sendState = (body: SignoffStateBody): Promise<SignoffDecideResult> => post<SignoffDecideResult>('/api/signoff/state', body);

export const sendWithdraw = (body: SignoffWithdrawBody): Promise<{ graph: string; node: string; withdrawn: number }> => post('/api/signoff/withdraw', body);

export const sendCommit = (): Promise<{ commits: SignoffCommitResult[] }> => post<{ commits: SignoffCommitResult[] }>('/api/signoff/commit', {});
