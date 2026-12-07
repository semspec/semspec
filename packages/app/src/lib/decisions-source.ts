// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// What the page asks of the server for the decision dashboard. Only a page that serve gave has the secret token of the
// server run, so only that page has a dashboard. A built page has no token, makes no request and shows no entry.
import type { DecisionAnswerBody, DecisionAnswerResult, DecisionsPayload } from '@semspec/core';

// The header that carries the token. The server checks it.
export const TOKEN_HEADER = 'x-semspec-token';

let token: string | undefined;

export function setDecisionsToken(next: string | undefined): void {
  token = next;
}

// True when the server gave the page a token.
export const hasDecisionsToken = (): boolean => token !== undefined;

// The token of the server run, or undefined. The sign-off requests send it too.
export const serveToken = (): string | undefined => token;

// Reads the token that serve wrote into the page. A page with no such element has none.
export function readServeToken(doc: Document = document): string | undefined {
  const el = doc.getElementById('serve-data');
  if (!el?.textContent) return undefined;
  try {
    const value = (JSON.parse(el.textContent) as { token?: unknown }).token;
    return typeof value === 'string' && value ? value : undefined;
  } catch {
    return undefined;
  }
}

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body as T;
}

export async function fetchDecisions(): Promise<DecisionsPayload> {
  return json<DecisionsPayload>(await fetch('/api/decisions', { headers: { accept: 'application/json' } }));
}

export async function sendAnswer(body: DecisionAnswerBody): Promise<DecisionAnswerResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  if (token) headers[TOKEN_HEADER] = token;
  return json<DecisionAnswerResult>(await fetch('/api/decisions/answer', { method: 'POST', headers, body: JSON.stringify(body) }));
}
