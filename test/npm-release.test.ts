// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the publish to npm: scripts/publish-plan.mjs, the release job, the tarball of each public package and the release guide.
// A file cannot prove the real publish. Only a run on master proves that npm accepts the OIDC token (see req-release-npm).
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
// @ts-expect-error The scripts are plain ES modules without types.
import { collect, licenceOf } from '../scripts/check-licences.mjs';
// @ts-expect-error The scripts are plain ES modules without types.
import { publicPackages, publishAll, publishPlan } from '../scripts/publish-plan.mjs';
// @ts-expect-error The scripts are plain ES modules without types.
import { firstPublish, trustArgs } from '../scripts/first-publish.mjs';
// @ts-expect-error The scripts are plain ES modules without types.
import { readEntries, render, writeThirdPartyNotices } from '../scripts/write-third-party-notices.mjs';
// @ts-expect-error The scripts are plain ES modules without types.
import { CLI_EXTERNALS } from '../packages/cli/scripts/externals.mjs';
import { cleanGitEnv } from './helpers/git-env';

const repo = fileURLToPath(new URL('..', import.meta.url));
const text = (path: string) => readFileSync(join(repo, path), 'utf8');
const json = (path: string) => JSON.parse(text(path));
const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

type Pkg = { name: string; version: string; dir: string; isRoot: boolean };
type Step = { name?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, string> };
type Job = { environment?: string; if?: string; needs?: string[]; concurrency?: { group?: string; 'cancel-in-progress'?: boolean }; permissions?: Record<string, string>; steps: Step[] };
const check = parse(text('.github/workflows/check.yml')) as { jobs: Record<string, Job> };

const PUBLIC = ['@semspec/plugin-api', '@semspec/core', '@semspec/adapter-go-test-json', '@semspec/adapter-jest-json', '@semspec/adapter-junit', '@semspec/adapter-node-test', '@semspec/adapter-playwright-json', '@semspec/adapter-trx', '@semspec/adapter-vitest-json', 'semspec'];
const packages = publicPackages(repo) as Pkg[];
const relative = (p: Pkg) => (p.isRoot ? '.' : p.dir.slice(repo.length).replace(/\/$/, ''));

