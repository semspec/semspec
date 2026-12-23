// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Publishes the first version of each public package that npm does not know. The workflow First publish runs it.
// Trusted publishing cannot create a package, so this publish uses the npm token of the environment npm-first-publish.
// The plan is the whole plan of scripts/publish-plan.mjs with --new. It also holds a new version of a known package,
// for example one that waited for a new dependency. Each publish has public access, also of an unscoped package.
// After the publish, the script sets the trusted publisher of each package that npm did not know before the run.
// A failed publish stops the publish. The script still sets the trusted publisher of the new packages that it published before.
//
// npm names the commit of the run (GITHUB_SHA) in a provenance. So a version has provenance only when the built commit
// (RELEASE_COMMIT) is that commit. Otherwise the script publishes without provenance and says so.
//
// Usage: node scripts/first-publish.mjs [directory]
// Exit code 1 means that a publish or a trusted publisher failed, or that npm gives an error other than "not found".
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmPublish, npmVersions, publishAll, publishPlan } from './publish-plan.mjs';

// The workflow that publishes each later version, and the repository that holds it.
export const TRUSTED_WORKFLOW = 'check.yml';
export const TRUSTED_REPOSITORY = 'semspec/semspec';

// npm refuses provenance for a new package unless the access is public. `--provenance=false` also stops an automatic provenance.
export const publishOptions = (provenance) => ['--access', 'public', provenance ? '--provenance' : '--provenance=false'];

export const trustArgs = (name) => ['trust', 'github', name, '--file', TRUSTED_WORKFLOW, '--repo', TRUSTED_REPOSITORY, '--allow-publish', '--yes'];

// npm can ask for a second factor. The command has no input and a time limit, so it fails and never waits.
export function npmTrust(name) {
  return spawnSync('npm', trustArgs(name), { stdio: ['ignore', 'inherit', 'inherit'], timeout: 120_000 }).status === 0;
}

// Returns 0, or 1 when a publish or a trusted publisher failed. A test passes stubs in `options`.
export function firstPublish(root, options = {}) {
  const { versionsOf = npmVersions, publish = npmPublish, trust = npmTrust, log = console.error } = options;
  const { commit = process.env.RELEASE_COMMIT, runCommit = process.env.GITHUB_SHA } = options;
  const provenance = Boolean(runCommit) && commit?.trim().toLowerCase() === runCommit.toLowerCase();
  const onBlocked = (p, dep) => log(`Skipped ${p.name}@${p.version}: its dependency ${dep.name}@${dep.version} is not on npm and the plan does not publish it.`);
  // The names that npm does not know before the run.
  const unknown = new Set();
  const remember = (name) => {
    const versions = versionsOf(name);
    if (versions === null) unknown.add(name);
    return versions;
  };
  const plan = publishPlan(root, remember, { includeNew: true, onBlocked });
  if (!plan.length) log('Nothing to publish. npm has the version of each package that the plan can publish.');

  if (plan.length && !provenance) log(`Publishing without provenance: it would name the commit of the run (${runCommit ?? 'unknown'}), and the built commit is ${commit ?? 'unknown'}.`);

  const published = [];
  let status = 0;
  try {
    const record = (pkg, extra) => {
      const ok = publish(pkg, extra);
      if (ok) published.push(pkg);
      return ok;
    };
    publishAll(plan, record, publishOptions(provenance));
  } catch (error) {
    log(error.message);
    status = 1;
  }

  for (const p of published) log(`Published ${p.name}@${p.version}.`);
  const untrusted = published.filter((p) => unknown.has(p.name) && !trust(p.name));
  for (const p of untrusted) log(`npm did not set the trusted publisher of ${p.name}. Run by hand: npm ${trustArgs(p.name).join(' ')}`);
  return untrusted.length ? 1 : status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(firstPublish(resolve(process.argv[2] ?? process.cwd())));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
