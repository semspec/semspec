// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Decides which public packages the release job publishes to npm, and publishes them.
// A package is public when its package.json has no `private: true`. The root package `semspec` counts.
// A package publishes when npm knows its name and does not have its own version yet. The tag of the repository plays no part.
// Trusted publishing cannot create a package, so scripts/first-publish.mjs publishes the first version of a package.
// The plan skips a package that npm does not know and names it on stderr. The option --new plans such a package too.
// The option --only-new plans only the packages that npm does not know.
// The version 0.0.0 is never planned.
// A package is also skipped, and named, when a workspace dependency has no version on npm and the plan does not publish it.
//
// Usage: node scripts/publish-plan.mjs [--run] [--dry-run] [--new] [--only-new] [directory]
// Without --run, it prints 1 line `<name>@<version>` for each package to publish, in dependency order.
// With --run, it also publishes each package with `npm publish`. With --dry-run, it passes --dry-run to npm.
// Exit code 1 means that a package.json is not valid, the registry gives an error other than "not found", or a publish fails.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];

// The workspace packages below packages/ and packages/adapters/, and the root package.
// Each entry has `name`, `version`, `dir` (absolute), `isRoot` and `dependencies` (the names it depends on).
export function workspacePackages(root) {
  const folders = (base) =>
    existsSync(base)
      ? readdirSync(base, { withFileTypes: true })
          .filter((e) => e.isDirectory() && existsSync(join(base, e.name, 'package.json')))
          .map((e) => join(base, e.name))
          .sort()
      : [];
  // The adapter packages come last, so the core comes before them.
  const dirs = [...folders(join(root, 'packages')), ...folders(join(root, 'packages', 'adapters'))];
  const entry = (dir, isRoot) => {
    const manifest = readJson(join(dir, 'package.json'));
    return {
      name: manifest.name,
      version: manifest.version,
      private: manifest.private === true,
      dir,
      isRoot,
      dependencies: DEPENDENCY_FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {})),
    };
  };
  return [...dirs.map((dir) => entry(dir, false)), entry(root, true)];
}

// The public packages in dependency order: a package comes after each public package it depends on, and the root comes last.
export function publicPackages(root) {
  const all = workspacePackages(root).filter((p) => !p.private);
  const byName = new Map(all.map((p) => [p.name, p]));
  const ordered = [];
  const seen = new Set();
  const visit = (pkg) => {
    if (seen.has(pkg.name)) return;
    seen.add(pkg.name);
    for (const dep of pkg.dependencies) if (byName.has(dep)) visit(byName.get(dep));
    ordered.push(pkg);
  };
  all.filter((p) => !p.isRoot).forEach(visit);
  all.filter((p) => p.isRoot).forEach(visit);
  return ordered;
}

// The versions that npm has for a package name. It returns null for a name that npm does not know. Any other error throws.
export function npmVersions(name) {
  const r = spawnSync('npm', ['view', name, 'versions', '--json'], { encoding: 'utf8' });
  const out = `${r.stdout}\n${r.stderr}`;
  if (r.status !== 0) {
    if (/E404/.test(out)) return null;
    throw new Error(`Cannot read the versions of ${name} from npm: ${out.trim()}`);
  }
  const parsed = JSON.parse(r.stdout);
  return Array.isArray(parsed) ? parsed : [parsed];
}

// Returns the packages to publish, in dependency order. `versionsOf(name)` gives the versions that npm has, or null for an unknown name.
// A test passes a stub. `options.includeNew` plans the packages that npm does not know.
// `options.onlyNew` plans these packages and no package that npm knows.
// `options.onSkip(pkg)` gets each package that the plan skips because npm does not know it.
// `options.onBlocked(pkg, dep)` gets each package that the plan skips because a workspace dependency has no version on npm and the plan does not publish it.
// A package with a dependency like that would install with a missing dependency, so the plan never contains it.
export function publishPlan(root, versionsOf = npmVersions, options = {}) {
  const packages = publicPackages(root);
  for (const p of packages) {
    if (typeof p.version !== 'string' || p.version === '') throw new Error(`${p.name} has no version.`);
  }
  const byName = new Map(packages.map((p) => [p.name, p]));
  const cache = new Map();
  const versions = (name) => {
    if (!cache.has(name)) cache.set(name, versionsOf(name));
    return cache.get(name);
  };
  const planned = new Set();
  for (const p of packages) {
    if (p.version === '0.0.0') continue;
    const known = versions(p.name);
    if (known !== null && options.onlyNew) continue;
    if (known === null && !options.includeNew && !options.onlyNew) {
      options.onSkip?.(p);
      continue;
    }
    if (known?.includes(p.version)) continue;
    const missing = p.dependencies.map((d) => byName.get(d)).find((d) => d && !planned.has(d.name) && !versions(d.name)?.includes(d.version));
    if (missing) {
      options.onBlocked?.(p, missing);
      continue;
    }
    planned.add(p.name);
  }
  return packages.filter((p) => planned.has(p.name));
}

// Publishes 1 package. `extra` holds options for npm, such as --dry-run.
// --ignore-scripts skips the rebuild of the root package, because the release job builds first.
// A scoped package needs --access public for its first publish.
export function npmPublish(pkg, extra = []) {
  const args = ['publish', '--ignore-scripts', ...(pkg.name.startsWith('@') ? ['--access', 'public'] : []), ...extra];
  return spawnSync('npm', args, { cwd: pkg.dir, stdio: 'inherit' }).status === 0;
}

// Publishes the packages one after the other and stops at the first failure. Returns the names that it published.
export function publishAll(plan, publish = npmPublish, extra = []) {
  const done = [];
  for (const pkg of plan) {
    if (!publish(pkg, extra)) throw new Error(`The publish of ${pkg.name}@${pkg.version} failed. Packages after it are not published.`);
    done.push(`${pkg.name}@${pkg.version}`);
  }
  return done;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const root = resolve(args.find((a) => !a.startsWith('--')) ?? process.cwd());
    const onSkip = (p) => console.error(`Skipped ${p.name}@${p.version}: npm does not know the package. Run the workflow First publish.`);
    const onBlocked = (p, dep) => console.error(`Skipped ${p.name}@${p.version}: its dependency ${dep.name}@${dep.version} is not on npm and the plan does not publish it.`);
    const plan = publishPlan(root, npmVersions, { includeNew: args.includes('--new'), onlyNew: args.includes('--only-new'), onSkip, onBlocked });
    if (!plan.length) console.error('Nothing to publish.');
    for (const p of plan) console.log(`${p.name}@${p.version}`);
    if (args.includes('--run')) publishAll(plan, npmPublish, args.includes('--dry-run') ? ['--dry-run'] : []);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
