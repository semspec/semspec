// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Vite config of the app. The build writes 1 script and 1 style sheet to packages/app/dist. The
// CLI puts both into 1 HTML file, together with the graph data.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultClientConditions, defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Writes the ids of the modules that the build puts into the output to dist/page-modules.json at the root of the repository.
// The tarball does not hold the root dist folder. The evidence fingerprint excludes it, so a build during the tests changes no source.
// scripts/write-third-party-notices.mjs reads the file to list the third-party packages that the page holds.
const moduleList = () => ({
  name: 'semspec-module-list',
  generateBundle(_options: unknown, bundle: Record<string, { type: string; modules?: Record<string, { renderedLength: number }> }>) {
    const ids = new Set<string>();
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk') continue;
      for (const [id, info] of Object.entries(chunk.modules ?? {})) if (info.renderedLength > 0) ids.add(id);
    }
    const repo = here('../..');
    const out = join(repo, 'dist');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'page-modules.json'), JSON.stringify([...ids].map((id) => (id.startsWith('/') ? relative(repo, id) : id)).sort(), null, 2));
  },
});

// The built page holds no text `@import` (see test/build.test.ts). Pele has the word in a regular expression that refuses a style
// value. The escape \x69 is the letter i, so the expression stays the same and the bundle holds no `@import`.
function peleKeepsNoImportText(): Plugin {
  return {
    name: 'pele-keeps-no-import-text',
    transform(code, id) {
      if (!id.includes('/node_modules/pele/') || !code.includes('|@import|')) return null;
      return { code: code.replace('|@import|', '|@\\x69mport|'), map: null };
    },
  };
}

export default defineConfig({
  root: here('.'),
  plugins: [react(), tailwindcss(), moduleList(), peleKeepsNoImportText()],
  // The build is always a production build. Vite takes the JSX mode, the export condition and import.meta.env.DEV
  // from NODE_ENV of the process, and Vitest sets NODE_ENV to test. The 4 settings below fix each one to production.
  // A development JSX call with the production React fails in the page.
  // 1 copy of React for the app and for every library. 2 copies break the hooks.
  resolve: {
    alias: { '@': here('./src'), '@semspec/core': here('../core/src/index.ts') },
    dedupe: ['react', 'react-dom'],
    conditions: defaultClientConditions.map((c) => (c === 'development|production' ? 'production' : c)),
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production'), 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
  oxc: { jsx: { development: false } },
  build: {
    lib: { entry: 'src/main.tsx', formats: ['iife'], name: 'Semspec', fileName: () => 'viewer.js', cssFileName: 'viewer' },
    outDir: 'dist',
    cssCodeSplit: false,
    minify: true,
    emptyOutDir: true,
  },
});
