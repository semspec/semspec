// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the decision endpoints of serve (req-decision-dashboard): the list of several graphs, the answer of a person,
// the reload event after a new request in the log, and the refusals of the write endpoint. Each refusal test checks
// that nothing was written. The person is set by the option of the server, so no test reads the git configuration of the developer.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { get, request as httpRequest, type IncomingMessage } from 'node:http';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { DecisionsPayload } from '@semspec/core';
import { callTool } from '@semspec/mcp';
import { MAX_BODY, TOKEN_HEADER, gitUserName, hostAllowed, personName, tokenMatches } from '../packages/cli/src/decisions-api';
import { decisionStore } from '../packages/cli/src/decisions';
import { pageFor, startServer, startWorkspaceServer, workspacePageFor } from '../packages/cli/src/index';
import { mcpLoader } from '../packages/cli/src/mcp';
import { T1, T2, T3, VARIANTS, request, writeVariant, type Variant } from './helpers/decisions';

const made: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'decisions-serve-'));
  made.push(dir);
  return dir;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const WATCH_START_MS = 300;

interface Fixture {
  dir: string;
  workspace: string;
  // The graphs by id: the variant and its paths.
  graphs: Record<string, { v: Variant; graphPath: string; profilePath: string; dir: string }>;
}

// A workspace of 3 graphs: the shop and the library profiles with decisions on, and a copy of the shop profile with the key "decisions" removed.
function fixture(): Fixture {
  const root = tmp();
  const graphs: Fixture['graphs'] = {};
  const plain = { ...VARIANTS[0], input: Object.fromEntries(Object.entries(VARIANTS[0].input).filter(([k]) => k !== 'decisions')) };
  for (const [id, v] of [['shop', VARIANTS[0]], ['library', VARIANTS[1]], ['plain', plain]] as const) {
    const w = writeVariant(v);
    made.push(w.dir);
    graphs[id] = { v, ...w };
  }
  const workspace = join(root, 'workspace.json');
  writeFileSync(workspace, JSON.stringify({ title: 'Invented', graphs: Object.entries(graphs).map(([id, g]) => ({ id, label: `Project ${id}`, graph: g.graphPath, profile: g.profilePath })) }));
  return { dir: root, workspace, graphs };
}

const tool = (workspace: string, name: string, args: Record<string, unknown>, now = T1) => callTool(mcpLoader({ workspace }), name, args, decisionStore(() => now)) as Record<string, any>;
const ask = (f: Fixture, graph: string, over: Record<string, unknown> = {}, now = T1) => tool(f.workspace, 'decide', request({ graph, ...over }), now);

async function serve(f: Fixture, person = 'Dana') {
  const server = await startWorkspaceServer(f.workspace, 0, '127.0.0.1', undefined, { person, now: () => T3 });
  const html = await (await fetch(server.url)).text();
  const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1];
  return { server, url: server.url, token, html };
}

interface Raw {
  status: number;
  headers: IncomingMessage['headers'];
  text: string;
  json: any;
}

