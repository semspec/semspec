// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the endpoint GET /api/signoff/since of serve: the changes of a node since the commit that added each out-of-date
// sign-off. The repository is real git in a temporary folder. The git setup is isolated, see test/helpers/signoff-git.ts.
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { buildSignoffEntry, signoffFingerprint, type SignoffSincePayload } from '@semspec/core';
import { TOKEN_HEADER } from '../packages/cli/src/api-guard';
import { startServer } from '../packages/cli/src/index';
import { Repo, useSigningSetup, writeProject } from './helpers/signoff-git';
import { ALICE, ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const setup = useSigningSetup();
const GIT = 120_000;
const NOW = '2026-03-01T10:00:00Z';
const variants = signoffVariants();

interface Fixture {
  v: SignoffVariant;
  repo: Repo;
  graph: string;
  profile: string;
  file: (id: string) => string;
}

function fixture(v: SignoffVariant): Fixture {
  const repo = setup.repo();
  const plain = { [v.names.id]: 'plain-1', [v.names.kind]: v.label === 'alpha' ? 'note' : 'epic', [v.label === 'alpha' ? 'title' : 'label']: 'A plain node' };
  const p = writeProject(v, repo, [ownerNode(v), ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' }), plain]);
  repo.commit('Add the project', false);
  return { v, repo, ...p };
}

async function serve(f: Fixture, host = '127.0.0.1') {
  const server = await startServer(f.graph, f.profile, 0, host, [], undefined, { now: () => NOW });
  const url = server.url.replace('0.0.0.0', '127.0.0.1');
  const html = await (await fetch(url)).text();
  const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1];
  return { server, url, token };
}

function raw(url: string, method: string, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, unknown>; json: any }> {
  const u = new URL(url);
  return new Promise((ok, fail) => {
    const req = httpRequest({ host: u.hostname, port: u.port, method, path, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, json: text.startsWith('{') ? JSON.parse(text) : undefined }));
    });
    req.on('error', fail);
    req.end();
  });
}

const since = (url: string, query: string) => raw(url, 'GET', `/api/signoff/since?${query}`);
const OLD = 'keeps a record of each change.';
const NEW = 'keeps a record of each change and each read.';
const OLD_PART = 'A change adds a line to the record.';
const NEW_PART = 'A change adds 2 lines to the record.';

