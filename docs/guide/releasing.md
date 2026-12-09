---
id: releasing
kind: guide
title: Releasing
description: Add a changeset to each pull request and merge the Version Packages pull request. The Check workflow makes the tag and the release.
order: 14
related: [develop, gates]
documents: [cap-release, req-release-changeset, req-release-version-pr, req-release-tag, req-release-npm]
---
This guide is for maintainers. A release has 3 steps. The packages `semspec` and `@semspec/core` always have the same version. The packages `@semspec/plugin-api` and the 7 adapter packages (`@semspec/adapter-junit`, `-vitest-json`, `-jest-json`, `-playwright-json`, `-node-test`, `-go-test-json` and `-trx`) are public too. Each has its own version and its own `CHANGELOG.md`. The packages `app`, `cli`, `mcp` and the site are private. They get no version and no tag.

```mermaid
flowchart TD
  A["Pull request with a changeset"] --> B["Merge to master"]
  B --> C["Workflow Version: Version Packages pull request"]
  C --> D["Maintainer merges it (last step)"]
  D --> E["Workflow Check: gates, then tag and GitHub Release"]
```

## 1. Add a changeset in each pull request

Run `npx changeset` and choose `@semspec/core` and the bump. Choose a plugin package too when the change touches it. The command writes a Markdown file in `.changeset/`. The file holds the bump and the release note. Write the note for a user, in short sentences.

| Change | Bump |
|---|---|
| Fix, no change of behaviour | patch |
| New feature, backward compatible | minor |
| Break for a profile author, a graph author or a user of the CLI, the MCP server or `@semspec/core` | major |
| Nothing for a user (docs, tests, CI) | `npx changeset add --empty` |

A user-facing change in `app`, `cli` or `mcp` puts its bump on `@semspec/core`. A change in a plugin package puts its bump on that package. These packages are private. `@semspec/core` carries the version of the root package `semspec`.

A pull request of Dependabot needs no changeset. The job Changeset is skipped when the author is `dependabot[bot]`.

The job Changeset in CI runs `node scripts/check-changeset.mjs origin/<base>`. It fails when the pull request adds no changeset file, also when only a private package changes. Then it runs `npx changeset status --since=origin/<base>` to check the format. The pull request template has a Release section. Name the file and the bump there.

## 2. The Version Packages pull request

After each merge to master, the workflow Version runs `npm run version`. The script runs `changeset version` and then `scripts/sync-version.mjs`. The result is 1 pull request, "Version Packages". It does these things:

1. It raises the version of `@semspec/core`.
2. It sets the version of `semspec` (the root `package.json` and `package-lock.json`) to the same value.
3. It writes the release notes into `packages/core/CHANGELOG.md`, and the notes of a plugin package into the `CHANGELOG.md` of that package.
4. It removes the changeset files.

The workflow commits through the GitHub API, so the commits show as verified. It never pushes to master and never makes a tag. Each new merge updates the same pull request.

A pull request that the workflow opens with the default token does not start the workflow Check. Push an empty commit to its branch or close and reopen it, so the gates run before you merge.

## 3. Merge the Version Packages pull request

Merge the Version Packages pull request. This is the last step of a person. The merge is a push to master, so the workflow Check runs. No person makes a tag.

## 4. What the workflow Check does

The job Release of the workflow Check runs after every gate job passes on the merge commit: licences, typecheck, build, tests, `semspec check`, `semspec spec --check`, site tests and the changeset job (which is skipped on a push). A failed gate stops the release.

1. The job reads the version of `package.json`. It stops with an error when `semspec` and `@semspec/core` have different versions.
2. When the tag `v<version>` exists in the repository or on origin, the job stops with a note and makes nothing. This is the case for each push to master that is not a version merge.
3. Otherwise the job writes the section of the version from `packages/core/CHANGELOG.md` and runs `gh release create` with it. The command makes the tag on the merge commit and the GitHub Release.

Only this job has the permission `contents: write`. No workflow starts on a tag push. In short, no person makes a tag.

## 5. Publish to npm

The job Publish to npm is separate from the job Release. It runs under the same conditions, after the gates pass on each push to master. It does not depend on the tag. `node scripts/publish-plan.mjs --run` asks npm which versions exist. It publishes each public package that npm knows and whose own version npm does not have, in dependency order. A changeset that bumps only 1 plugin package publishes only that package. The job has the concurrency group `npm-publish`, which never cancels a running job. The publish jobs of the repository run one after another. The job computes the plan after it has the slot, so a version that an earlier job published is skipped.

The job skips these packages:

- A package that npm does not know yet. It names the package on stderr. Trusted publishing cannot create a package, so the first publish is by hand.
- The version 0.0.0.
- A package whose workspace dependency has no version on npm, when the plan does not publish that dependency. The job names both packages on stderr. This holds with `--new` too.
- A version that npm has.
- A private package.

Run `node scripts/publish-plan.mjs` on your machine to see the plan. It changes nothing.

Each tarball carries the notices of the third-party work that it holds, and no other notice. The `NOTICE` of a package other than the root holds only the notice of the project. The root package also ships `THIRD-PARTY-NOTICES.txt`, which `npm run build` writes. It lists each package that the build inlines into the command line tool or the page, with its licence text. The build of the page writes the list of its modules to `dist/page-modules.json` at the root of the repository, and the notices use it. The file `scripts/licence-texts/dependencies.json` says for each dependency of a page package that has no module in the page whether its code is `embedded` in the host package or `absent`, and the build fails when a dependency is not named. The build fails when such a package has no licence file. A package that ships no licence file takes its text from `scripts/licence-texts`, where `index.json` names the source and the licence.

The job Publish to npm is the only job with the permission `id-token: write`. It has `contents: read` and no other permission. npm adds provenance to each version. The repository holds no npm token. The job runs `npm ci --ignore-scripts`, so no install script runs next to the token. It installs an exact npm version, because trusted publishing needs npm 11.5.1 or later.

## First release on npm

A maintainer does these steps once. They need an npm account that can create the organisation.

1. Create the npm organisation `semspec` on npmjs.com. It owns the scope `@semspec`. Add each maintainer who publishes.
2. Merge the Version Packages pull request. It bumps the plugin packages to 0.1.0 and makes the tag. The job Publish to npm skips every package, because npm knows none of them.
3. Check out the commit of the release. Run `npm ci`, `npm run build` and `npm login`. Then run:

   ```
   node scripts/publish-plan.mjs --run --new
   ```

   The option `--new` plans the packages that npm does not know. The script publishes in dependency order: `@semspec/plugin-api`, `@semspec/core`, the 7 adapters (`junit`, `vitest-json`, `jest-json`, `playwright-json`, `node-test`, `go-test-json` and `trx`) and `semspec`. Run it with `--dry-run` first. It never publishes the version 0.0.0.
4. Set the trusted publisher of each of the 9 packages. Open the package on npmjs.com, then Settings > Trusted Publisher, and enter:

   | Field | Value |
   |---|---|
   | Publisher | GitHub Actions |
   | Organisation or user | `semspec` |
   | Repository | `semspec` (the repository `semspec/semspec`) |
   | Workflow filename | `check.yml` |
   | Environment | empty |

   You can then set "Require two-factor authentication and disallow tokens" for the package. The job needs no token.

After step 4, the job Publish to npm publishes each new version without a person. A new package later needs steps 3 and 4 again.

## Repository setting

The owner turns on 1 setting once: Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests". Without it, the workflow Version cannot open the Version Packages pull request.