// A small workspace with invented packages. `lib` has no dependency. `app` depends on `lib` with an exact version.
function fixture(libVersion: string, appVersion = '1.0.0'): string {
  const dir = mkdtempSync(join(tmpdir(), 'semspec-plan-fixture-'));
  temps.push(dir);
  const write = (path: string, value: object) => { mkdirSync(join(dir, path), { recursive: true }); writeFileSync(join(dir, path, 'package.json'), JSON.stringify(value)); };
  write('.', { name: 'fixture-root', version: '2.0.0' });
  write('packages/lib', { name: '@fixture/lib', version: libVersion });
  write('packages/app', { name: '@fixture/app', version: appVersion, dependencies: { '@fixture/lib': libVersion } });
  return dir;
}
const names = (plan: Pkg[]) => plan.map((p) => p.name);
const workflows = () => readdirSync(join(repo, '.github/workflows')).sort();
const workflowJobs = () => workflows().flatMap((file) => Object.entries((parse(text(`.github/workflows/${file}`)) as { jobs: Record<string, Job> }).jobs).map(([name, job]) => ({ file, name, job })));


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

  const KNOWN = () => ['0.0.1'];
  const lib = '@fixture/lib';

  it('publishes each package that npm knows and whose version npm does not have', () => {
    expect(names(publishPlan(fixture('0.1.0'), KNOWN))).toEqual([lib, '@fixture/app', 'fixture-root']);
    expect(names(publishPlan(fixture('0.1.0'), (n: string) => (n === 'fixture-root' ? ['2.0.0'] : KNOWN())))).toEqual([lib, '@fixture/app']);
  });

  it('never publishes a version that npm has', () => {
    const all = (name: string) => [packages.find((p) => p.name === name)!.version, '9.9.9'];
    expect(publishPlan(repo, all)).toEqual([]);
  });

  it('skips a package that npm does not know and names it', () => {
    const skipped: string[] = [];
    const plan = publishPlan(fixture('0.1.0'), (n: string) => (n === 'fixture-root' ? null : KNOWN()), { onSkip: (p: Pkg) => skipped.push(p.name) });
    expect(names(plan)).toEqual([lib, '@fixture/app']);
    expect(skipped).toEqual(['fixture-root']);
  });

  it('plans a package that npm does not know with the option --new', () => {
    const unknown = () => null;
    expect(names(publishPlan(fixture('0.1.0'), unknown, { includeNew: true }))).toEqual([lib, '@fixture/app', 'fixture-root']);
    expect(publishPlan(fixture('0.1.0'), unknown)).toEqual([]);
  });

  it('never plans the version 0.0.0, with or without --new', () => {
    const dir = fixture('0.0.0');
    for (const registry of [() => ['9.9.9'], () => null]) {
      for (const includeNew of [false, true]) {
        expect(names(publishPlan(dir, registry, { includeNew })), String(includeNew)).not.toContain('@fixture/lib');
      }
    }
    expect(names(publishPlan(fixture('0.1.0'), () => null, { includeNew: true }))).toEqual(['@fixture/lib', '@fixture/app', 'fixture-root']);
  });

  it('skips and names a package whose workspace dependency version npm does not have and the plan does not publish, with and without --new', () => {
    const dir = fixture('0.1.0');
    // npm knows app and the root package, but not lib. A new app version would install with a missing dependency.
    const registry = (name: string) => (name === '@fixture/lib' ? null : ['0.0.1']);
    for (const includeNew of [false, true]) {
      const blocked: string[] = [];
      const plan = names(publishPlan(dir, registry, { includeNew, onBlocked: (p: Pkg, dep: Pkg) => blocked.push(`${p.name} needs ${dep.name}`) }));
      if (includeNew) {
        // With --new, lib is in the plan, so app may follow it.
        expect(plan).toEqual(['@fixture/lib', '@fixture/app', 'fixture-root']);
        expect(blocked).toEqual([]);
      } else {
        expect(plan).toEqual(['fixture-root']);
        expect(blocked).toEqual(['@fixture/app needs @fixture/lib']);
      }
    }
    // The dependency is known but lacks the version, and it is not in the plan because 0.0.0 never publishes.
    const zero = fixture('0.0.0');
    const blocked: string[] = [];
    for (const includeNew of [false, true]) expect(names(publishPlan(zero, () => ['0.0.1'], { includeNew, onBlocked: (_p: Pkg, dep: Pkg) => blocked.push(dep.name) }))).toEqual(['fixture-root']);
    expect(blocked).toEqual(['@fixture/lib', '@fixture/lib']);
  });

  it('plans a package whose workspace dependency version is on npm already or is in the plan', () => {
    const dir = fixture('0.1.0');
    expect(names(publishPlan(dir, (name: string) => (name === '@fixture/lib' ? ['0.1.0'] : ['0.0.1'])))).toEqual(['@fixture/app', 'fixture-root']);
    expect(names(publishPlan(dir, () => ['0.0.1']))).toEqual(['@fixture/lib', '@fixture/app', 'fixture-root']);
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
  const ALL = ['@fixture/lib@0.1.0', '@fixture/app@1.0.0', 'fixture-root@2.0.0'];

  it('prints the packages to publish without publishing', () => {
    const { dir, log } = fakeNpm();
    const r = run(dir, [fixture('0.1.0')]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual(ALL);
    expect(existsSync(log)).toBe(false);
  });

  it('publishes in dependency order with --ignore-scripts and --access public for a scoped package', () => {
    const { dir, log } = fakeNpm();
    const work = fixture('0.1.0');
    const r = run(dir, ['--run', '--dry-run', work]);
    expect(r.status, r.stderr).toBe(0);
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/packages\/lib publish --ignore-scripts --access public --dry-run$/);
    expect(lines[1]).toMatch(/packages\/app publish --ignore-scripts --access public --dry-run$/);
    expect(lines[2]).toMatch(new RegExp(`${realpathSync(work)}|${work} publish --ignore-scripts --dry-run$`));
  });

  it('skips a package that npm does not know and names it on stderr, and plans it with --new', () => {
    const { dir } = fakeNpm();
    const work = fixture('0.1.0');
    const skipped = run(dir, [work], '@fixture/lib');
    expect(skipped.stdout.trim()).toBe('fixture-root@2.0.0');
    expect(skipped.stderr).toContain('Skipped @fixture/lib@0.1.0: npm does not know the package');
    const planned = run(dir, ['--new', work], '@fixture/lib');
    expect(planned.stdout.trim().split('\n')).toEqual(ALL);
    expect(planned.stderr).not.toContain('Skipped');
  });

  it('names a skipped dependant on stderr in the command', () => {
    const dir = fixture('0.1.0');
    const { dir: bin } = fakeNpm();
    const r = run(bin, [dir], '@fixture/lib');
    expect(r.stderr).toContain('Skipped @fixture/lib@0.1.0: npm does not know the package');
    expect(r.stderr).toContain('Skipped @fixture/app@1.0.0: its dependency @fixture/lib@0.1.0 is not on npm and the plan does not publish it.');
    expect(r.stdout.trim()).toBe('fixture-root@2.0.0');
  });

  it('never plans the version 0.0.0 in the command, also with --new', () => {
    const { dir } = fakeNpm();
    const work = fixture('0.0.0');
    const r = run(dir, ['--new', work], '@fixture/lib,@fixture/app,fixture-root');
    expect(r.stdout).not.toContain('@fixture/lib@');
    expect(r.stdout).not.toContain('@fixture/app@');
  });

  it('exits with 1 when npm gives an error other than not found', () => {
    const dir = mkdtempSync(join(tmpdir(), 'semspec-fake-npm-'));
    temps.push(dir);
    writeFileSync(join(dir, 'npm'), '#!/bin/sh\necho "E503 unavailable"; exit 1\n');
    chmodSync(join(dir, 'npm'), 0o755);
    const r = run(dir, ['--run', fixture('0.1.0')]);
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

  it('runs the publish jobs one after another in a group with a fixed name, and plans inside the job', () => {
    // The group has no expression, so it has no commit and no ref. The job never cancels a running job.
    expect(publish.concurrency?.group).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(publish.concurrency?.['cancel-in-progress']).toBe(false);
    expect(Object.entries(check.jobs).filter(([name, job]) => name !== 'publish' && job.concurrency?.group === publish.concurrency?.group)).toEqual([]);
    // The plan comes from the step of this job, which runs after the job has the slot. No other job and no output of a step carries a plan.
    const planSteps = publish.steps.filter((s) => (s.run ?? '').includes('publish-plan'));
    expect(planSteps.map((s) => s.name)).toEqual(['Publish the packages that npm does not have']);
    expect(publish.needs).not.toContain('release');
    expect(JSON.stringify(publish)).not.toMatch(/needs\.[a-z-]+\.outputs|steps\.[a-z-]+\.outputs|artifact/);
    expect(Object.entries(check.jobs).filter(([name, job]) => name !== 'publish' && JSON.stringify(job).includes('publish-plan'))).toEqual([]);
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
    const holders = workflowJobs().filter((j) => j.job.permissions?.['id-token']).map((j) => `${j.file}:${j.name}`);
    expect(holders).toEqual(['check.yml:publish', 'first-publish.yml:first-publish']);
    for (const file of workflows()) expect((parse(text(`.github/workflows/${file}`)) as { permissions?: Record<string, string> }).permissions?.['id-token'], file).toBeUndefined();
  });

  it('installs the dependencies of the publish job with --ignore-scripts, so no install script runs next to the token', () => {
    const installs = publish.steps.map((s) => s.run ?? '').filter((r) => /^npm (ci|install)\b/.test(r) && !r.includes('--global'));
    expect(installs).toEqual(['npm ci --ignore-scripts']);
  });

  it('publishes with trusted publishing: no npm token in this job or in another workflow, and the npm registry in setup-node', () => {
    for (const file of workflows().filter((f) => f !== 'first-publish.yml')) {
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

describe('the first publish of a package', () => {
  const unknown = () => null;
  // A run with stubs for npm. `failPublish` and `failTrust` name the packages that npm refuses.
  function first(versionsOf: (name: string) => string[] | null, failPublish: string[] = [], failTrust: string[] = []) {
    const published: string[] = [];
    const trusted: string[] = [];
    const extras: string[][] = [];
    const log: string[] = [];
    const status = firstPublish(fixture('0.1.0'), {
      versionsOf,
      publish: (p: Pkg, extra: string[]) => { extras.push(extra); if (failPublish.includes(p.name)) return false; published.push(p.name); return true; },
      trust: (name: string) => { trusted.push(name); return !failTrust.includes(name); },
      log: (line: string) => log.push(line),
    }) as number;
    return { status, published, trusted, extras, log: log.join('\n') };
  }

  // npm does not know lib. app is known, and its new version waited for lib.
  const onlyLibIsNew = (name: string) => (name === '@fixture/lib' ? null : ['0.0.1']);

  it('publishes the whole plan in dependency order, also a new version of a known package that waited for a new package', () => {
    const all = first(unknown);
    expect(all.status, all.log).toBe(0);
    expect(all.published).toEqual(['@fixture/lib', '@fixture/app', 'fixture-root']);
    const some = first(onlyLibIsNew);
    expect(some.status, some.log).toBe(0);
    expect(some.published).toEqual(['@fixture/lib', '@fixture/app', 'fixture-root']);
  });

  it('sets the trusted publisher only of the packages that npm did not know before the run', () => {
    expect(first(onlyLibIsNew).trusted).toEqual(['@fixture/lib']);
    expect(first(() => ['0.0.1']).trusted).toEqual([]);
  });

  it('passes --access public and --provenance to npm for the unscoped root package and a scoped one', () => {
    // A fake npm. It knows no package and writes each call to a log. It publishes nothing.
    const bin = mkdtempSync(join(tmpdir(), 'semspec-fake-npm-'));
    temps.push(bin);
    const log = join(bin, 'calls.log');
    writeFileSync(join(bin, 'npm'), `#!/bin/sh
if [ "$1" = "view" ]; then echo '{"error":{"code":"E404"}}'; exit 1; fi
echo "$(basename "$PWD"): $*" >> "${log}"
exit 0
`);
    chmodSync(join(bin, 'npm'), 0o755);
    const work = fixture('0.1.0');
    const sha = 'a'.repeat(40);
    // The input commit is the commit of the run, or master has moved.
    for (const [runCommit, option] of [[sha, '--provenance'], ['c'.repeat(40), '--provenance=false']]) {
      rmSync(log, { force: true });
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, RELEASE_COMMIT: sha, GITHUB_SHA: runCommit };
      const r = spawnSync(process.execPath, [join(repo, 'scripts/first-publish.mjs'), work], { encoding: 'utf8', env });
      expect(r.status, r.stderr).toBe(0);
      const calls = readFileSync(log, 'utf8').trim().split('\n').filter((c) => c.includes(': publish'));
      const args = `publish --ignore-scripts --access public ${option}`;
      expect(calls).toEqual([`lib: ${args}`, `app: ${args}`, `${basename(work)}: ${args}`]);
      expect(r.stderr.split('\n').filter((l) => l.includes('without provenance'))).toHaveLength(option === '--provenance' ? 0 : 1);
    }
  });

  it('publishes with provenance only when the input commit is the commit of the run, and says why otherwise', () => {
    const run = (commit: string | undefined, runCommit: string) => {
      const extras: string[] = [];
      const log: string[] = [];
      firstPublish(fixture('0.1.0'), { versionsOf: unknown, publish: (_p: Pkg, extra: string[]) => { extras.push(extra.at(-1)!); return true; }, trust: () => true, log: (l: string) => log.push(l), commit, runCommit });
      return { extras: [...new Set(extras)], said: log.filter((l) => l.includes('without provenance')) };
    };
    expect(run('ABC1', 'abc1')).toEqual({ extras: ['--provenance'], said: [] });
    for (const commit of ['abc1', undefined]) {
      const r = run(commit, 'def2');
      expect(r.extras).toEqual(['--provenance=false']);
      expect(r.said).toEqual([`Publishing without provenance: it would name the commit of the run (def2), and the built commit is ${commit ?? 'unknown'}.`]);
    }
  });

  it('sets the trusted publisher of each published package to the workflow of the release job, with direct publish allowed', () => {
    expect(first(unknown).trusted).toEqual(['@fixture/lib', '@fixture/app', 'fixture-root']);
    expect(trustArgs('@fixture/lib').join(' ')).toBe('trust github @fixture/lib --file check.yml --repo semspec/semspec --allow-publish --yes');
    expect(check.jobs.publish.steps.map((s) => s.run)).toContain('node scripts/publish-plan.mjs --run');
  });

  it('tries every trusted publisher, names each refused package with the command to run by hand and fails', () => {
    const r = first(unknown, [], ['@fixture/lib']);
    expect(r.status).toBe(1);
    expect(r.trusted).toEqual(['@fixture/lib', '@fixture/app', 'fixture-root']);
    expect(r.log).toContain('trusted publisher of @fixture/lib. Run by hand: npm trust github @fixture/lib --file check.yml --repo semspec/semspec --allow-publish --yes');
    expect(r.log).not.toContain('trusted publisher of @fixture/app');
  });

  it('sets the trusted publisher of the packages that it published before a failed publish, and fails', () => {
    const r = first(unknown, ['@fixture/app']);
    expect(r.status).toBe(1);
    expect(r.published).toEqual(['@fixture/lib']);
    expect(r.trusted).toEqual(['@fixture/lib']);
    expect(r.log).toContain('publish of @fixture/app@1.0.0 failed');
  });

  const workflow = parse(text('.github/workflows/first-publish.yml')) as { on: Record<string, unknown>; jobs: Record<string, Job> };
  const job = workflow.jobs['first-publish'];
  const runs = job.steps.map((s) => s.run ?? '');

  it('starts only by hand and runs only on master, in the environment npm-first-publish', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(Object.keys(workflow.jobs)).toEqual(['first-publish']);
    expect(job.if).toBe("github.ref == 'refs/heads/master'");
    expect(job.environment).toBe('npm-first-publish');
    expect(job.permissions).toEqual({ actions: 'read', contents: 'read', 'id-token': 'write' });
    expect(job.concurrency).toEqual(check.jobs.publish.concurrency);
  });

  it('asks for the release commit and checks it before the install', () => {
    const checkout = job.steps.find((s) => s.uses?.startsWith('actions/checkout'))!;
    expect(checkout.with).toEqual({ ref: '${{ inputs.commit }}', 'fetch-depth': 0 });
    expect(workflow.on.workflow_dispatch).toMatchObject({ inputs: { commit: { required: true, type: 'string' } } });
    const step = job.steps.find((s) => s.run === 'node scripts/check-release-commit.mjs')!;
    expect(step.env).toEqual({ GH_TOKEN: '${{ github.token }}', RELEASE_COMMIT: '${{ inputs.commit }}' });
    expect(step.if).toBeUndefined();
    expect(job.steps.indexOf(step)).toBeLessThan(runs.findIndex((r) => r.startsWith('npm ')));
  });

  // A repository with 1 commit on origin/master and 1 commit that is only on another branch.
  function history() {
    const dir = mkdtempSync(join(tmpdir(), 'semspec-release-commit-'));
    temps.push(dir);
    const git = (...args: string[]) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', env: cleanGitEnv({ GIT_CONFIG_GLOBAL: '/dev/null' }) });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout.trim();
    };
    git('init', '-q', '-b', 'master');
    const commit = (message: string) => { git('commit', '-q', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD'); };
    const release = commit('release');
    git('update-ref', 'refs/remotes/origin/master', commit('a later commit'));
    git('checkout', '-q', '-b', 'side', release);
    return { dir, release, side: commit('not on master') };
  }

  // Runs the check of the release commit with a fake `gh`. `successful` is the commit with a successful run of the Check workflow.
  function checkCommit(dir: string, input: string, successful: string) {
    const bin = mkdtempSync(join(tmpdir(), 'semspec-fake-gh-'));
    temps.push(bin);
    const log = join(bin, 'gh.log');
    writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> "${log}"
echo '${successful ? `[{"headSha":"${successful}"}]` : '[]'}'
`);
    chmodSync(join(bin, 'gh'), 0o755);
    const env = cleanGitEnv({ GIT_CONFIG_GLOBAL: '/dev/null', PATH: `${bin}:${process.env.PATH}`, RELEASE_COMMIT: input });
    const r = spawnSync(process.execPath, [join(repo, 'scripts/check-release-commit.mjs')], { cwd: dir, encoding: 'utf8', env });
    return { ...r, gh: existsSync(log) ? readFileSync(log, 'utf8') : '' };
  }

  it('stops when the release commit is not on master or is not a full SHA', () => {
    const { dir, release, side } = history();
    for (const input of [side, 'b'.repeat(40)]) {
      const r = checkCommit(dir, input, input);
      expect(r.status, input).toBe(1);
      expect(r.stderr).toContain('is not on master');
    }
    const short = checkCommit(dir, release.slice(0, 7), release);
    expect(short.status).toBe(1);
    expect(short.stderr).toContain('full SHA');
  });

  it('stops when the Check workflow has no successful run on the release commit', () => {
    const { dir, release } = history();
    const none = checkCommit(dir, release, '');
    expect(none.status).toBe(1);
    expect(none.stderr).toContain('no successful run');
    // master has a later commit. The release commit still passes.
    const passed = checkCommit(dir, release.toUpperCase(), release);
    expect(passed.status, passed.stderr).toBe(0);
    expect(passed.gh.trim()).toBe(`run list --workflow check.yml --commit ${release} --branch master --event push --status success --json headSha`);
  });

  it('gives the secret NPM_TOKEN to the publish step of the first publish job only', () => {
    for (const file of workflows().filter((f) => f !== 'first-publish.yml')) expect(text(`.github/workflows/${file}`), file).not.toContain('NPM_TOKEN');
    expect(text('.github/workflows/first-publish.yml').match(/secrets\.\w+/g)).toEqual(['secrets.NPM_TOKEN']);
    expect(job.steps.filter((s) => JSON.stringify(s).includes('secrets.')).map((s) => [s.run, s.env])).toEqual([['node scripts/first-publish.mjs', { NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}', RELEASE_COMMIT: '${{ inputs.commit }}' }]]);
  });

  it('installs without scripts and builds before the first publish, with the npm version of the publish job', () => {
    const install = runs.find((r) => r.startsWith('npm install --global npm@'))!;
    expect(check.jobs.publish.steps.map((s) => s.run)).toContain(install);
    const [major, minor] = install.split('@')[1].split('.').map(Number);
    expect(major > 11 || (major === 11 && minor >= 15), install).toBe(true);
    expect(runs.filter((r) => r.startsWith('npm ci'))).toEqual(['npm ci --ignore-scripts']);
    expect(runs.indexOf('npm run build')).toBeGreaterThan(runs.indexOf('npm ci --ignore-scripts'));
    expect(runs.indexOf('node scripts/first-publish.mjs')).toBeGreaterThan(runs.indexOf('npm run build'));
    for (const s of job.steps.filter((x) => x.uses)) expect(check.jobs.publish.steps.map((p) => p.uses)).toContain(s.uses);
    expect(job.steps.find((s) => s.uses?.startsWith('actions/setup-node'))!.with!['registry-url']).toBe('https://registry.npmjs.org');
  });
});

describe('the repository field of each public package', () => {
  it('names the GitHub repository, the homepage and the licence, as trusted publishing needs', () => {
    for (const p of packages) {
      const manifest = json(join(relative(p), 'package.json'));
      expect(manifest.license, p.name).toBe('Apache-2.0');
      expect(manifest.homepage, p.name).toBe('https://semspec.dev');
      expect(manifest.repository, p.name).toEqual({ type: 'git', url: 'git+https://github.com/semspec/semspec.git', ...(p.isRoot ? {} : { directory: relative(p) }) });
    }
  });
});

// The notice of the project: the first block of the NOTICE of the repository.
const PROJECT_NOTICE = text('NOTICE').split('\n\n').slice(0, 2).join('\n\n') + '\n';

describe('the tarball of each public package', () => {
  const dirs = packages.map((p) => ({ name: p.name, dir: relative(p), isRoot: p.isRoot }));
  // Packs each package once. npm 10 runs the script prepare of the root package even with --ignore-scripts, and the build writes to stdout before the JSON.
  // The JSON starts at the first line that is only "[".
  const packed = new Map<string, string[]>();
  function filesOf(name: string, dir: string): string[] {
    if (!packed.has(name)) {
      const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: join(repo, dir), encoding: 'utf8' });
      expect(r.status, `${name}: ${r.stderr}`).toBe(0);
      packed.set(name, JSON.parse(r.stdout.slice(r.stdout.search(/^\[$/m)))[0].files.map((f: { path: string }) => f.path));
    }
    return packed.get(name)!;
  }

  it('holds the LICENSE of the repository and a NOTICE with the notice of the project and no third-party notice, in each package but the root', () => {
    expect(PROJECT_NOTICE).toBe('Semspec\nCopyright 2026 The Semspec Authors\n\nThis product is licensed under the Apache License, Version 2.0.\n');
    for (const { name, dir, isRoot } of dirs) {
      if (isRoot) continue;
      expect(readFileSync(join(repo, dir, 'LICENSE'), 'utf8'), `${name} LICENSE`).toBe(text('LICENSE'));
      const notice = readFileSync(join(repo, dir, 'NOTICE'), 'utf8');
      expect(notice, `${name} NOTICE`).toBe(PROJECT_NOTICE);
      expect(notice, `${name} NOTICE`).not.toMatch(/shadcn/i);
    }
  });

  it('holds in the root package the NOTICE with the notice of the project and of shadcn/ui, and the file THIRD-PARTY-NOTICES.txt', () => {
    const root = dirs.find((d) => d.isRoot)!;
    const notice = text('NOTICE');
    expect(notice.startsWith(PROJECT_NOTICE)).toBe(true);
    expect(notice).toContain('shadcn/ui');
    expect(notice).toContain('MIT License');
    expect(notice).toContain('THIRD-PARTY-NOTICES.txt');
    expect(filesOf(root.name, root.dir)).toContain('THIRD-PARTY-NOTICES.txt');
  }, 120_000);

  it('lists LICENSE, NOTICE, README.md, package.json and the build output, and no source of the tests', () => {
    for (const { name, dir, isRoot } of dirs) {
      const files = filesOf(name, dir);
      const output = isRoot ? ['bin/semspec.js', 'packages/cli/dist/index.js', 'packages/app/dist/viewer.js'] : ['dist/index.js', 'dist/index.d.ts'];
      for (const must of ['LICENSE', 'NOTICE', 'README.md', 'package.json', ...output]) expect(files, `${name} holds ${must}`).toContain(must);
      expect(files.filter((f) => /(^|\/)(test|tests|__tests__|fixtures)\//.test(f) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(f)), `${name} holds test sources`).toEqual([]);
      expect(files.filter((f) => /(^|\/)src\//.test(f) && !isRoot), `${name} holds source`).toEqual([]);
      // A package other than the root holds the output of tsc from its own source, and no third-party code.
      if (!isRoot) expect(files.filter((f) => !['LICENSE', 'NOTICE', 'README.md', 'package.json'].includes(f) && !f.startsWith('dist/')), `${name} holds other files`).toEqual([]);
    }
  }, 120_000);
});

describe('the third-party notices of the root package', () => {
  // The packages that the CLI bundle and the page inline. The externals are the ones of the CLI build.
  type Inlined = Map<string, { pkg: { name: string; version: string } }>;
  const collected = collect(repo, { external: CLI_EXTERNALS, appModules: join(repo, 'dist/page-modules.json') }) as Promise<{ inlined: Inlined }>;
  const fileText = () => readFileSync(join(repo, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  const LICENCE_FILE = /^(licen[cs]e|licen[cs]ing|copying|unlicense)([-_. ].*)?$/i;
  const NOTICE_FILE = /^notice([-_. ].*)?$/i;

  // Returns the name@version of each inlined package whose entry lacks the name, the version, the licence or the licence text.
  function withoutEntry(notices: string, set: Inlined): string[] {
    const sections = notices.split(/^={78}$/m);
    const lacking: string[] = [];
    for (const [dir, { pkg }] of set) {
      const heading = `\n${pkg.name} ${pkg.version}\nLicence: ${licenceOf(pkg)}\n`;
      const at = sections.findIndex((section) => section === heading);
      const body = at < 0 ? undefined : sections[at + 1];
      const licenceFiles = readdirSync(dir).filter((f) => LICENCE_FILE.test(f));
      const given = (JSON.parse(text('scripts/licence-texts/index.json')) as Record<string, { file: string }>)[pkg.name];
      const wanted = licenceFiles.length > 0 ? licenceFiles.map((f) => readFileSync(join(dir, f), 'utf8').trim()) : given ? [text(`scripts/licence-texts/${given.file}`).trim()] : [];
      const ok = body !== undefined && wanted.length > 0 && wanted.every((w) => body.includes(w));
      if (!ok) lacking.push(`${pkg.name}@${pkg.version}`);
    }
    return lacking;
  }

  it('writes the module list of the page into the root dist folder, which the tarball does not hold and the evidence fingerprint excludes', () => {
    // A test packs the root package, and npm runs the build there. A module list in a fingerprint input fails the evidence run.
    expect(parse(text('requirements/profile.yaml')).evidence.exclude).toContain('dist');
    expect(JSON.parse(text('package.json')).files).not.toContain('dist');
    expect(text('packages/app/vite.config.ts')).toContain("const out = join(repo, 'dist');");
    expect(existsSync(join(repo, 'dist/page-modules.json'))).toBe(true);
  });

  it('has an entry with the name, the version, the licence and the licence text of each package that the build inlines', () => {
    // The check does not use the collector. It reads the module list that the build of the page wrote.
    const ids: string[] = JSON.parse(readFileSync(join(repo, 'dist/page-modules.json'), 'utf8'));
    const inPage = new Set<string>();
    for (const id of ids) {
      const at = id.lastIndexOf('node_modules/');
      if (at >= 0) inPage.add(id.slice(at + 'node_modules/'.length).split('/').slice(0, id.slice(at + 13).startsWith('@') ? 2 : 1).join('/'));
    }
    const styleSheets = new Set<string>();
    const scan = (dir: string) => {
      for (const e of readdirSync(join(repo, dir), { withFileTypes: true })) {
        if (e.isDirectory()) scan(`${dir}/${e.name}`);
        else if (e.name.endsWith('.css')) for (const m of readFileSync(join(repo, dir, e.name), 'utf8').matchAll(/@(?:import|plugin)\s+['"]([^'"]+)['"]/g)) {
          if (!/^[./]/.test(m[1])) styleSheets.add(m[1].startsWith('@') ? m[1].split('/').slice(0, 2).join('/') : m[1].split('/')[0]);
        }
      }
    };
    scan('packages/app/src');
    expect([...styleSheets].sort()).toEqual(['shadcn', 'tailwindcss', 'tw-animate-css']);
    const entries = [...fileText().matchAll(/^={78}\n(\S+) (\S+)\nLicence: (.+)\n={78}\n([\s\S]*?)(?=\n={78}\n|(?![\s\S]))/gm)].map((m) => ({ name: m[1], version: m[2], licence: m[3], body: m[4] }));
    const names = entries.map((e) => e.name);
    const depsFile = JSON.parse(readFileSync(join(repo, 'scripts/licence-texts/dependencies.json'), 'utf8')) as Record<string, Record<string, { status: string }>>;
    const embedded = new Set(Object.values(depsFile).flatMap((items) => Object.entries(items).filter(([, item]) => item.status === 'embedded').map(([name]) => name)));
    expect([...embedded]).toEqual(['@dagrejs/graphlib']);
    for (const name of inPage) expect(names, `${name} has an entry`).toContain(name);
    for (const name of names) expect(inPage.has(name) || styleSheets.has(name) || embedded.has(name), `${name} is in the page`).toBe(true);
    expect(names.filter((n) => n.startsWith('@types/'))).toEqual([]);
    expect(names.filter((n) => n.startsWith('@semspec/'))).toEqual([]);
    for (const name of ['react', 'react-dom', '@xyflow/react', '@dagrejs/dagre', '@tanstack/react-table', '@base-ui/react']) expect(names, name).toContain(name);
    for (const e of entries) {
      expect(e.version, e.name).toMatch(/^\d/);
      expect(e.licence.length, e.name).toBeGreaterThan(0);
      expect(e.body.replace(/---[^\n]*---/g, '').trim().length, `${e.name} licence text`).toBeGreaterThan(40);
    }
  });

  it('finds an inlined package that has no entry', async () => {
    const { inlined: set } = await collected;
    const [dir, { pkg }] = [...set].find(([, i]) => i.pkg.name === 'react')!;
    const heading = `\n${pkg.name} ${pkg.version}\nLicence: ${licenceOf(pkg)}\n`;
    expect(fileText()).toContain(heading);
    expect(withoutEntry(fileText().replace(heading, '\nother 1.0.0\nLicence: MIT\n'), set)).toEqual([`${pkg.name}@${pkg.version}`]);
    const licence = readFileSync(join(dir, readdirSync(dir).find((f) => LICENCE_FILE.test(f))!), 'utf8').trim();
    expect(withoutEntry(fileText().replace(licence, 'changed'), set)).toEqual([`${pkg.name}@${pkg.version}`]);
  }, 120_000);

  // A small workspace with invented packages. The page imports `alpha` and `beta`. `beta` has no licence file unless `betaLicence` is true.
  function workspace(betaLicence: boolean): string {
    const dir = mkdtempSync(join(tmpdir(), 'semspec-notices-fixture-'));
    temps.push(dir);
    const write = (path: string, content: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), content); };
    write('package.json', JSON.stringify({ name: 'fixture-root', version: '1.0.0' }));
    write('packages/app/src/main.ts', "import 'alpha';\nimport 'beta';\n");
    write('dist/page-modules.json', JSON.stringify(['node_modules/alpha/index.js', 'node_modules/beta/index.js']));
    write('node_modules/alpha/package.json', JSON.stringify({ name: 'alpha', version: '1.2.3', license: 'MIT' }));
    write('node_modules/alpha/LICENSE', 'Alpha licence text\n');
    write('node_modules/alpha/NOTICE', 'Alpha notice text\n');
    write('node_modules/beta/package.json', JSON.stringify({ name: 'beta', version: '4.5.6', license: 'ISC' }));
    write('node_modules/beta/README.md', 'The licence is ISC.\n');
    if (betaLicence) write('node_modules/beta/LICENCE.md', 'Beta licence text\n');
    return dir;
  }

  // A folder with index.json and the text file betatext.txt for the invented licence texts.
  function texts(index: object, deps?: object): string {
    const dir = mkdtempSync(join(tmpdir(), 'semspec-texts-fixture-'));
    temps.push(dir);
    writeFileSync(join(dir, 'index.json'), JSON.stringify(index));
    writeFileSync(join(dir, 'betatext.txt'), 'Beta text of the repository\n');
    if (deps) writeFileSync(join(dir, 'dependencies.json'), JSON.stringify(deps));
    return dir;
  }
  const betaIndex = { beta: { licence: 'ISC', file: 'betatext.txt', source: 'https://example.test/beta/LICENSE' } };

  it('fails to write the file when an inlined package has no licence file, and names the package', async () => {
    const dir = workspace(false);
    await expect(writeThirdPartyNotices(dir, texts({}))).rejects.toThrow(/no licence file: beta@4\.5\.6/);
    expect(existsSync(join(dir, 'THIRD-PARTY-NOTICES.txt'))).toBe(false);
    const { entries, missing } = readEntries([{ dir: join(dir, 'node_modules/beta'), pkg: { name: 'beta', version: '4.5.6' } }]);
    expect(entries).toEqual([]);
    expect(missing).toEqual(['beta@4.5.6']);
  });

  it('writes an entry with the licence text and the NOTICE text of each inlined package, sorted by name', async () => {
    const dir = workspace(true);
    const entries = await writeThirdPartyNotices(dir, texts({}));
    expect(entries.map((e: { name: string }) => e.name)).toEqual(['alpha', 'beta']);
    const out = readFileSync(join(dir, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    for (const part of ['\nalpha 1.2.3\nLicence: MIT\n', 'Alpha licence text', 'Alpha notice text', '\nbeta 4.5.6\nLicence: ISC\n', 'Beta licence text']) expect(out, part).toContain(part);
    expect(out.indexOf('alpha 1.2.3')).toBeLessThan(out.indexOf('beta 4.5.6'));
    expect(out).not.toContain('fixture-root');
    expect(render(entries)).toBe(out);
  });

  it('takes the licence text of a package that ships no licence file from the licence texts of the repository, and names the source', async () => {
    const dir = workspace(false);
    const entries = await writeThirdPartyNotices(dir, texts(betaIndex));
    expect(entries.map((e: { name: string }) => e.name)).toEqual(['alpha', 'beta']);
    const out = readFileSync(join(dir, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    expect(out).toContain('Beta text of the repository');
    expect(out).toContain('The licence text comes from https://example.test/beta/LICENSE, because the npm package ships no licence file.');
    expect(out.match(/because the npm package ships no licence file/g)).toHaveLength(1);
  });

  it('fails to write the file when the licence texts name a package that is not inlined, a package with its own licence file, another licence or a missing text file', async () => {
    const cases: [string, boolean, object, RegExp][] = [
      ['not inlined', true, { ...betaIndex, gamma: betaIndex.beta }, /gamma: the index names a package that the build does not inline/],
      ['own licence file', true, betaIndex, /beta: the index names a package that ships its own licence file/],
      ['other licence', false, { beta: { ...betaIndex.beta, licence: 'MIT' } }, /beta@4\.5\.6: the licence MIT in the index differs from the licence ISC/],
      ['missing text file', false, { beta: { ...betaIndex.beta, file: 'none.txt' } }, /beta@4\.5\.6: the text file none\.txt of the index is missing/],
    ];
    for (const [title, betaLicence, index, message] of cases) {
      const dir = workspace(betaLicence);
      await expect(writeThirdPartyNotices(dir, texts(index)), title).rejects.toThrow(message);
      expect(existsSync(join(dir, 'THIRD-PARTY-NOTICES.txt')), title).toBe(false);
    }
  });

  it('fails to write the file when a licence text of the repository is empty or a source is missing or empty', async () => {
    const cases: [string, object, string, RegExp][] = [
      ['empty text', betaIndex, '', /beta@4\.5\.6: the text file betatext\.txt of the index is empty/],
      ['blank text', betaIndex, ' \n\t\n', /beta@4\.5\.6: the text file betatext\.txt of the index is empty/],
      ['no source', { beta: { licence: 'ISC', file: 'betatext.txt' } }, 'Text\n', /beta@4\.5\.6: the index gives no source of the text/],
      ['empty source', { beta: { ...betaIndex.beta, source: '  ' } }, 'Text\n', /beta@4\.5\.6: the index gives no source of the text/],
    ];
    for (const [title, index, content, message] of cases) {
      const dir = workspace(false);
      const folder = texts(index);
      writeFileSync(join(folder, 'betatext.txt'), content);
      await expect(writeThirdPartyNotices(dir, folder), title).rejects.toThrow(message);
      expect(existsSync(join(dir, 'THIRD-PARTY-NOTICES.txt')), title).toBe(false);
    }
  });

  // The workspace of above where alpha depends on beta (in the page) and on delta (no module in the page).
  function withDelta(): string {
    const dir = workspace(true);
    const write = (path: string, content: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), content); };
    write('node_modules/alpha/package.json', JSON.stringify({ name: 'alpha', version: '1.2.3', license: 'MIT', dependencies: { beta: '4.5.6', delta: '2.0.0' } }));
    write('node_modules/delta/package.json', JSON.stringify({ name: 'delta', version: '2.0.0', license: 'MIT' }));
    write('node_modules/delta/LICENSE', 'Delta licence text\n');
    return dir;
  }
  const item = (status: string, reason = 'A reason.') => ({ status, reason });

  it('gives an embedded dependency of a page package an entry with 1 line that names the host', async () => {
    const dir = withDelta();
    const entries = await writeThirdPartyNotices(dir, texts({}, { alpha: { delta: item('embedded') } }));
    expect(entries.map((e: { name: string }) => e.name)).toEqual(['alpha', 'beta', 'delta']);
    const out = readFileSync(join(dir, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    expect(out).toContain('\ndelta 2.0.0\nLicence: MIT\n');
    expect(out).toContain('Delta licence text');
    expect(out.match(/The code of this package is inside the files of alpha\./g)).toHaveLength(1);
  });

  it('gives an absent dependency of a page package no entry', async () => {
    const dir = withDelta();
    const entries = await writeThirdPartyNotices(dir, texts({}, { alpha: { delta: item('absent') } }));
    expect(entries.map((e: { name: string }) => e.name)).toEqual(['alpha', 'beta']);
    expect(readFileSync(join(dir, 'THIRD-PARTY-NOTICES.txt'), 'utf8')).not.toContain('delta');
  });

  it('fails to write the file when a dependency without a module is not named, a host is not in the page, a dependency has a module or is not a dependency of its host, or an item has no reason', async () => {
    const cases: [string, object, RegExp][] = [
      ['not named', {}, /alpha -> delta: the dependency has no module in the page and the file dependencies\.json does not name it/],
      ['host not in the page', { alpha: { delta: item('absent') }, omega: { delta: item('absent') } }, /omega: the file dependencies\.json names a host that the page does not hold/],
      ['dependency with a module', { alpha: { delta: item('absent'), beta: item('absent') } }, /alpha -> beta: the file dependencies\.json names a dependency that has a module in the page/],
      ['not a dependency of the host', { alpha: { delta: item('absent'), zeta: item('absent') } }, /alpha -> zeta: the file dependencies\.json names a dependency that the host does not have/],
      ['no reason', { alpha: { delta: { status: 'absent' } } }, /alpha -> delta: the item has no reason/],
      ['empty reason', { alpha: { delta: item('absent', ' ') } }, /alpha -> delta: the item has no reason/],
    ];
    for (const [title, deps, message] of cases) {
      const dir = withDelta();
      await expect(writeThirdPartyNotices(dir, texts({}, deps)), title).rejects.toThrow(message);
      expect(existsSync(join(dir, 'THIRD-PARTY-NOTICES.txt')), title).toBe(false);
    }
  });

  it('finds the packages of the command line tool from another working folder with the option --root', () => {
    const dir = workspace(true);
    const write = (path: string, content: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), content); };
    write('tsconfig.json', '{}');
    write('packages/cli/src/index.ts', "import 'gamma';\n");
    write('node_modules/gamma/package.json', JSON.stringify({ name: 'gamma', version: '7.0.0', license: 'MIT' }));
    write('node_modules/gamma/index.js', 'export {};\n');
    write('node_modules/gamma/LICENSE', 'Gamma licence text\n');
    symlinkSync(realpathSync(join(repo, 'node_modules/esbuild')), join(dir, 'node_modules/esbuild'));
    const elsewhere = mkdtempSync(join(tmpdir(), 'semspec-cwd-'));
    temps.push(elsewhere);
    const r = spawnSync(process.execPath, [join(repo, 'scripts/write-third-party-notices.mjs'), '--root', dir, '--licence-texts', texts({})], { cwd: elsewhere, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const out = readFileSync(join(dir, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    for (const name of ['alpha 1.2.3', 'beta 4.5.6', 'gamma 7.0.0']) expect(out, name).toContain(`\n${name}\n`);
  }, 60_000);

  it('lets another script import the licence check from the standard input', () => {
    const code = `import(${JSON.stringify(pathToFileURL(join(repo, 'scripts/check-licences.mjs')).href)}).then((m) => console.log(typeof m.collect));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-'], { input: code, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe('function');
  });
});

describe('the release guide for npm', () => {
  const guide = text('docs/guide/releasing.md');

  it('states the steps of the first publish: the organisation, the token, the workflow and the removal of the token', () => {
    const steps = guide.slice(guide.indexOf('## First release on npm'), guide.indexOf('## Repository setting'));
    for (const part of ['organisation `semspec`', 'granular access token', 'Bypass two-factor authentication', 'environment `npm-first-publish`', 'required reviewer', '`NPM_TOKEN`', 'merge commit of the Version Packages pull request', 'First publish', '`master`', 'Delete the token', 'https://docs.npmjs.com/trusted-publishers', 'A new package later needs the same steps']) {
      expect(steps, part).toContain(part);
    }
    for (const part of ['GitHub Actions', 'semspec/semspec', 'check.yml']) expect(steps, part).toContain(part);
    expect(steps).not.toContain('publish-plan.mjs');
    expect(guide).toContain('id-token');
  });
});
