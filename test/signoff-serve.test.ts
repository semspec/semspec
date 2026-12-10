// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the sign-off endpoints of serve: the list, the decision, the withdraw, the commit and the patch, the refusals of the
// shared checks of a write endpoint (each refusal test checks that nothing was written), and the cases where the endpoints do not exist.
// The person is the git identity of a temporary repository. The git setup is isolated, see test/helpers/signoff-git.ts.
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { TOOLS } from '@semspec/mcp';
import { signoffFingerprint, type SignoffPayload } from '@semspec/core';
import { MAX_BODY, TOKEN_HEADER } from '../packages/cli/src/api-guard';
import { pageFor, startServer, startWorkspaceServer } from '../packages/cli/src/index';
import { Repo, useSigningSetup, writeProject } from './helpers/signoff-git';
import { ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const setup = useSigningSetup();
const GIT = 120_000;
const NOW = '2026-03-01T10:00:00Z';
const variants = signoffVariants();
// The fingerprint of node-1 or node-2 of the fixture, as the page shows it. A decision carries it.
const fp = (v: SignoffVariant, id: string): string => signoffFingerprint(v.profile, id === 'node-1' ? ownerNode(v) : ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' }));

interface Fixture {
  v: SignoffVariant;
  repo: Repo;
  graph: string;
  profile: string;
  file: (id: string) => string;
}

function fixture(v: SignoffVariant, extra: Record<string, unknown> = {}): Fixture {
  const repo = setup.repo();
  const p = writeProject(v, repo, [ownerNode(v), ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' })], extra);
  repo.commit('Add the project', false);
  return { v, repo, ...p };
}

async function serve(f: { graph: string; profile: string }, host = '127.0.0.1') {
  const server = await startServer(f.graph, f.profile, 0, host, [], undefined, { now: () => NOW });
  const url = server.url.replace('0.0.0.0', '127.0.0.1');
  const html = await (await fetch(url)).text();
  const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1];
  return { server, url, token };
}

interface Raw {
  status: number;
  headers: IncomingMessage['headers'];
  text: string;
  json: any;
}

// A request with full control of the method, the headers and the body.
function raw(url: string, method: string, path: string, options: { headers?: Record<string, string>; body?: string } = {}): Promise<Raw> {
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
    req.on('error', (e) => !done && fail(e));
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const headers = (token?: string, extra: Record<string, string> = {}): Record<string, string> => ({ 'content-type': 'application/json', ...(token ? { [TOKEN_HEADER]: token } : {}), ...extra });
const post = (url: string, token: string | undefined, path: string, body: unknown, extra: Record<string, string> = {}) => raw(url, 'POST', path, { headers: headers(token, extra), body: JSON.stringify(body) });
const list = async (url: string): Promise<SignoffPayload> => (await fetch(new URL('/api/signoff', url))).json() as Promise<SignoffPayload>;

// What the repository holds: HEAD, the status, the pending file and the node files.
const snapshot = (f: Fixture) => JSON.stringify([f.repo.head(), f.repo.status(), f.repo.pendingText(), f.repo.read(f.file('node-1')), f.repo.read(f.file('node-2'))]);

describe('the sign-off endpoints of serve', () => {
  it('decide: lists the person and the pending decisions, takes a sign-off and a return, withdraws one, gives the patch and commits the rest', async () => {
    for (const v of variants) {
      const f = fixture(v);
      const { server, url, token } = await serve(f);
      try {
        const empty = await list(url);
        expect(empty).toEqual({ person: { name: 'Alice Example', email: 'alice@example.org' }, graphs: [{ id: 'main', label: v.input.project, pending: [], changed: [] }] });
        const signed = await post(url, token, '/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'signoff', fingerprint: fp(v, 'node-1') });
        expect(signed.status).toBe(200);
        expect(signed.json).toEqual({ graph: 'main', decision: { node: 'node-1', action: 'signoff', name: 'Alice Example', email: 'alice@example.org', time: NOW, fingerprint: expect.any(String), file: f.file('node-1'), clean: true } });
        const returned = await post(url, token, '/api/signoff/decide', { graph: 'main', node: 'node-2', action: 'return', comment: 'The second node is vague.', fingerprint: fp(v, 'node-2') });
        expect(returned.status).toBe(200);
        expect(returned.json.decision).toMatchObject({ node: 'node-2', action: 'return', comment: 'The second node is vague.', clean: true });
        // The page reads the list again after its own POST request.
        expect((await list(url)).graphs[0].pending.map((p) => `${p.node}:${p.action}`)).toEqual(['node-1:signoff', 'node-2:return']);
        expect(f.repo.status()).toBe('');
        // A withdraw takes a decision away.
        const gone = await post(url, token, '/api/signoff/withdraw', { graph: 'main', node: 'node-2' });
        expect(gone).toMatchObject({ status: 200, json: { graph: 'main', node: 'node-2', withdrawn: 1 } });
        expect((await list(url)).graphs[0].pending.map((p) => p.node)).toEqual(['node-1']);
        await post(url, token, '/api/signoff/decide', { graph: 'main', node: 'node-2', action: 'return', comment: 'Again, vague.', fingerprint: fp(v, 'node-2') });
        // A node with a changed file takes no decision. The list names the node as changed.
        f.repo.write(f.file('node-2'), `${f.repo.read(f.file('node-2'))}# a change\n`);
        const refused = await post(url, token, '/api/signoff/decide', { graph: 'main', node: 'node-2', action: 'signoff', fingerprint: fp(v, 'node-2') });
        expect(refused.status).toBe(409);
        expect(refused.json.error).toContain(`The file "${f.file('node-2')}" of the node "node-2" has changes that are not committed`);
        const state = (await list(url)).graphs[0];
        expect(state.changed).toEqual(['node-2']);
        expect(state.pending.find((p) => p.node === 'node-2')).toMatchObject({ clean: false, problem: expect.stringContaining('not committed') });
        const blocked = await post(url, token, '/api/signoff/commit', {});
        expect(blocked.status).toBe(409);
        f.repo.git('checkout', '--', f.file('node-2'));
        // The patch holds the 2 entries and applies with git.
        const patch = await fetch(new URL('/api/signoff/patch', url));
        expect(patch.status).toBe(200);
        expect(patch.headers.get('content-type')).toBe('text/plain; charset=utf-8');
        const patchText = await patch.text();
        expect(patchText).toContain(`diff --git a/${f.file('node-1')} b/${f.file('node-1')}`);
        expect(patchText).toContain('Again, vague.');
        const head = f.repo.head();
        const done = await post(url, token, '/api/signoff/commit', {});
        expect(done.status).toBe(200);
        expect(done.json).toEqual({ commits: [{ commit: f.repo.head(), signedOff: ['node-1'], returned: ['node-2'], warnings: [] }] });
        expect(f.repo.git('rev-parse', 'HEAD~1')).toBe(head);
        expect(f.repo.tryGit('verify-commit', 'HEAD').status).toBe(0);
        expect(f.repo.status()).toBe('');
        expect((await list(url)).graphs[0].pending).toEqual([]);
        expect((await fetch(new URL('/api/signoff/patch', url))).status).toBe(404);
        expect((await post(url, token, '/api/signoff/commit', {})).status).toBe(404);
      } finally {
        await server.close();
      }
    }
  }, GIT);

  it('decide: unknown graph and node, a wrong action, a return with no comment, a withdraw with no decision and a repository with no identity are refused with nothing written', async () => {
    const [v] = variants;
    const f = fixture(v);
    const { server, url, token } = await serve(f);
    try {
      const before = snapshot(f);
      const cases: [string, unknown, number, string][] = [
        ['/api/signoff/decide', { graph: 'other', node: 'node-1', action: 'signoff', fingerprint: 'x' }, 404, 'Unknown graph "other"'],
        ['/api/signoff/decide', { graph: 'main', node: 'none', action: 'signoff', fingerprint: 'x' }, 404, 'Unknown node "none"'],
        ['/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'approve', fingerprint: 'x' }, 400, '"signoff" or "return"'],
        ['/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'return', fingerprint: 'x' }, 400, 'needs a comment'],
        ['/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'return', comment: '   ', fingerprint: 'x' }, 400, 'needs a comment'],
        ['/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'signoff', comment: 5, fingerprint: 'x' }, 400, 'The field "comment" must be a text'],
        ['/api/signoff/withdraw', { graph: 'main', node: 'node-1' }, 404, 'has no pending decision'],
        ['/api/signoff/withdraw', { graph: 'other', node: 'node-1' }, 404, 'Unknown graph'],
        ['/api/signoff/commit', {}, 404, 'There is no pending decision.'],
      ];
      for (const [path, body, status, text] of cases) {
        const r = await post(url, token, path, body);
        expect([path, r.status]).toEqual([path, status]);
        expect(r.json.error).toContain(text);
      }
      expect(snapshot(f)).toBe(before);
      // A repository with no identity: the list says what to set, and a decision is refused.
      f.repo.git('config', '--unset', 'user.email');
      const state = await list(url);
      expect(state.person).toBeUndefined();
      expect(state.personError).toContain('user.email is not set. Run "git config user.name <your name>" and "git config user.email <your email>"');
      const r = await post(url, token, '/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'signoff', fingerprint: fp(v, 'node-1') });
      expect(r.status).toBe(409);
      expect(r.json.error).toContain('user.email is not set');
      expect(snapshot(f)).toBe(before);
    } finally {
      await server.close();
    }
  }, GIT);

  it('local-only: each write endpoint refuses a wrong Host, a wrong Origin, a missing or wrong token, a wrong method, a wrong content type, a large body and a wrong body, and nothing is written', async () => {
    for (const v of variants) {
      const f = fixture(v);
      const { server, url, token } = await serve(f);
      try {
        const good = { graph: 'main', node: 'node-1', action: 'signoff', fingerprint: fp(v, 'node-1') };
        // 1 decision is pending, so a refused withdraw and a refused commit would show as a change.
        await post(url, token, '/api/signoff/decide', { graph: 'main', node: 'node-2', action: 'return', comment: 'Unclear.', fingerprint: fp(v, 'node-2') });
        const before = snapshot(f);
        const bodies: Record<string, unknown> = { '/api/signoff/decide': good, '/api/signoff/withdraw': { graph: 'main', node: 'node-2' }, '/api/signoff/commit': {} };
        const port = new URL(url).port;
        for (const [path, body] of Object.entries(bodies)) {
          const refusals: [string, Promise<Raw>, number][] = [
            ['wrong Host', post(url, token, path, body, { host: `evil.example:${port}` }), 403],
            ['wrong port in Host', post(url, token, path, body, { host: '127.0.0.1:1' }), 403],
            ['wrong Origin', post(url, token, path, body, { origin: 'http://evil.example' }), 403],
            ['missing token', post(url, undefined, path, body), 403],
            ['wrong token', post(url, 'f'.repeat(64), path, body), 403],
            ['GET', raw(url, 'GET', path, { headers: headers(token) }), 405],
            ['PUT', raw(url, 'PUT', path, { headers: headers(token), body: JSON.stringify(body) }), 405],
            ['wrong content type', raw(url, 'POST', path, { headers: headers(token, { 'content-type': 'text/plain' }), body: JSON.stringify(body) }), 415],
            ['large body', raw(url, 'POST', path, { headers: headers(token), body: JSON.stringify({ ...(body as object), comment: 'x'.repeat(MAX_BODY + 1) }) }), 413],
            ['body not JSON', raw(url, 'POST', path, { headers: headers(token), body: '{"graph":' }), 400],
            ['body is a list', raw(url, 'POST', path, { headers: headers(token), body: '[]' }), 400],
            ['unknown key', post(url, token, path, { ...(body as object), person: 'Mallory' }), 400],
          ];
          for (const [name, pending, status] of refusals) {
            const r = await pending;
            expect([path, name, r.status]).toEqual([path, name, status]);
            expect(typeof r.json?.error).toBe('string');
          }
          expect(snapshot(f)).toBe(before);
        }
        // The read endpoints check the Host, the Origin and the method.
        for (const path of ['/api/signoff', '/api/signoff/patch']) {
          expect((await raw(url, 'GET', path, { headers: { host: `evil.example:${port}` } })).status).toBe(403);
          expect((await raw(url, 'GET', path, { headers: { origin: 'http://evil.example' } })).status).toBe(403);
          const wrong = await raw(url, 'POST', path, { headers: headers(token), body: '{}' });
          expect(wrong.status).toBe(405);
          expect(wrong.headers.allow).toBe('GET');
        }
        expect(snapshot(f)).toBe(before);
      } finally {
        await server.close();
      }
    }
  }, GIT);

  it('local-only: the endpoints do not exist for a graph with no key signoff, a graph in no repository or a server on a wildcard address, and a built page holds no token', async () => {
    const [v] = variants;
    const paths = ['/api/signoff', '/api/signoff/patch', '/api/signoff/decide', '/api/signoff/withdraw', '/api/signoff/commit'];
    const absent = async (f: { graph: string; profile: string }, host?: string) => {
      const { server, url, token } = await serve(f, host);
      try {
        for (const path of paths) {
          const read = path.endsWith('patch') || path === '/api/signoff';
          const r = await raw(url, read ? 'GET' : 'POST', path, read ? {} : { headers: headers(token), body: '{}' });
          expect([path, r.status]).toEqual([path, 404]);
        }
      } finally {
        await server.close();
      }
    };
    const { signoff: _drop, ...plain } = v.input;
    const noKey = fixture(v);
    writeFileSync(noKey.profile, JSON.stringify(plain));
    await absent(noKey);
    // A graph outside a repository.
    const loose = setup.tmp();
    mkdirSync(join(loose, 'graph'));
    writeFileSync(join(loose, 'graph', 'node-1.yaml'), stringify(ownerNode(v)));
    writeFileSync(join(loose, 'profile.json'), JSON.stringify(v.input));
    await absent({ graph: join(loose, 'graph'), profile: join(loose, 'profile.json') });
    // A server on the wildcard address reaches other machines, so it takes no sign-off.
    const open = fixture(v);
    await absent(open, '0.0.0.0');
    // A built page has no token, so it cannot write.
    expect((await pageFor(open.graph, open.profile, [], {})).html).not.toContain('id="serve-data"');
    // The MCP server has no tool that takes a sign-off.
    expect(TOOLS.map((t) => t.name).filter((name) => /sign/i.test(name))).toEqual([]);
  }, GIT);

  it('commit: a workspace of 2 graphs in 2 repositories makes 1 signed commit in each repository', async () => {
    const [alpha, beta] = variants.map((v) => fixture(v));
    const workspace = join(setup.tmp(), 'workspace.json');
    writeFileSync(workspace, JSON.stringify({ title: 'Invented', graphs: [alpha, beta].map((f, i) => ({ id: `g${i}`, label: `Graph ${i}`, graph: f.graph, profile: f.profile })) }));
    const server = await startWorkspaceServer(workspace, 0, '127.0.0.1', undefined, { now: () => NOW });
    try {
      const html = await (await fetch(server.url)).text();
      const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1];
      await post(server.url, token, '/api/signoff/decide', { graph: 'g0', node: 'node-1', action: 'signoff', fingerprint: fp(alpha.v, 'node-1') });
      await post(server.url, token, '/api/signoff/decide', { graph: 'g1', node: 'node-2', action: 'return', comment: 'Unclear.', fingerprint: fp(beta.v, 'node-2') });
      expect((await list(server.url)).graphs.map((g) => [g.id, g.pending.map((p) => p.node)])).toEqual([['g0', ['node-1']], ['g1', ['node-2']]]);
      const done = await post(server.url, token, '/api/signoff/commit', {});
      expect(done.status).toBe(200);
      expect(done.json.commits).toHaveLength(2);
      expect(alpha.repo.head()).toBe(done.json.commits[0].commit);
      expect(beta.repo.head()).toBe(done.json.commits[1].commit);
      expect(alpha.repo.tryGit('verify-commit', 'HEAD').status).toBe(0);
      expect(beta.repo.tryGit('verify-commit', 'HEAD').status).toBe(0);
    } finally {
      await server.close();
    }
  }, GIT);
});