// Signs off node-1 through the endpoints, so a signed commit holds the entry. It returns the commit.
async function signOff(f: Fixture, url: string, token: string): Promise<string> {
  const headers = { 'content-type': 'application/json', [TOKEN_HEADER]: token };
  const u = new URL(url);
  const post = (path: string, body: unknown) =>
    fetch(new URL(path, u), { method: 'POST', headers, body: JSON.stringify(body) });
  expect((await post('/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'signoff', fingerprint: signoffFingerprint(f.v.profile, ownerNode(f.v)) })).status).toBe(200);
  expect((await post('/api/signoff/commit', {})).status).toBe(200);
  return f.repo.head();
}

describe('the changes since a sign-off', () => {
  it('diff: gives the changed fields and conditions since the commit that added the out-of-date sign-off, also after later commits, and not the sign-off lists', async () => {
    for (const v of variants) {
      const f = fixture(v);
      const { server, url, token } = await serve(f);
      try {
        const commit = await signOff(f, url, token);
        // A current sign-off has no change since.
        expect((await since(url, 'graph=main&node=node-1')).json).toEqual({ graph: 'main', node: 'node-1', entries: [] });
        const file = f.file('node-1');
        f.repo.write(file, f.repo.read(file).replace(OLD, NEW).replace(OLD_PART, NEW_PART));
        const first = (await since(url, 'graph=main&node=node-1')).json as SignoffSincePayload;
        expect(first.entries).toHaveLength(1);
        expect(first.entries[0]).toMatchObject({ name: ALICE.name, email: ALICE.email, commit });
        expect(first.entries[0].fields).toEqual([{ field: v.names.statement, base: `The system ${OLD}`, value: `The system ${NEW}` }]);
        expect(first.entries[0].conditions).toMatchObject([{ id: 'node-1#first', name: 'first', change: 'changed', text: NEW_PART, baseText: OLD_PART }]);
        expect(first.entries[0].problem).toBeUndefined();
        // A later commit does not move the sign-off commit, so the changes stay the same.
        f.repo.commit('Change the node', false);
        expect((await since(url, 'graph=main&node=node-1')).json).toEqual(first);
        // A node with no entry has no change since.
        expect((await since(url, 'graph=main&node=node-2')).json.entries).toEqual([]);
      } finally {
        await server.close();
      }
    }
  }, GIT);

  it('diff: an entry that no commit holds gives a problem and no change', async () => {
    for (const v of variants) {
      const f = fixture(v);
      const { server, url } = await serve(f);
      try {
        const file = f.file('node-2');
        const node = ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' });
        // An entry in the working tree only, with the fingerprint of an older text.
        const entry = buildSignoffEntry(v.profile, { ...node, [v.names.statement]: 'An older text.' }, ALICE, '2026-02-01T10:00:00Z');
        f.repo.write(file, f.repo.read(file) + stringify({ [v.names.sign]: [entry] }));
        const r = (await since(url, 'graph=main&node=node-2')).json as SignoffSincePayload;
        expect(r.entries).toHaveLength(1);
        expect(r.entries[0].commit).toBeUndefined();
        expect(r.entries[0].fields).toEqual([]);
        expect(r.entries[0].problem).toBe('No commit holds this sign-off yet, so the changes since it are not known.');
      } finally {
        await server.close();
      }
    }
  }, GIT);

  it('diff: refuses a wrong query, a wrong Host or Origin, a wrong method, an unknown graph or node and a kind with no sign-off, and writes nothing', async () => {
    const [v] = variants;
    const f = fixture(v);
    const { server, url, token } = await serve(f);
    try {
      const before = JSON.stringify([f.repo.head(), f.repo.status(), f.repo.pendingText()]);
      const cases: [string, number, string][] = [
        ['', 400, 'The query "graph" is required once'],
        ['graph=main', 400, 'The query "node" is required once'],
        ['graph=main&node=', 400, 'The query "node" is required once'],
        ['graph=main&node=node-1&node=node-2', 400, 'The query "node" is required once'],
        ['graph=main&node=node-1&extra=1', 400, 'unknown field "extra"'],
        ['graph=other&node=node-1', 404, 'Unknown graph "other"'],
        ['graph=main&node=none', 404, 'Unknown node "none"'],
        ['graph=main&node=plain-1', 400, 'takes no sign-off'],
      ];
      for (const [query, status, text] of cases) {
        const r = await since(url, query);
        expect([query, r.status]).toEqual([query, status]);
        expect(r.json.error).toContain(text);
      }
      const port = new URL(url).port;
      expect((await raw(url, 'GET', '/api/signoff/since?graph=main&node=node-1', { host: `evil.example:${port}` })).status).toBe(403);
      expect((await raw(url, 'GET', '/api/signoff/since?graph=main&node=node-1', { origin: 'http://evil.example' })).status).toBe(403);
      const wrong = await raw(url, 'POST', '/api/signoff/since?graph=main&node=node-1', { 'content-type': 'application/json', [TOKEN_HEADER]: token });
      expect(wrong.status).toBe(405);
      expect(wrong.headers.allow).toBe('GET');
      expect(JSON.stringify([f.repo.head(), f.repo.status(), f.repo.pendingText()])).toBe(before);
    } finally {
      await server.close();
    }
  }, GIT);

  it('diff: the endpoint does not exist for a graph with no key signoff, a graph in no repository or a server on a wildcard address', async () => {
    const [v] = variants;
    const missing = async (f: { graph: string; profile: string }, host?: string) => {
      const { server, url } = await serve(f as Fixture, host);
      try {
        expect((await since(url, 'graph=main&node=node-1')).status).toBe(404);
      } finally {
        await server.close();
      }
    };
    const { signoff: _drop, ...plain } = v.input;
    const noKey = fixture(v);
    writeFileSync(noKey.profile, JSON.stringify(plain));
    await missing(noKey);
    const loose = setup.tmp();
    mkdirSync(join(loose, 'graph'));
    writeFileSync(join(loose, 'graph', 'node-1.yaml'), stringify(ownerNode(v)));
    writeFileSync(join(loose, 'profile.json'), JSON.stringify(v.input));
    await missing({ graph: join(loose, 'graph'), profile: join(loose, 'profile.json') });
    await missing(fixture(v), '0.0.0.0');
  }, GIT);
});
