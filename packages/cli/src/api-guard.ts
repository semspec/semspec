// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The checks that each write endpoint of serve makes before it acts: the Host and the Origin header, the method,
// the secret token of the server run, the content type, the size of the body and the shape of the body.
// The decision endpoints and the sign-off endpoints share this module.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

// The header of the secret token of a server run.
export const TOKEN_HEADER = 'x-semspec-token';
// The largest body of a write request, in bytes.
export const MAX_BODY = 64 * 1024;

// The address that the server listens on.
export interface ServerAddress {
  bind: string;
  port: number;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);
const isIpLiteral = (name: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(':');

// True when the bind host is a loopback address, so only this machine reaches the server.
export function isLoopbackHost(bind: string): boolean {
  const name = bind.replace(/^\[|\]$/g, '').toLowerCase();
  return LOOPBACK.has(name) || /^127\./.test(name);
}

// Splits the Host header into a name and a port. It returns undefined for a header that is not valid.
function splitHost(value: string): { name: string; port: string } | undefined {
  const match = /^(\[[0-9a-f:.]+\]|[^\s:/?#@\[\]]+)(?::(\d{1,5}))?$/i.exec(value.trim());
  if (!match) return undefined;
  return { name: match[1].replace(/^\[|\]$/g, '').toLowerCase(), port: match[2] ?? '80' };
}

// True when the Host header names this server. The name is the bind host. A server on a loopback address also answers to the other loopback names.
// A server on a wildcard address answers to any IP address, because the name of the interface is not known, and a name that a rebinding attack controls is never an IP address.
export function hostAllowed(header: string | undefined, bind: string, port: number): boolean {
  const got = header === undefined ? undefined : splitHost(header);
  if (!got || got.port !== String(port)) return false;
  const name = bind.replace(/^\[|\]$/g, '').toLowerCase();
  if (got.name === name) return true;
  const wildcard = name === '0.0.0.0' || name === '::' || name === '';
  if (wildcard) return isIpLiteral(got.name) || got.name === 'localhost';
  return isLoopbackHost(name) && LOOPBACK.has(got.name);
}

// True when the token of the request is the token of the server run. The comparison takes the same time for each token.
export function tokenMatches(given: string | string[] | undefined, expected: string): boolean {
  const a = createHash('sha256').update(typeof given === 'string' ? given : '').digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b) && typeof given === 'string' && given.length > 0;
}

// A refusal of a request: the status and the message.
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Checks the Host and the Origin header of a request to a path under `/api/`. It returns the message of the refusal, or undefined.
export function apiOriginProblem(req: IncomingMessage, bind: string, port: number): string | undefined {
  if (!hostAllowed(req.headers.host, bind, port)) return 'The Host header does not name this server, so the server refuses the request.';
  const origin = req.headers.origin;
  if (origin !== undefined && String(origin).toLowerCase() !== `http://${req.headers.host!.toLowerCase()}`) return 'The Origin header is not the origin of this server, so the server refuses the request.';
  return undefined;
}

// Reads the body of a request as text. A body over the limit gives a Refusal with the status 413.
export function readBody(req: IncomingMessage): Promise<string> {
  const length = Number(req.headers['content-length']);
  if (Number.isFinite(length) && length > MAX_BODY) return Promise.reject(new Refusal(413, `The body is larger than ${MAX_BODY} bytes.`));
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        done = true;
        fail(new Refusal(413, `The body is larger than ${MAX_BODY} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!done) ok(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', fail);
  });
}

// The JSON object of a body text. It throws a Refusal with the status 400 when the text is not a JSON object with known keys only.
export function parseJsonObject(text: string, keys: string[]): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Refusal(400, 'The body is not valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refusal(400, 'The body must be a JSON object.');
  const body = value as Record<string, unknown>;
  const unknown = Object.keys(body).filter((k) => !keys.includes(k));
  if (unknown.length) throw new Refusal(400, `The body has the unknown field "${unknown[0]}". The fields are: ${keys.length ? keys.join(', ') : 'none'}.`);
  return body;
}

// Throws a Refusal with the status 400 unless the field of the body is a text. `optional` lets the field be absent.
export function requireText(body: Record<string, unknown>, key: string, optional = false): void {
  if (body[key] === undefined && optional) return;
  if (typeof body[key] !== 'string' || (!optional && !body[key])) throw new Refusal(400, `The field "${key}" must be a text.`);
}

// The checks of a write request before the body is read: the Host and the Origin, the method (POST), the token and the content type.
// It throws a Refusal. The caller sends the refusal with `sendRefusal`.
export function checkWriteRequest(req: IncomingMessage, address: ServerAddress, token: string): void {
  const problem = apiOriginProblem(req, address.bind, address.port);
  if (problem) throw new Refusal(403, problem);
  if (req.method !== 'POST') throw new Refusal(405, 'Use POST for this path.');
  if (!tokenMatches(req.headers[TOKEN_HEADER], token)) throw new Refusal(403, `The header ${TOKEN_HEADER} is missing or wrong, so the server refuses the request.`);
  if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] ?? ''))) throw new Refusal(415, 'The content type must be application/json.');
}

// The checks of a read request: the Host and the Origin, and the method (GET).
export function checkReadRequest(req: IncomingMessage, address: ServerAddress): void {
  const problem = apiOriginProblem(req, address.bind, address.port);
  if (problem) throw new Refusal(403, problem);
  if (req.method !== 'GET') throw new Refusal(405, 'Use GET for this path.');
}

export const sendJson = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(body));

// Sends the answer to a refusal. A refusal ends the request, so the server closes the connection when the body can stay unread.
export function sendRefusal(req: IncomingMessage, res: ServerResponse, e: Refusal): void {
  const headers: Record<string, string> = {};
  if (e.status === 405) headers.allow = /Use GET/.test(e.message) ? 'GET' : 'POST';
  if (e.status === 413 || e.status === 403 || e.status === 415 || e.status === 405) headers.connection = 'close';
  sendJson(res, e.status, { error: e.message }, headers);
  if (e.status === 413) res.once('finish', () => req.destroy());
}
