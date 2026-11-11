// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the publish to npm: scripts/publish-plan.mjs, the release job, the tarball of each public package and the release guide.
// A file cannot prove the real publish. Only a run on master proves that npm accepts the OIDC token (see req-release-npm).
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
// @ts-expect-error The scripts are plain ES modules without types.
import { publicPackages, publishAll, publishPlan } from '../scripts/publish-plan.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const text = (path: string) => readFileSync(join(repo, path), 'utf8');
const json = (path: string) => JSON.parse(text(path));
const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

type Pkg = { name: string; version: string; dir: string; isRoot: boolean };
type Step = { name?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown> };
type Job = { if?: string; needs?: string[]; permissions?: Record<string, string>; steps: Step[] };
const check = parse(text('.github/workflows/check.yml')) as { jobs: Record<string, Job> };

const PUBLIC = ['@semspec/plugin-api', '@semspec/core', '@semspec/adapter-go-test-json', '@semspec/adapter-jest-json', '@semspec/adapter-junit', '@semspec/adapter-node-test', '@semspec/adapter-playwright-json', '@semspec/adapter-vitest-json', 'semspec'];
const packages = publicPackages(repo) as Pkg[];
const relative = (p: Pkg) => (p.isRoot ? '.' : p.dir.slice(repo.length).replace(/\/$/, ''));

describe('the publish plan', () => {
  it('lists the public packages and the root package, and never a private package', () => {
    expect(packages.map((p) => p.name).sort()).toEqual([...PUBLIC].sort());
    for (const p of packages) expect(json(join(relative(p), 'package.json')).private, p.name).not.toBe(true);
    for (const name of ['@semspec/app', '@semspec/cli', '@semspec/mcp']) expect(packages.map((p) => p.name)).not.toContain(name);
  });

  it('puts each package after the public packages that it depends on and the root package last', () => {
    const names = packages.map((p) => p.name);
    expect(names).toEqual(PUBLIC);
    expect(names.at(-1)).toBe('semspec');
    expect(names.indexOf('@semspec/plugin-api')).toBeLessThan(names.indexOf('@semspec/core'));
    for (const p of packages) {
      for (const dep of Object.keys(json(join(relative(p), 'package.json')).dependencies ?? {})) {
        if (names.includes(dep)) expect(names.indexOf(dep), `${dep} before ${p.name}`).toBeLessThan(names.indexOf(p.name));
      }
    }
  });

  const KNOWN = (name: string) => ['0.0.0-old', `${name}-old`];
  const plannable = (names = PUBLIC) => packages.filter((p) => names.includes(p.name) && p.version !== '0.0.0').map((p) => p.name);

  it('publishes each package that npm knows and whose version npm does not have', () => {
    expect(publishPlan(repo, KNOWN).map((p: Pkg) => p.name)).toEqual(plannable());
  });

  it('never publishes a version that npm has', () => {
    const all = (name: string) => [packages.find((p) => p.name === name)!.version, '9.9.9'];
    expect(publishPlan(repo, all)).toEqual([]);
  });

  it('skips a package that npm does not know and names it', () => {
    const skipped: string[] = [];
    const unknownCore = (name: string) => (name === '@semspec/core' ? null : KNOWN(name));
    const plan = publishPlan(repo, unknownCore, { onSkip: (p: Pkg) => skipped.push(p.name) }).map((p: Pkg) => p.name);
    expect(plan).not.toContain('@semspec/core');
    expect(plan).toEqual(plannable().filter((n) => n !== '@semspec/core'));
    expect(skipped).toEqual(['@semspec/core']);
  });

  it('plans a package that npm does not know with the option --new', () => {
    const unknown = () => null;
    expect(publishPlan(repo, unknown, { includeNew: true }).map((p: Pkg) => p.name)).toEqual(plannable());
    expect(publishPlan(repo, unknown)).toEqual([]);
  });

  it('never plans the version 0.0.0, with or without --new', () => {
    const zero = packages.filter((p) => p.version === '0.0.0').map((p) => p.name);
    expect(zero.length).toBeGreaterThan(0);
    for (const registry of [KNOWN, () => null]) {
      for (const includeNew of [false, true]) {
        const names = publishPlan(repo, registry, { includeNew }).map((p: Pkg) => p.name);
        for (const name of zero) expect(names, name).not.toContain(name);
      }
    }
  });

  it('publishes a package when its own version is new, also when the version of semspec is not new', () => {
    const rootVersion = json('package.json').version;
    const onNpm = (name: string) => (name === '@semspec/core' ? ['0.0.0-old'] : [packages.find((p) => p.name === name)!.version]);
    expect(packages.find((p) => p.isRoot)!.version).toBe(rootVersion);
    expect(publishPlan(repo, onNpm).map((p: Pkg) => p.name)).toEqual(['@semspec/core']);
  });

  it('stops at the first failed publish and publishes nothing after it', () => {
    const done: string[] = [];
    const publish = (p: Pkg) => { done.push(p.name); return p.name !== '@semspec/core'; };
    expect(() => publishAll(packages, publish)).toThrow(/publish of @semspec\/core@.* failed/);
    expect(done).toEqual(['@semspec/plugin-api', '@semspec/core']);
  });
});

