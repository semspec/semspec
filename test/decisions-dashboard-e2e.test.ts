// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// 1 test across the whole feature of the dashboard (req-decision-dashboard): an agent asks through the MCP tool decide,
// the page of serve lists the decision, a person answers through the endpoint, the agent reads the answer through the
// tool decisions, and the graph has the decision node. It runs on the 2 invented profiles.
import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import type { DecisionsPayload } from '@semspec/core';
import { callTool } from '@semspec/mcp';
import { checkInputs } from '../packages/cli/src/check';
import { decisionStore } from '../packages/cli/src/decisions';
import { startServer } from '../packages/cli/src/index';
import { loadInputs } from '../packages/cli/src/inputs';
import { mcpLoader } from '../packages/cli/src/mcp';
import { T1, T2, VARIANTS, request, writeVariant } from './helpers/decisions';

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe.each(VARIANTS.map((v) => [v.label, v] as const))('a decision from the agent to the graph through the dashboard with the %s profile', (_label, v) => {
  it('lets an agent ask, the page of serve list it, a person answer through the endpoint, the agent read the answer and the graph have the node', async () => {
    const { dir, graphPath, profilePath } = writeVariant(v);
    made.push(dir);
    const flags = { graph: graphPath, profile: profilePath };
    const tool = (name: string, args: Record<string, unknown>) => callTool(mcpLoader(flags), name, args, decisionStore(() => T1)) as Record<string, any>;
    const server = await startServer(graphPath, profilePath, 0, '127.0.0.1', [], undefined, { person: 'Eve', now: () => T2 });
    try {
      // The agent asks, and does not wait.
      const asked = tool('decide', request({ question: 'Which colour do the badges have?', concerns: ['low1', 'low3'], blocking: true, meanwhile: 'Build the table.' }));
      expect(asked).toMatchObject({ status: 'open', route: { to: 'person', name: v.people.person } });
      expect(tool('decisions', { id: asked.id })).toMatchObject({ status: 'open' });

      // The page of serve holds the token and the nodes of the graph. The list holds the open decision.
      const html = await (await fetch(server.url)).text();
      const token = /id="serve-data">\{"token":"([0-9a-f]+)"\}/.exec(html)![1];
      const data = JSON.parse(/id="graph-data">([\s\S]*?)<\/script>/.exec(html)![1]);
      expect(data.nodes.map((n: { id: string }) => n.id)).toEqual(expect.arrayContaining(['low1', 'low3']));
      const listed = (await (await fetch(new URL('/api/decisions', server.url))).json()) as DecisionsPayload;
      expect(listed.graphs).toHaveLength(1);
      expect(listed.graphs[0].decisions!.map((d) => [d.id, d.status, d.blocking, d.concerns])).toEqual([[asked.id, 'open', true, ['low1', 'low3']]]);

      // A person answers through the endpoint.
      const res = await fetch(new URL('/api/decisions/answer', server.url), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-semspec-token': token },
        body: JSON.stringify({ graph: listed.graphs[0].id, id: asked.id, choice: 'long', reason: 'The badges need words.' }),
      });
      expect(res.status).toBe(200);

      // The agent reads the answer through the tool.
      expect(tool('decisions', { id: asked.id })).toMatchObject({ status: 'answered', answer: { by: { type: 'person', name: 'Eve' }, choice: 'long', reason: 'The badges need words.', time: T2 } });
      expect(tool('decisions', { agent: 'agent-1', status: 'open' }).total).toBe(0);

      // The graph has the decision node with its links, and the check passes.
      const { graph } = loadInputs(graphPath, profilePath);
      const node = (graph[v.names.nodes] as Record<string, unknown>[]).find((n) => n[v.names.id] === asked.id)!;
      expect(node).toMatchObject({ [v.names.kind]: v.names.decisionKind, [v.names.links]: ['low1', 'low3'], [v.names.takenBy]: 'person', [v.names.by]: 'Eve', [v.names.choice]: 'long' });
      expect(checkInputs({ graph: graphPath, profile: profilePath, exclude: [], json: false, strict: false })).toEqual([]);
    } finally {
      await server.close();
    }
  });
});
