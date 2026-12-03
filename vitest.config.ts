// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Vitest config. The tests import the packages from their sources, so no build is needed first.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@semspec\/plugin-api$/, replacement: here('./packages/plugin-api/src/index.ts') },
      { find: /^@semspec\/plugin-api\/kit$/, replacement: here('./packages/plugin-api/src/kit.ts') },
      { find: /^@semspec\/plugin-api\/xml$/, replacement: here('./packages/plugin-api/src/xml.ts') },
      { find: /^@semspec\/adapter-junit$/, replacement: here('./packages/adapters/junit/src/index.ts') },
      { find: /^@semspec\/adapter-vitest-json$/, replacement: here('./packages/adapters/vitest-json/src/index.ts') },
      { find: /^@semspec\/adapter-jest-json$/, replacement: here('./packages/adapters/jest-json/src/index.ts') },
      { find: /^@semspec\/adapter-playwright-json$/, replacement: here('./packages/adapters/playwright-json/src/index.ts') },
      { find: /^@semspec\/adapter-node-test$/, replacement: here('./packages/adapters/node-test/src/index.ts') },
      { find: /^@semspec\/adapter-go-test-json$/, replacement: here('./packages/adapters/go-test-json/src/index.ts') },
      { find: /^@semspec\/adapter-trx$/, replacement: here('./packages/adapters/trx/src/index.ts') },
      { find: /^@semspec\/core$/, replacement: here('./packages/core/src/index.ts') },
      { find: /^@semspec\/mcp$/, replacement: here('./packages/mcp/src/index.ts') },
      { find: /^@semspec\/app\//, replacement: here('./packages/app/src/') },
      { find: /^@\//, replacement: here('./packages/app/src/') },
    ],
  },
  test: {
    // A test is quick alone. The limit is wide so that a busy machine does not fail a test by chance.
    testTimeout: 20000,
    hookTimeout: 60000,
    // The Node tests stay in one project. The app tests render components, so they run in jsdom.
    projects: [
      { extends: true, test: { name: 'node', include: ['test/**/*.test.ts', 'packages/plugin-api/test/**/*.test.ts', 'packages/adapters/*/test/**/*.test.ts'], environment: 'node' } },
      { extends: true, test: { name: 'dom', include: ['test/app/**/*.test.tsx'], environment: 'jsdom', setupFiles: ['test/app/setup.ts'] } },
    ],
  },
});