// A fake npm in front of the real one. `npm view` says "not found" for the names in the variable UNKNOWN and gives an old version for the others.
// `npm publish` writes its folder and its arguments to a log. The test needs no network and publishes nothing.
describe('the command scripts/publish-plan.mjs', () => {
  function fakeNpm() {
    const dir = mkdtempSync(join(tmpdir(), 'semspec-fake-npm-'));
    temps.push(dir);
    const log = join(dir, 'publish.log');
    writeFileSync(join(dir, 'npm'), `#!/bin/sh
if [ "$1" = "view" ]; then
  case ",$UNKNOWN," in *",$2,"*) echo '{"error":{"code":"E404"}}'; exit 1;; esac
  echo '["0.0.0-old"]'; exit 0
fi
if [ "$1" = "publish" ]; then echo "$PWD $*" >> "${log}"; exit 0; fi
exit 2
`);
    chmodSync(join(dir, 'npm'), 0o755);
    return { dir, log };
  }
  const run = (dir: string, args: string[], unknown = '') => spawnSync(process.execPath, [join(repo, 'scripts/publish-plan.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, UNKNOWN: unknown, PATH: `${dir}:${process.env.PATH}` } });
  const plannable = packages.filter((p) => p.version !== '0.0.0');

  it('prints the packages to publish without publishing', () => {
    const { dir, log } = fakeNpm();
    const r = run(dir, []);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual(plannable.map((p) => `${p.name}@${p.version}`));
    expect(existsSync(log)).toBe(false);
  });

  it('publishes in dependency order with --ignore-scripts and --access public for a scoped package', () => {
    const { dir, log } = fakeNpm();
    const r = run(dir, ['--run', '--dry-run']);
    expect(r.status, r.stderr).toBe(0);
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(plannable.length);
    plannable.forEach((p, i) => {
      const flags = p.name.startsWith('@') ? '--ignore-scripts --access public --dry-run' : '--ignore-scripts --dry-run';
      expect(lines[i], p.name).toMatch(new RegExp(`${relative(p) === '.' ? repo.replace(/\/$/, '') : relative(p)} publish ${flags}$`));
    });
  });

  it('skips a package that npm does not know and names it on stderr, and plans it with --new', () => {
    const { dir } = fakeNpm();
    const skipped = run(dir, [], '@semspec/core');
    expect(skipped.stdout).not.toContain('@semspec/core@');
    expect(skipped.stderr).toContain('Skipped @semspec/core@');
    const planned = run(dir, ['--new'], '@semspec/core');
    expect(planned.stdout).toContain('@semspec/core@');
    expect(planned.stderr).not.toContain('Skipped');
  });

  it('never plans the version 0.0.0, also with --new', () => {
    const { dir } = fakeNpm();
    const all = packages.map((p) => p.name).join(',');
    const r = run(dir, ['--new'], all);
    expect(r.stdout).not.toMatch(/@0\.0\.0$/m);
  });

  it('exits with 1 when npm gives an error other than not found', () => {
    const dir = mkdtempSync(join(tmpdir(), 'semspec-fake-npm-'));
    temps.push(dir);
    writeFileSync(join(dir, 'npm'), '#!/bin/sh\necho "E503 unavailable"; exit 1\n');
    chmodSync(join(dir, 'npm'), 0o755);
    const r = run(dir, ['--run']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Cannot read the versions');
  });
});

describe('the publish job and npm', () => {
  const publish = check.jobs.publish;
  const release = check.jobs.release;
  const stepNamed = (name: string) => publish.steps.find((s) => s.name === name)!;
  const index = (name: string) => publish.steps.findIndex((s) => s.name === name);
  const versionOf = (spec: string) => spec.split('.').map(Number);

  it('publishes on each push to master after the gates, with its own plan that does not depend on the tag', () => {
    const step = stepNamed('Publish the packages that npm does not have');
    expect(step.run).toBe('node scripts/publish-plan.mjs --run');
    expect(step.run).not.toContain('--new');
    expect(step.if).toBeUndefined();
    expect(publish.needs).toEqual(release.needs);
    expect(publish.if).toBe(release.if);
    expect(publish.if).toContain("github.event_name == 'push'");
    expect(publish.if).toContain("needs.check.result == 'success'");
    expect(JSON.stringify(publish)).not.toContain('steps.plan');
  });

  it('installs without scripts and builds before it publishes', () => {
    const runs = publish.steps.map((s) => s.run);
    expect(runs.indexOf('npm ci --ignore-scripts')).toBeGreaterThan(-1);
    expect(runs).not.toContain('npm ci');
    expect(runs.indexOf('npm run build')).toBeGreaterThan(runs.indexOf('npm ci --ignore-scripts'));
    expect(index('Publish the packages that npm does not have')).toBeGreaterThan(runs.indexOf('npm run build'));
  });

  it('keeps the release job free of the npm install, the build and the publish', () => {
    const runs = release.steps.map((s) => s.run ?? '');
    expect(runs.some((r) => /npm (ci|install|run build)|publish-plan/.test(r))).toBe(false);
    expect(release.steps.some((s) => s.uses?.startsWith('actions/setup-node') && s.with?.['registry-url'])).toBe(false);
  });

  it('gives the permission id-token write to the publish job only, with contents read', () => {
    expect(publish.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    expect(release.permissions).toEqual({ contents: 'write' });
    for (const [name, job] of Object.entries(check.jobs)) if (name !== 'publish' && name !== 'release') expect(job.permissions, name).toBeUndefined();
    expect(parse(text('.github/workflows/check.yml')).permissions).toEqual({ contents: 'read' });
  });

  it('has no other job with the permission id-token write', () => {
    expect(Object.entries(check.jobs).filter(([, job]) => job.permissions?.['id-token']).map(([name]) => name)).toEqual(['publish']);
    expect(text('.github/workflows/version.yml')).not.toContain('id-token');
  });

  it('installs the dependencies of the publish job with --ignore-scripts, so no install script runs next to the token', () => {
    const installs = publish.steps.map((s) => s.run ?? '').filter((r) => /^npm (ci|install)\b/.test(r) && !r.includes('--global'));
    expect(installs).toEqual(['npm ci --ignore-scripts']);
  });

  it('publishes with trusted publishing: no npm token anywhere and the npm registry in setup-node', () => {
    for (const file of readdirSync(join(repo, '.github/workflows'))) {
      expect(text(`.github/workflows/${file}`), file).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN|NPM_CONFIG_|secrets\.\w*NPM/i);
    }
    const setup = publish.steps.find((s) => s.uses?.startsWith('actions/setup-node'))!;
    expect(setup.with!['registry-url']).toBe('https://registry.npmjs.org');
    expect(text('scripts/publish-plan.mjs')).not.toMatch(/--provenance|_authToken|NPM_TOKEN/);
  });

  it('installs an exact npm version of 11.5.1 or later before it publishes', () => {
    const install = publish.steps.find((s) => s.run?.startsWith('npm install --global npm@'))!;
    const spec = /^npm install --global npm@(\d+\.\d+\.\d+)$/.exec(install.run!)?.[1];
    expect(spec, install.run).toBeDefined();
    const [major, minor, patch] = versionOf(spec!);
    expect(major > 11 || (major === 11 && (minor > 5 || (minor === 5 && patch >= 1)))).toBe(true);
    expect(publish.steps.indexOf(install)).toBeLessThan(index('Publish the packages that npm does not have'));
  });

  it('runs the pack smoke script in the check job after the build', () => {
    const steps = check.jobs.check.steps;
    const runs = steps.map((s) => s.run ?? '');
    const smoke = runs.indexOf('node scripts/pack-smoke.mjs --skip-build');
    expect(smoke).toBeGreaterThan(runs.indexOf('npm run build'));
    expect(smoke).toBeLessThan(runs.indexOf('npm run test:evidence'));
  });
});

describe('the tarball of each public package', () => {
  const dirs = packages.map((p) => ({ name: p.name, dir: relative(p), isRoot: p.isRoot }));

  it('holds a LICENSE and a NOTICE that equal the files of the repository', () => {
    for (const { name, dir, isRoot } of dirs) {
      if (isRoot) continue;
      expect(readFileSync(join(repo, dir, 'LICENSE'), 'utf8'), `${name} LICENSE`).toBe(text('LICENSE'));
      expect(readFileSync(join(repo, dir, 'NOTICE'), 'utf8'), `${name} NOTICE`).toBe(text('NOTICE'));
    }
  });

  it('lists LICENSE, NOTICE, README.md, package.json and the build output, and no source of the tests', () => {
    for (const { name, dir, isRoot } of dirs) {
      const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: join(repo, dir), encoding: 'utf8' });
      expect(r.status, `${name}: ${r.stderr}`).toBe(0);
      const files: string[] = JSON.parse(r.stdout)[0].files.map((f: { path: string }) => f.path);
      const output = isRoot ? ['bin/semspec.js', 'packages/cli/dist/index.js', 'packages/app/dist/viewer.js'] : ['dist/index.js', 'dist/index.d.ts'];
      for (const must of ['LICENSE', 'NOTICE', 'README.md', 'package.json', ...output]) expect(files, `${name} holds ${must}`).toContain(must);
      expect(files.filter((f) => /(^|\/)(test|tests|__tests__|fixtures)\//.test(f) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(f)), `${name} holds test sources`).toEqual([]);
      expect(files.filter((f) => /(^|\/)src\//.test(f) && !isRoot), `${name} holds source`).toEqual([]);
    }
  }, 120_000);
});

describe('the release guide for npm', () => {
  const guide = text('docs/guide/releasing.md');

  it('states the one-time steps: the organisation, the first publish by hand and the trusted publisher of each package', () => {
    expect(guide).toMatch(/organisation `semspec`/);
    expect(guide).toMatch(/by hand/);
    expect(guide).toContain('node scripts/publish-plan.mjs --run --new');
    expect(guide).toContain('npm login');
    expect(guide).toMatch(/trusted publisher/i);
    for (const part of ['GitHub Actions', 'semspec/semspec', 'check.yml']) expect(guide, part).toContain(part);
    for (const name of PUBLIC) expect(guide, name).toContain(name === 'semspec' ? '`semspec`' : name.replace('@semspec/adapter-', '').replace('@semspec/', ''));
    expect(guide).toContain('id-token');
  });
});
