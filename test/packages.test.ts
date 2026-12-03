// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the package layout: the dependency direction, the framework-free core and the shape of the root package.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repo = fileURLToPath(new URL('..', import.meta.url));
const packagesDir = join(repo, 'packages');
const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
// The folder of each package, by the name without the scope. The packages are in packages/ and in packages/adapters/.
const packageDirs: Record<string, string> = {};
for (const base of [packagesDir, join(packagesDir, 'adapters')]) {
  for (const n of readdirSync(base)) {
    if (existsSync(join(base, n, 'package.json'))) packageDirs[readJson(join(base, n, 'package.json')).name.replace('@semspec/', '')] = join(base, n);
  }
}
const packageNames = Object.keys(packageDirs);
const manifest = (name: string) => readJson(join(packageDirs[name], 'package.json'));

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

// Every module specifier that a source file imports or re-exports.
function specifiersOf(source: string): string[] {
  const found: string[] = [];
  const patterns = [
    /^[ \t]*(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"\n]+)\1/gm,
    /^[ \t]*import\s*(['"])([^'"\n]+)\1/gm,
    /\bimport\s*\(\s*(['"])([^'"\n]+)\1/g,
  ];
  for (const re of patterns) for (let m = re.exec(source); m; m = re.exec(source)) found.push(m[2]);
  return found;
}

const sourcesOf = (name: string) => walk(join(packageDirs[name], 'src')).filter((f) => /\.tsx?$/.test(f));
const packageOf = (spec: string) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

// The packages that a package may import. The package plugin-api imports none. The core takes the port types from it.
// An adapter package imports only plugin-api, so a new adapter package is a copy of an existing one.
// The first-party adapter packages.
const ADAPTERS = ['adapter-junit', 'adapter-vitest-json', 'adapter-jest-json', 'adapter-playwright-json', 'adapter-node-test', 'adapter-go-test-json', 'adapter-trx'];

const allowed: Record<string, string[]> = {
  'plugin-api': [],
  core: ['plugin-api'],
  app: ['core'],
  mcp: ['core'],
  'adapter-junit': ['plugin-api'],
  'adapter-vitest-json': ['plugin-api'],
  'adapter-jest-json': ['plugin-api'],
  'adapter-playwright-json': ['plugin-api'],
  'adapter-node-test': ['plugin-api'],
  'adapter-go-test-json': ['plugin-api'],
  'adapter-trx': ['plugin-api'],
  cli: ['core', 'app', 'mcp', 'plugin-api', 'adapter-junit', 'adapter-vitest-json', 'adapter-jest-json', 'adapter-playwright-json', 'adapter-node-test', 'adapter-go-test-json', 'adapter-trx'],
};

// The packages that the sources of a package import, as folder names.
function importedPackages(name: string): string[] {
  const out = new Set<string>();
  for (const file of sourcesOf(name)) {
    for (const spec of specifiersOf(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('@semspec/')) out.add(packageOf(spec).slice('@semspec/'.length));
      if (spec.startsWith('.')) {
        const target = join(file, '..', spec);
        const rel = target.slice(packagesDir.length + 1).split('/')[0];
        if (rel && rel !== name && !target.startsWith(packageDirs[name])) out.add(rel);
      }
    }
  }
  return [...out].sort();
}

const temp: string[] = [];
afterAll(() => {
  for (const dir of temp) rmSync(dir, { recursive: true, force: true });
});

describe('the package layout', () => {
  it('has the packages plugin-api, core, app, mcp, cli and the 7 adapter packages, each with its own package.json', () => {
    expect([...packageNames].sort()).toEqual(['adapter-go-test-json', 'adapter-jest-json', 'adapter-junit', 'adapter-node-test', 'adapter-playwright-json', 'adapter-trx', 'adapter-vitest-json', 'app', 'cli', 'core', 'mcp', 'plugin-api']);
    for (const name of packageNames) expect(manifest(name).name).toBe(`@semspec/${name}`);
    for (const name of ADAPTERS) expect(packageDirs[name]).toBe(join(packagesDir, 'adapters', name.replace('adapter-', '')));
  });

  it('lets no package import from a package that it must not depend on', () => {
    for (const name of packageNames) {
      const imported = importedPackages(name);
      expect(imported.filter((p) => !allowed[name].includes(p)), `${name} imports ${imported.join(', ')}`).toEqual([]);
    }
  });

  it('lists the packages that a package imports in its package.json', () => {
    for (const name of packageNames) {
      const m = manifest(name);
      const declared = { ...m.dependencies, ...m.devDependencies };
      for (const p of importedPackages(name)) expect(declared[`@semspec/${p}`], `${name} declares ${p}`).toBeDefined();
    }
    const coreDeps = Object.keys({ ...manifest('core').dependencies, ...manifest('core').peerDependencies });
    expect(coreDeps).toEqual(['@semspec/plugin-api']);
  });

  it('detects an import of a package that is not allowed', () => {
    expect(specifiersOf(`import { a } from '@semspec/cli';\nconst b = await import("../x");\nexport * from './y';`)).toEqual(['@semspec/cli', './y', '../x']);
  });
});

describe('the package core', () => {
  it('imports only its own files', () => {
    for (const file of sourcesOf('core')) {
      for (const spec of specifiersOf(readFileSync(file, 'utf8'))) {
        expect(spec.startsWith('./') || spec === '@semspec/plugin-api', `${file} imports ${spec}`).toBe(true);
      }
    }
  });

  it('takes only types from @semspec/plugin-api, so the built core has no import of it', () => {
    for (const file of sourcesOf('core')) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (line.includes("'@semspec/plugin-api'")) expect(line, file).toMatch(/^(import|export) type /);
      }
    }
  });

  it('has no dependency on a framework, a browser API or a Node module', () => {
    const m = manifest('core');
    expect(m.dependencies ?? {}).toEqual({ '@semspec/plugin-api': manifest('plugin-api').version });
    const tsconfig = readJson(join(packageDirs.core, 'tsconfig.json'));
    expect(tsconfig.compilerOptions.types).toEqual([]);
    expect(tsconfig.compilerOptions.lib).toEqual(['ES2022']);
  });

  it('has the fields that a publish needs', () => {
    const m = manifest('core');
    expect(m.private).not.toBe(true);
    expect(m.name).toBe('@semspec/core');
    expect(m.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(m.license).toBe('Apache-2.0');
    expect(m.type).toBe('module');
    expect(m.exports['.']).toEqual({ types: './dist/index.d.ts', import: './dist/index.js' });
    expect(m.files).toContain('dist');
    for (const v of Object.values<string>({ ...m.dependencies, ...m.devDependencies })) expect(v).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('compiles and runs alone, without the other packages', async () => {
    const out = mkdtempSync(join(tmpdir(), 'semspec-core-'));
    temp.push(out);
    const tsc = join(repo, 'node_modules', 'typescript', 'bin', 'tsc');
    execFileSync(process.execPath, [tsc, '-p', join(packageDirs.core, 'tsconfig.json'), '--outDir', out], { stdio: 'pipe' });
    expect(existsSync(join(out, 'index.d.ts'))).toBe(true);
    const built = await import(pathToFileURL(join(out, 'index.js')).href);
    expect(typeof built.buildModel).toBe('function');
    expect(typeof built.exportModel).toBe('function');
  }, 120000);
});

describe('the plugin packages', () => {
  const published = ['plugin-api', ...ADAPTERS];

  it('are public, have their own version and export a build for require and import', () => {
    for (const name of published) {
      const m = manifest(name);
      expect(m.private, name).not.toBe(true);
      expect(m.version, name).toMatch(/^\d+\.\d+\.\d+$/);
      expect(m.license, name).toBe('Apache-2.0');
      expect(m.type, name).toBe('module');
      expect(m.exports['.'], name).toEqual({ types: './dist/index.d.ts', default: './dist/index.js' });
      expect(m.exports['./package.json'], name).toBe('./package.json');
      expect(m.files, name).toEqual(['dist', 'LICENSE', 'NOTICE']);
      expect(m.scripts.build, name).toBe('tsc -p tsconfig.json');
      for (const v of Object.values<string>({ ...m.dependencies, ...m.devDependencies })) expect(v, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
    expect(manifest('plugin-api').exports['./kit']).toEqual({ types: './dist/kit.d.ts', default: './dist/kit.js' });
    expect(manifest('plugin-api').exports['./xml']).toEqual({ types: './dist/xml.d.ts', default: './dist/xml.js' });
  });

  it('give an adapter package the dependency on plugin-api and no other package of Semspec', () => {
    expect(manifest('plugin-api').dependencies ?? {}).toEqual({});
    for (const name of ADAPTERS) {
      expect(manifest(name).dependencies, name).toEqual({ '@semspec/plugin-api': manifest('plugin-api').version });
      expect(manifest(name).keywords, name).toContain('semspec-adapter');
    }
  });

  it('has the XML reader in plugin-api and in no other package, and lets the JUnit and TRX adapters import it', () => {
    expect(existsSync(join(packageDirs['plugin-api'], 'src', 'xml.ts'))).toBe(true);
    expect(existsSync(join(packageDirs.cli, 'src', 'xml-strict.ts'))).toBe(false);
    for (const name of ['adapter-junit', 'adapter-trx']) {
      const imports = sourcesOf(name).flatMap((file) => specifiersOf(readFileSync(file, 'utf8')));
      expect(imports, name).toContain('@semspec/plugin-api/xml');
    }
  });

  it('are listed in the dependencies of the cli, which bundles them', () => {
    const cli = manifest('cli').dependencies;
    for (const name of published) expect(cli[`@semspec/${name}`], name).toBe(manifest(name).version);
  });
});

describe('the root package', () => {
  const root = readJson(join(repo, 'package.json'));

  it('is the package semspec with 1 bin that runs the built cli', () => {
    expect(root.name).toBe('semspec');
    expect(root.bin).toEqual({ semspec: 'bin/semspec.js' });
    expect(readFileSync(join(repo, 'bin', 'semspec.js'), 'utf8')).toContain('../packages/cli/dist/index.js');
  });

  it('lists the built cli, the built app, the schemas and the licence files for the pack', () => {
    for (const f of ['bin', 'packages/cli/dist', 'packages/app/dist', 'schema', 'LICENSE', 'NOTICE', 'AUTHORS', 'README.md']) expect(root.files).toContain(f);
    expect(root.workspaces).toEqual(['packages/*', 'packages/adapters/*']);
  });

  it('installs the run time dependencies of the cli', () => {
    const cli = manifest('cli').dependencies;
    for (const dep of ['ajv', 'yaml', '@modelcontextprotocol/sdk']) expect(root.dependencies[dep]).toBe(cli[dep]);
  });

  it('installs the run time dependencies of the mcp package', () => {
    const mcp = manifest('mcp').dependencies;
    for (const dep of ['ajv', 'yaml', '@modelcontextprotocol/sdk']) expect(root.dependencies[dep]).toBe(mcp[dep]);
  });

  it('keeps the script names', () => {
    for (const s of ['build', 'build:app', 'build:cli', 'typecheck', 'test', 'requirements', 'requirements:build', 'prepare']) expect(root.scripts[s]).toBeDefined();
  });
});
