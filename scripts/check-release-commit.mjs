// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Stops the workflow First publish when the release commit is not fit to publish.
// The maintainer gives the commit (RELEASE_COMMIT) as a full SHA, and the job checks it out. It must be on master:
// an ancestor of origin/master. So the checkout needs the full history.
// The Check workflow must have a successful run of a push to master on that commit. The script asks `gh`.
//
// Usage: RELEASE_COMMIT=<sha> GH_TOKEN=<token> node scripts/check-release-commit.mjs
// Exit code 1 means that the run must stop.
import { spawnSync } from 'node:child_process';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const commit = (process.env.RELEASE_COMMIT ?? '').trim().toLowerCase();
if (!/^[0-9a-f]{40}$/.test(commit)) fail('Give the full SHA of the release commit, with 40 characters.');
const onMaster = spawnSync('git', ['merge-base', '--is-ancestor', commit, 'origin/master'], { encoding: 'utf8' });
if (onMaster.status !== 0) fail(`The commit ${commit} is not on master.`);

const r = spawnSync('gh', ['run', 'list', '--workflow', 'check.yml', '--commit', commit, '--branch', 'master', '--event', 'push', '--status', 'success', '--json', 'headSha'], { encoding: 'utf8' });
if (r.status !== 0) fail(`Cannot read the runs of the Check workflow: ${(r.stderr ?? r.error?.message ?? '').trim()}`);
if (!JSON.parse(r.stdout).some((run) => run.headSha === commit)) fail(`The Check workflow has no successful run on the commit ${commit}.`);
console.log(`The Check workflow passed on the commit ${commit}.`);
