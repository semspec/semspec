// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Vite config of the app. The build writes 1 script and 1 style sheet to packages/app/dist. The
// CLI puts both into 1 HTML file, together with the graph data.
import { mkdirSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Writes the ids of the modules that the build puts into the output to build-info/modules.json, outside dist, so the tarball does not hold it.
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
    const out = here('./build-info');
    mkdirSync(out, { recursive: true });
    writeFileSync(`${out}/modules.json`, JSON.stringify([...ids].map((id) => (id.startsWith('/') ? relative(repo, id) : id)).sort(), null, 2));
  },
});

export default defineConfig({
  root: here('.'),
  plugins: [react(), tailwindcss(), moduleList()],
  // 1 copy of React for the app and for every library. 2 copies break the hooks.
  resolve: { alias: { '@': here('./src'), '@semspec/core': here('../core/src/index.ts') }, dedupe: ['react', 'react-dom'] },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    lib: { entry: 'src/main.tsx', formats: ['iife'], name: 'Semspec', fileName: () => 'viewer.js', cssFileName: 'viewer' },
    outDir: 'dist',
    cssCodeSplit: false,
    minify: true,
    emptyOutDir: true,
  },
});