// A request with full control of the method, the headers and the body. `chunks` sends a body with no content length.
function raw(url: string, method: string, path: string, options: { headers?: Record<string, string>; body?: string | Buffer; chunks?: Buffer[] } = {}): Promise<Raw> {
  const u = new URL(url);
  return new Promise((ok, fail) => {
    let done = false;
    const req = httpRequest({ host: u.hostname, port: u.port, method, path, headers: options.headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () => {
        done = true;
        ok({ status: res.statusCode!, headers: res.headers, text, json: text.startsWith('{') ? JSON.parse(text) : undefined });
      });
    });
    // A server that refuses a large body closes the connection. The answer arrived by then.
    req.on('error', (e) => !done && fail(e));
    if (options.chunks) options.chunks.forEach((c) => req.write(c));
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const JSON_HEADERS = (token?: string, extra: Record<string, string> = {}): Record<string, string> => ({ 'content-type': 'application/json', ...(token ? { [TOKEN_HEADER]: token } : {}), ...extra });
const answerOf = (url: string, token: string | undefined, body: unknown, extra: Record<string, string> = {}) => raw(url, 'POST', '/api/decisions/answer', { headers: JSON_HEADERS(token, extra), body: JSON.stringify(body) });
const list = async (url: string): Promise<DecisionsPayload> => (await fetch(new URL('/api/decisions', url))).json() as Promise<DecisionsPayload>;

// What the graphs hold: the decision log, and each file in the graph folder with its text.
function snapshot(f: Fixture): string {
  return JSON.stringify(
    Object.entries(f.graphs).map(([id, g]) => {
      const log = join(g.dir, g.v.names.log);
      const files = (readdirSync(g.graphPath, { recursive: true }) as string[]).sort();
      return [id, existsSync(log) ? readFileSync(log, 'utf8') : null, files.map((x) => [x, statSync(join(g.graphPath, x)).isFile() ? readFileSync(join(g.graphPath, x), 'utf8') : 'folder'])];
    }),
  );
}

function openEvents(url: string) {
  const names: string[] = [];
  let res: IncomingMessage | undefined;
  const connected = new Promise<void>((ok) => {
    get(new URL('/events', url), (r) => {
      res = r;
      r.setEncoding('utf8');
      r.on('data', (chunk: string) => {
        for (const m of chunk.matchAll(/^event: (.*)$/gm)) names.push(m[1]);
      });
      ok();
    });
  });
  const until = async (count: number, ms = 5000) => {
    for (let waited = 0; names.length < count && waited < ms; waited += 20) await sleep(20);
    return names.length >= count;
  };
  return { ready: connected.then(() => sleep(WATCH_START_MS)), names, until, close: () => res?.destroy() };
}

describe('req-decision-dashboard: across (the list of the server)', () => {
  it('lists the decisions of the graphs that have the key decisions and leaves out a graph with no such key', async () => {
    const f = fixture();
    const shop = ask(f, 'shop', { concerns: ['low1'], blocking: true, meanwhile: 'Write the tests first.', kind: f.graphs.shop.v.kinds.wording });
    const style = ask(f, 'shop', { question: 'Which style?', kind: f.graphs.shop.v.kinds.style });
    const library = ask(f, 'library', { concerns: ['top2'] }, T2);
    const { server, url } = await serve(f);
    try {
      const res = await fetch(new URL('/api/decisions', url), { headers: { accept: 'application/json' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as DecisionsPayload;
      expect(body.person).toBe('Dana');
      expect(body.graphs.map((g) => [g.id, g.label])).toEqual([['shop', 'Project shop'], ['library', 'Project library']]);
      const decisions = (id: string) => body.graphs.find((g) => g.id === id)!.decisions!;
      expect(decisions('shop').map((d) => d.id)).toEqual([shop.id, style.id]);
      expect(decisions('shop')[0]).toMatchObject({ status: 'open', blocking: true, meanwhile: 'Write the tests first.', askedBy: ['agent-1'], concerns: ['low1'], route: { to: 'person', name: 'Dana' }, askedAt: T1 });
      expect(decisions('shop')[0].options.map((o) => o.id)).toEqual(['short', 'long']);
      expect(decisions('shop')[0].recommended.option).toBe('short');
      // A decision that a rule routed to the agent is answered.
      expect(decisions('shop')[1]).toMatchObject({ status: 'answered', answer: { by: { type: 'agent' }, choice: 'short' }, history: [] });
      expect(decisions('library')[0]).toMatchObject({ id: library.id, route: { to: 'role', name: 'editor' } });
    } finally {
      await server.close();
    }
  });

  it('reports the error of 1 graph and still lists the other graphs', async () => {
    const f = fixture();
    ask(f, 'shop');
    ask(f, 'library');
    const library = f.graphs.library;
    writeFileSync(join(library.dir, library.v.names.log), 'this line is not JSON\n');
    const { server, url } = await serve(f);
    try {
      const body = await list(url);
      expect(body.graphs.map((g) => g.id)).toEqual(['shop', 'library']);
      expect(body.graphs[0].decisions).toHaveLength(1);
      expect(body.graphs[1].decisions).toBeUndefined();
      expect(body.graphs[1].error).toMatch(/Line 1 of the decision log .* is not valid JSON/);
    } finally {
      await server.close();
    }
  });

  it('lists nothing for a server whose graphs have no key decisions, and 1 graph is a workspace with 1 graph', async () => {
    const w = writeVariant(VARIANTS[1]);
    made.push(w.dir);
    const v = VARIANTS[1];
    const first = callTool(mcpLoader({ graph: w.graphPath, profile: w.profilePath }), 'decide', request({ concerns: ['top1'] }), decisionStore(() => T1)) as Record<string, any>;
    const server = await startServer(w.graphPath, w.profilePath, 0, '127.0.0.1', [], undefined, { person: 'Sam' });
    try {
      const body = await list(server.url);
      expect(body.graphs.map((g) => [g.id, g.label, g.decisions!.map((d) => d.id)])).toEqual([['main', 'Invented library', [first.id]]]);
      expect(v.label).toBe('library');
    } finally {
      await server.close();
    }
    const plain = writeVariant({ ...v, input: Object.fromEntries(Object.entries(v.input).filter(([k]) => k !== 'decisions')) });
    made.push(plain.dir);
    const off = await startServer(plain.graphPath, plain.profilePath, 0, '127.0.0.1', [], undefined, { person: 'Sam' });
    try {
      expect((await list(off.url)).graphs).toEqual([]);
    } finally {
      await off.close();
    }
  });
});

describe.each([['shop'], ['library']])('req-decision-dashboard: answer in the graph %s', (id) => {
  it('records the choice of a person, writes the node file and the log, and returns the updated decision', async () => {
    const f = fixture();
    const g = f.graphs[id];
    const open = ask(f, id, { concerns: ['top2'], blocking: true, meanwhile: 'Wait.' });
    const { server, url, token } = await serve(f, 'Eve');
    try {
      const res = await answerOf(url, token, { graph: id, id: open.id, choice: 'long', reason: 'Words are clearer.' });
      expect(res.status).toBe(200);
      expect(res.json.graph).toBe(id);
      expect(res.json.decision).toMatchObject({ id: open.id, status: 'answered', answer: { by: { type: 'person', name: 'Eve' }, choice: 'long', reason: 'Words are clearer.', time: T3 } });
      // The log has the event, and the node file is in the graph folder.
      const events = readFileSync(join(g.dir, g.v.names.log), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(events.at(-1)).toMatchObject({ type: 'answered', id: open.id, by: { type: 'person', name: 'Eve' }, choice: 'long', time: T3 });
      const node = parse(readFileSync(join(g.graphPath, g.v.names.folder, `${open.id}.yaml`), 'utf8')) as Record<string, unknown>;
      expect(node).toMatchObject({ [g.v.names.kind]: g.v.names.decisionKind, [g.v.names.takenBy]: 'person', [g.v.names.by]: 'Eve', [g.v.names.choice]: 'long', [g.v.names.links]: ['top2'] });
      // The list shows the answer.
      const after = (await list(url)).graphs.find((x) => x.id === id)!.decisions!;
      expect(after[0]).toMatchObject({ status: 'answered', answer: { by: { name: 'Eve' } } });
    } finally {
      await server.close();
    }
  });

  it('records another answer with a reason and refuses another answer with no reason', async () => {
    const f = fixture();
    const open = ask(f, id);
    const { server, url, token } = await serve(f);
    try {
      const before = snapshot(f);
      const refused = await answerOf(url, token, { graph: id, id: open.id, other: 'Neither', reason: '  ' });
      expect(refused.status).toBe(400);
      expect(refused.json.error).toBe('An answer in other words needs a reason.');
      expect(snapshot(f)).toBe(before);
      const done = await answerOf(url, token, { graph: id, id: open.id, other: '  Neither  ', reason: 'Both are too long.' });
      expect(done.status).toBe(200);
      expect(done.json.decision.answer).toMatchObject({ other: 'Neither', reason: 'Both are too long.', by: { type: 'person', name: 'Dana' } });
      expect(done.json.decision.answer.choice).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it('replaces the answer of an agent and keeps the old answer in the history', async () => {
    const f = fixture();
    const taken = ask(f, id, { kind: f.graphs[id].v.kinds.style });
    expect(taken.status).toBe('answered');
    const { server, url, token } = await serve(f);
    try {
      const res = await answerOf(url, token, { graph: id, id: taken.id, choice: 'long' });
      expect(res.status).toBe(200);
      expect(res.json.decision.answer.by.type).toBe('person');
      expect(res.json.decision.history).toHaveLength(1);
      expect(res.json.decision.history[0].by.type).toBe('agent');
    } finally {
      await server.close();
    }
  });
});

describe('req-decision-dashboard: live', () => {
  it('sends the event reload to an open page when an agent adds a request to the log, and the list shows it', async () => {
    const f = fixture();
    ask(f, 'shop');
    const { server, url } = await serve(f);
    const page = openEvents(url);
    try {
      await page.ready;
      expect((await list(url)).graphs[1].decisions).toEqual([]);
      ask(f, 'library', { question: 'A question that arrives later?' }, T2);
      expect(await page.until(1)).toBe(true);
      expect(page.names).toEqual(['reload']);
      const library = (await list(url)).graphs[1].decisions!;
      expect(library.map((d) => d.question)).toEqual(['A question that arrives later?']);
    } finally {
      page.close();
      await server.close();
    }
  });

  it('sends the event reload after an answer, because the node file lands in the graph folder', async () => {
    const f = fixture();
    const open = ask(f, 'shop');
    const { server, url, token } = await serve(f);
    const page = openEvents(url);
    try {
      await page.ready;
      expect((await answerOf(url, token, { graph: 'shop', id: open.id, choice: 'short' })).status).toBe(200);
      expect(await page.until(1)).toBe(true);
    } finally {
      page.close();
      await server.close();
    }
  });
});

describe('req-decision-dashboard: safe-write (refusals)', () => {
  // A valid body for the tests that change 1 part.
  const valid = (f: Fixture) => ({ graph: 'shop', id: ask(f, 'shop').id, choice: 'short', reason: 'A reason.' });
  async function refused(run: (f: Fixture, s: Awaited<ReturnType<typeof serve>>, body: ReturnType<typeof valid>) => Promise<Raw[]>, statuses: number[]) {
    const f = fixture();
    const body = valid(f);
    const s = await serve(f);
    try {
      const before = snapshot(f);
      const results = await run(f, s, body);
      expect(results.map((r) => r.status)).toEqual(statuses);
      expect(snapshot(f)).toBe(before);
      // The same request with all parts valid is taken. The refusals above are the only reason.
      expect((await answerOf(s.url, s.token, body)).status).toBe(200);
    } finally {
      await s.server.close();
    }
  }

  it('refuses a request whose Host header is not the host and the port of the server, and writes nothing', async () => {
    await refused(async (_f, s, body) => {
      const port = new URL(s.url).port;
      return [
        await answerOf(s.url, s.token, body, { host: `evil.example:${port}` }),
        await answerOf(s.url, s.token, body, { host: '127.0.0.1:1' }),
        await answerOf(s.url, s.token, body, { host: '127.0.0.1' }),
        await answerOf(s.url, s.token, body, { host: `127.0.0.1.evil.example:${port}` }),
      ];
    }, [403, 403, 403, 403]);
  });

  it('refuses a request with an Origin header that is not the origin of the server, and writes nothing', async () => {
    await refused(async (_f, s, body) => {
      const port = new URL(s.url).port;
      return [
        await answerOf(s.url, s.token, body, { origin: 'https://evil.example' }),
        await answerOf(s.url, s.token, body, { origin: `http://evil.example:${port}` }),
        await answerOf(s.url, s.token, body, { origin: 'null' }),
        await answerOf(s.url, s.token, body, { origin: `https://127.0.0.1:${port}` }),
      ];
    }, [403, 403, 403, 403]);
  });

  it('takes a request from the origin of the server', async () => {
    const f = fixture();
    const s = await serve(f);
    try {
      const body = valid(f);
      expect((await answerOf(s.url, s.token, body, { origin: new URL(s.url).origin })).status).toBe(200);
    } finally {
      await s.server.close();
    }
  });

  it('refuses a request without the token of the server run or with a wrong token, and writes nothing', async () => {
    await refused(async (_f, s, body) => [
      await answerOf(s.url, undefined, body),
      await answerOf(s.url, '', body),
      await answerOf(s.url, 'wrong', body),
      await answerOf(s.url, s.token.replace(/.$/, (c) => (c === '0' ? '1' : '0')), body),
      await answerOf(s.url, `${s.token}0`, body),
    ], [403, 403, 403, 403, 403]);
  });

  it('refuses a token of another server run', async () => {
    const f = fixture();
    const body = valid(f);
    const a = await serve(f);
    const b = await serve(f);
    try {
      expect(a.token).not.toBe(b.token);
      const before = snapshot(f);
      expect((await answerOf(a.url, b.token, body)).status).toBe(403);
      expect(snapshot(f)).toBe(before);
    } finally {
      await a.server.close();
      await b.server.close();
    }
  });

  it('refuses a method other than POST with 405, and writes nothing', async () => {
    await refused(async (_f, s, body) => [
      await raw(s.url, 'GET', '/api/decisions/answer', { headers: JSON_HEADERS(s.token) }),
      await raw(s.url, 'PUT', '/api/decisions/answer', { headers: JSON_HEADERS(s.token), body: JSON.stringify(body) }),
      await raw(s.url, 'DELETE', '/api/decisions/answer', { headers: JSON_HEADERS(s.token) }),
      await raw(s.url, 'POST', '/api/decisions', { headers: JSON_HEADERS(s.token), body: JSON.stringify(body) }),
    ], [405, 405, 405, 405]);
  });

  it('refuses a content type other than application/json with 415, and writes nothing', async () => {
    await refused(async (_f, s, body) => [
      await raw(s.url, 'POST', '/api/decisions/answer', { headers: { 'content-type': 'text/plain', [TOKEN_HEADER]: s.token }, body: JSON.stringify(body) }),
      await raw(s.url, 'POST', '/api/decisions/answer', { headers: { 'content-type': 'application/x-www-form-urlencoded', [TOKEN_HEADER]: s.token }, body: JSON.stringify(body) }),
      await raw(s.url, 'POST', '/api/decisions/answer', { headers: { [TOKEN_HEADER]: s.token }, body: JSON.stringify(body) }),
      await raw(s.url, 'POST', '/api/decisions/answer', { headers: { 'content-type': 'application/jsonp', [TOKEN_HEADER]: s.token }, body: JSON.stringify(body) }),
    ], [415, 415, 415, 415]);
  });

  it('takes a content type of application/json with a charset', async () => {
    const f = fixture();
    const s = await serve(f);
    try {
      const res = await raw(s.url, 'POST', '/api/decisions/answer', { headers: { 'content-type': 'application/json; charset=utf-8', [TOKEN_HEADER]: s.token }, body: JSON.stringify(valid(f)) });
      expect(res.status).toBe(200);
    } finally {
      await s.server.close();
    }
  });

  it('refuses a body over 64 KB with 413, with or without a content length, and writes nothing', async () => {
    await refused(async (_f, s, body) => {
      const big = JSON.stringify({ ...body, reason: 'x'.repeat(MAX_BODY + 10) });
      return [
        await raw(s.url, 'POST', '/api/decisions/answer', { headers: JSON_HEADERS(s.token), body: big }),
        await raw(s.url, 'POST', '/api/decisions/answer', { headers: JSON_HEADERS(s.token), chunks: [Buffer.from(big.slice(0, 40000)), Buffer.from(big.slice(40000))] }),
      ];
    }, [413, 413]);
  });

  it('refuses a body that is not a JSON object with the expected fields with 400, and writes nothing', async () => {
    await refused(async (_f, s, body) => {
      const post = (text: string) => raw(s.url, 'POST', '/api/decisions/answer', { headers: JSON_HEADERS(s.token), body: text });
      return [
        await post('not json'),
        await post(''),
        await post('[1,2]'),
        await post('"text"'),
        await post('null'),
        await post(JSON.stringify({ id: body.id, choice: 'short' })),
        await post(JSON.stringify({ graph: body.graph, choice: 'short' })),
        await post(JSON.stringify({ ...body, graph: 5 })),
        await post(JSON.stringify({ ...body, choice: ['short'] })),
        await post(JSON.stringify({ ...body, reason: 5 })),
        await post(JSON.stringify({ ...body, person: 'Mallory' })),
        await post(JSON.stringify({ ...body, by: { type: 'person', name: 'Mallory' } })),
      ];
    }, Array(12).fill(400));
  });

  it('refuses an unknown graph, a graph with no key decisions and an unknown decision with 404, and writes nothing', async () => {
    await refused(async (_f, s, body) => [
      await answerOf(s.url, s.token, { ...body, graph: 'nowhere' }),
      await answerOf(s.url, s.token, { ...body, graph: 'plain' }),
      await answerOf(s.url, s.token, { ...body, graph: 'library' }),
      await answerOf(s.url, s.token, { ...body, id: 'dec-unknown' }),
      await answerOf(s.url, s.token, { ...body, id: '../../escape' }),
      await answerOf(s.url, s.token, { ...body, id: '../log' }),
      await answerOf(s.url, s.token, { ...body, id: '/etc/passwd' }),
    ], [404, 404, 404, 404, 404, 404, 404]);
  });

  it('refuses an answer that the core refuses with 400 and the message of the core, and writes nothing', async () => {
    const f = fixture();
    const body = valid(f);
    const s = await serve(f);
    try {
      const before = snapshot(f);
      const post = (extra: Record<string, unknown>) => answerOf(s.url, s.token, { graph: body.graph, id: body.id, ...extra });
      const badChoice = await post({ choice: 'tiny' });
      expect(badChoice.status).toBe(400);
      expect(badChoice.json.error).toContain('The choice "tiny" is not an option');
      const both = await post({ choice: 'short', other: 'Rack', reason: 'Why' });
      expect(both.status).toBe(400);
      expect(both.json.error).toContain('Give 1 of "choice"');
      const none = await post({ reason: 'Only a reason' });
      expect(none.status).toBe(400);
      expect(none.json.error).toContain('Give 1 of "choice"');
      expect(snapshot(f)).toBe(before);
    } finally {
      await s.server.close();
    }
  });

  it('applies the same check of the Host header to the other endpoints of the API', async () => {
    const f = fixture();
    const s = await serve(f);
    const port = new URL(s.url).port;
    try {
      for (const path of ['/api/decisions', '/api/refs', '/api/diff?base=main']) {
        expect((await raw(s.url, 'GET', path, { headers: { host: `evil.example:${port}` } })).status).toBe(403);
        expect((await raw(s.url, 'GET', path, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
      }
      expect((await raw(s.url, 'GET', '/api/diff', {})).status).toBe(400);
      expect((await raw(s.url, 'GET', '/api/decisions', {})).status).toBe(200);
      // The page itself still loads for any Host, as before.
      expect((await raw(s.url, 'GET', '/', { headers: { host: `evil.example:${port}` } })).status).toBe(200);
    } finally {
      await s.server.close();
    }
  });

  it('answers to localhost for a server on 127.0.0.1', async () => {
    const f = fixture();
    const s = await serve(f);
    const port = new URL(s.url).port;
    try {
      expect((await raw(s.url, 'GET', '/api/decisions', { headers: { host: `localhost:${port}`, origin: `http://localhost:${port}` } })).status).toBe(200);
    } finally {
      await s.server.close();
    }
  });
});

describe('req-decision-dashboard: safe-write (the checks as functions)', () => {
  it('names the hosts that a server on a given address answers to', () => {
    // A server on a loopback address answers to the loopback names, with its port.
    expect(hostAllowed('127.0.0.1:4173', '127.0.0.1', 4173)).toBe(true);
    expect(hostAllowed('localhost:4173', '127.0.0.1', 4173)).toBe(true);
    expect(hostAllowed('LOCALHOST:4173', '127.0.0.1', 4173)).toBe(true);
    expect(hostAllowed('[::1]:4173', '127.0.0.1', 4173)).toBe(true);
    expect(hostAllowed('127.0.0.1:4174', '127.0.0.1', 4173)).toBe(false);
    expect(hostAllowed('127.0.0.1', '127.0.0.1', 4173)).toBe(false);
    expect(hostAllowed(undefined, '127.0.0.1', 4173)).toBe(false);
    expect(hostAllowed('evil.example:4173', '127.0.0.1', 4173)).toBe(false);
    expect(hostAllowed('127.0.0.1:4173@evil.example', '127.0.0.1', 4173)).toBe(false);
    expect(hostAllowed('', '127.0.0.1', 4173)).toBe(false);
    // A server on 1 address of a network answers to this address only.
    expect(hostAllowed('192.168.1.5:4173', '192.168.1.5', 4173)).toBe(true);
    expect(hostAllowed('localhost:4173', '192.168.1.5', 4173)).toBe(false);
    expect(hostAllowed('devbox.lan:4173', 'devbox.lan', 4173)).toBe(true);
    expect(hostAllowed('other.lan:4173', 'devbox.lan', 4173)).toBe(false);
    // A server on a wildcard address answers to any IP address and to localhost, but never to a name that a rebinding attack controls.
    expect(hostAllowed('192.168.1.5:4173', '0.0.0.0', 4173)).toBe(true);
    expect(hostAllowed('[fe80::1]:4173', '::', 4173)).toBe(true);
    expect(hostAllowed('localhost:4173', '0.0.0.0', 4173)).toBe(true);
    expect(hostAllowed('evil.example:4173', '0.0.0.0', 4173)).toBe(false);
    expect(hostAllowed('192.168.1.5:80', '0.0.0.0', 4173)).toBe(false);
    // A header with no port means port 80.
    expect(hostAllowed('localhost', '127.0.0.1', 80)).toBe(true);
  });

  it('compares the token with no difference in the work for a wrong token and never accepts an empty token', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abd', 'abc')).toBe(false);
    expect(tokenMatches('abcd', 'abc')).toBe(false);
    expect(tokenMatches('', 'abc')).toBe(false);
    expect(tokenMatches('', '')).toBe(false);
    expect(tokenMatches(undefined, 'abc')).toBe(false);
    expect(tokenMatches(['abc'], 'abc')).toBe(false);
  });
});

describe('req-decision-dashboard: person', () => {
  // A configuration of git that holds no name: the global file is empty and the system file is off.
  function quietEnv() {
    const empty = join(tmp(), 'gitconfig');
    writeFileSync(empty, '');
    return { ...process.env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1' };
  }
  const git = (dir: string, args: string[], env: NodeJS.ProcessEnv) => execFileSync('git', args, { cwd: dir, env, stdio: 'ignore' });

  it('uses the person of the option of the server and records it on an answer', async () => {
    const f = fixture();
    const open = ask(f, 'shop');
    const { server, url, token } = await serve(f, 'Eve Option');
    try {
      expect((await list(url)).person).toBe('Eve Option');
      const res = await answerOf(url, token, { graph: 'shop', id: open.id, choice: 'short' });
      expect(res.json.decision.answer.by).toEqual({ type: 'person', name: 'Eve Option' });
    } finally {
      await server.close();
    }
  });

  it('reads git config user.name in the folder of the profile when the server has no option', () => {
    const env = quietEnv();
    const dir = tmp();
    git(dir, ['init', '-q'], env);
    git(dir, ['config', '--local', 'user.name', 'Repo Person'], env);
    // The variables of another repository do not change the answer.
    const hostile = { ...env, GIT_DIR: join(tmp(), 'other.git'), GIT_WORK_TREE: tmp(), GIT_INDEX_FILE: join(tmp(), 'index') };
    expect(gitUserName(dir, hostile)).toBe('Repo Person');
    expect(personName(dir, undefined, hostile)).toBe('Repo Person');
    // The option wins.
    expect(personName(dir, 'Option Person', hostile)).toBe('Option Person');
  });

  it('serves the name of the git configuration of the profile folder', async () => {
    const env = quietEnv();
    const f = fixture();
    git(f.graphs.shop.dir, ['init', '-q'], env);
    git(f.graphs.shop.dir, ['config', '--local', 'user.name', 'Folder Person'], env);
    const server = await startWorkspaceServer(f.workspace, 0, '127.0.0.1');
    try {
      expect((await list(server.url)).person).toBe('Folder Person');
    } finally {
      await server.close();
    }
  });

  it('falls back to the user name of the operating system when git has no name', () => {
    const env = quietEnv();
    const dir = tmp();
    expect(gitUserName(dir, env)).toBeUndefined();
    expect(personName(dir, undefined, env)).toBe(userInfo().username.trim() || 'person');
    expect(personName(join(dir, 'no-such-folder'), '  ', env)).toBe(userInfo().username.trim() || 'person');
  });

  it('never gives the name a control character or more than 100 characters', () => {
    expect(personName('.', 'Line\none')).toBe('Line one');
    expect(personName('.', 'x'.repeat(300))).toHaveLength(100);
  });
});

describe('req-decision-dashboard: built page', () => {
  it('puts the token into a served page only, so a built page has no dashboard', async () => {
    const f = fixture();
    const g = f.graphs.shop;
    const built = await pageFor(g.graphPath, g.profilePath, []);
    expect(built.html).not.toContain('id="serve-data"');
    expect((await workspacePageFor(f.workspace)).html).not.toContain('id="serve-data"');
    const { server, html, token } = await serve(f);
    try {
      expect(html).toContain('id="serve-data"');
      expect(token).toHaveLength(64);
      const again = await (await fetch(server.url)).text();
      expect(again).toContain(token);
    } finally {
      await server.close();
    }
    // Each server run has its own token.
    const other = await serve(f);
    try {
      expect(other.token).not.toBe(token);
    } finally {
      await other.server.close();
    }
  });
});
