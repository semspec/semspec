// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// End to end: serve starts on a temporary git repository, the page data and the endpoints give a decision, the commit endpoint
// makes a signed commit, the next page holds the sign-off, and `semspec check` verifies it. The git setup is isolated.
import { describe, expect, it, vi } from 'vitest';
import { signoffFingerprint, type Model, type SignoffPayload } from '@semspec/core';
import { TOKEN_HEADER } from '../packages/cli/src/api-guard';
import { run, startServer } from '../packages/cli/src/index';
import { useSigningSetup, writeProject } from './helpers/signoff-git';
import { ownerNode, signoffVariants } from './helpers/signoff';

const setup = useSigningSetup();

describe('req-signoff-review: the review end to end', () => {
  it('e2e: serve gives the page data and the token, takes a sign-off and a return, makes 1 signed commit, shows the sign-off on the next page, and the check verifies it', async () => {
    for (const v of signoffVariants()) {
      const repo = setup.repo();
      const p = writeProject(v, repo, [ownerNode(v), ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' })]);
      repo.commit('Add the project', false);
      const server = await startServer(p.graph, p.profile, 0, '127.0.0.1');
      try {
        const page = async () => {
          const html = await (await fetch(server.url)).text();
          const data = JSON.parse(/<script type="application\/json" id="graph-data">(.*?)<\/script>/s.exec(html)![1]) as Model;
          return { data, token: /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1] };
        };
        const first = await page();
        const state = (m: Model, id: string) => m.nodes.find((n) => n.id === id)!.signoff;
        // The page data holds the state of each sign-off kind, and no node is signed.
        expect(state(first.data, 'node-1')).toMatchObject({ signed: false, entries: [], returns: [] });
        const json = { 'content-type': 'application/json', [TOKEN_HEADER]: first.token };
        const post = (path: string, body: unknown) => fetch(new URL(path, server.url), { method: 'POST', headers: json, body: JSON.stringify(body) });
        expect((await post('/api/signoff/decide', { graph: 'main', node: 'node-1', action: 'signoff', fingerprint: signoffFingerprint(v.profile, ownerNode(v)) })).status).toBe(200);
        expect((await post('/api/signoff/decide', { graph: 'main', node: 'node-2', action: 'return', comment: 'The second node is too vague.', fingerprint: signoffFingerprint(v.profile, ownerNode(v, 'node-2', { [v.names.statement]: 'The second node states another record.' })) })).status).toBe(200);
        const listed = (await (await fetch(new URL('/api/signoff', server.url))).json()) as SignoffPayload;
        expect(listed.person).toEqual({ name: 'Alice Example', email: 'alice@example.org' });
        expect(listed.graphs[0].pending.map((d) => `${d.node}:${d.action}`)).toEqual(['node-1:signoff', 'node-2:return']);
        // The decisions change no file before the commit.
        expect(repo.status()).toBe('');
        const before = repo.head();
        const done = await post('/api/signoff/commit', {});
        expect(done.status).toBe(200);
        expect((await done.json()) as unknown).toEqual({ commits: [{ commit: repo.head(), signedOff: ['node-1'], returned: ['node-2'], warnings: [] }] });
        expect(repo.git('rev-parse', 'HEAD~1')).toBe(before);
        expect(repo.tryGit('verify-commit', 'HEAD').status).toBe(0);
        // The next page shows the sign-off and the open return.
        const next = await page();
        expect(state(next.data, 'node-1')).toMatchObject({ signed: true, entries: [{ email: 'alice@example.org', state: 'current' }] });
        expect(state(next.data, 'node-2')).toMatchObject({ signed: false, returns: [{ email: 'alice@example.org', state: 'open', comment: 'The second node is too vague.' }] });
        expect(((await (await fetch(new URL('/api/signoff', server.url))).json()) as SignoffPayload).graphs[0].pending).toEqual([]);
        // The check verifies the entry that the commit added.
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
          const code = await run(['check', '--graph', p.graph, '--profile', p.profile, '--json']);
          expect(code).toBe(0);
          expect(JSON.parse(log.mock.calls.map((c) => c.join(' ')).join('\n'))).toMatchObject({ errors: 0, warnings: 0, findings: [] });
        } finally {
          log.mockRestore();
        }
      } finally {
        await server.close();
      }
    }
  }, 120_000);
});
