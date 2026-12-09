---
id: plugins
kind: guide
title: Plugins
description: Write, test and publish a plugin for Semspec. A plugin is an npm package that reads one report format.
order: 17
related: [test-records, profile, cli]
documents: [req-plugin-packages, cap-plugins]
---

A plugin is an npm package. It implements one port of Semspec. Today the port is the evidence port: an adapter reads one report format of a test tool and gives results. The 7 first-party adapters are plugins too.

Semspec never installs or downloads a plugin. The project installs the plugin with its package manager, and the profile names it.

## First-party adapters

Semspec contains 7 adapters. A profile names an adapter by its short name. The package of the project wins over the copy inside Semspec.

| Short name | Package | Reads | Key rules |
|---|---|---|---|
| `junit` | `@semspec/adapter-junit` | JUnit XML, including `node --test --test-reporter=junit`, cargo nextest and the JUnit reporter of Playwright and Vitest | `class-method`, `file-name`, `file-titlepath` |
| `vitest-json` | `@semspec/adapter-vitest-json` | `vitest run --reporter=json` | `file-name`, `file-titlepath` |
| `jest-json` | `@semspec/adapter-jest-json` | `jest --json --outputFile=<path>` | `file-name`, `file-titlepath` |
| `playwright-json` | `@semspec/adapter-playwright-json` | The JSON reporter of Playwright | `file-name`, `file-titlepath` |
| `node-test` | `@semspec/adapter-node-test` | `node --test --test-reporter=tap` | `file-name`, `file-titlepath` |
| `go-test-json` | `@semspec/adapter-go-test-json` | `go test -json` | `class-method`, `file-name`, `file-titlepath` |
| `trx` | `@semspec/adapter-trx` | The TRX reports of `dotnet test --logger trx` | `class-method` |

Notes on the key of each adapter:

- `jest-json` and `vitest-json` give the key `file`, `name` and `titlePath` of a test. The title path joins the group titles and the test title.
- `playwright-json` gives the same key for each project of a test. The key has no project, so a failure in 1 project fails the test, a test that passed on a retry is passed, and the status of the last try decides, so a test marked with `test.fail()` whose last try failed is failed. Use `key: { rule: file-titlepath }`.
- `node-test` gives the key `file`, `name` and `titlePath`. Node prints a location only for a failed test, so the adapter skips a test with no file and warns. For all tests, use the JUnit reporter of Node with the adapter `junit`.
- `junit` names all 5 parts, but a JUnit report gives `file` only when the runner writes it. A report without a file name gives results that the rules `file-name` and `file-titlepath` do not find.
- `trx` gives `class`, `method` and `name`, so only the key rule `class-method` works. See [Test evidence](test-records.md).
- `go-test-json` gives `class` and `file` (the package import path), and `method` and `name` (the test name, with a subtest as `Parent/Sub`). Use `key: { rule: class-method }`. The title path splits a subtest name at the slashes.

## Use a plugin

Name the plugin in the key `adapter` of an `evidence` entry. See [Test evidence](test-records.md).

```yaml
evidence:
  root: ..
  record: ../build/evidence.json
  inputs: [src, tests, requirements]
  adapters:
    - adapter: lines
      reports: [build/lines]
      key: { rule: file-name }
```

Semspec reads the name in this order:

| Name | What Semspec loads |
|---|---|
| A short name, such as `lines` | The package `@semspec/adapter-lines`, then the package `semspec-adapter-lines`. |
| A package name, such as `@acme/semspec-adapter-lines` | That package. |
| A path that starts with `./` or `../`, or an absolute path | That module, relative to the folder of the profile. |

For a package, Semspec looks in the packages that the project has installed. It starts in the folder of the profile and goes up through the `node_modules` folders. If it finds nothing, it looks at the first-party adapters inside Semspec. The package of the project wins, so a project can pin another version of a first-party adapter.

When no package is found, the error names the plugin and the packages that Semspec tried. `semspec check` fails. `semspec serve` and the MCP server show a warning and mark every condition as not-run.

Run `semspec plugins --profile <file>` to see what the profile names. For each plugin it prints the package, the version, the port, the API version and the report extensions. A plugin that does not resolve is listed with its error, and the command exits with 1. The option `--json` prints the same list as JSON.

## Write a plugin

A plugin package exports one object. The object has a `manifest` and an `adapter`.

| Field | Meaning |
|---|---|
| `manifest.name` | The name of the plugin. Use the name of the package. |
| `manifest.port` | The port that the plugin implements. Use `evidence`. |
| `manifest.apiVersion` | The version of the plugin API that the plugin was written for. Use `API_VERSION` of `@semspec/plugin-api`. |
| `manifest.formats` | The extensions of the report files that the plugin reads, each with a leading dot. Semspec reads only the files with these extensions in the report folders. |
| `manifest.keyParts` | The parts of the key that each result gives, such as `file`, `name`, `titlePath`, `class` and `method`. |
| `adapter.id` | A short id of the adapter. |
| `adapter.read(text, options)` | Reads the text of one report. It returns `{ results, run, warnings }`, or throws an `Error` with a message when the report is not valid. |
| `adapter.normalise(key)` | Optional. Changes a key before the join, for results and for checks alike. |

The key parts decide which key rules a profile can use with the plugin. The rule `class-method` reads `class` and `method`. The rule `file-name` reads `file` and `name`. The rule `file-titlepath` reads `file` and `titlePath`. `semspec check` refuses an evidence entry whose key rule reads a part that the plugin does not name in `keyParts`. The conformance kit checks that each result has every part that the manifest names, so name only the parts that every result gives.

A result has a `key` and an `outcome`. The outcome is `passed`, `failed` or `not-run`. The key holds strings. It needs both parts of one key rule: `class` and `method`, `file` and `name`, or `file` and `titlePath`. The `options` of `read` hold `root` (the absolute evidence root), `separator` (the string that joins a title path) and `source` (the report path, relative to `root`).

The package exports the object as its default export, or as the export `plugin`. Semspec loads the package with `require`, so the entry file must not use top-level `await`. Set the entry in `exports` with the condition `default` or `import`, or in `main`.

### Example

This example reads a text report. Each line is `<file> <name> <outcome>`, and a name has no space.

File `package.json`:

```json
{
  "name": "semspec-adapter-lines",
  "version": "1.0.0",
  "description": "A Semspec evidence adapter for line reports.",
  "keywords": ["semspec", "semspec-adapter"],
  "license": "Apache-2.0",
  "type": "module",
  "exports": { ".": { "default": "./index.js" } },
  "files": ["index.js"],
  "scripts": { "test": "node --test" },
  "dependencies": { "@semspec/plugin-api": "0.0.0" }
}
```

File `index.js`:

```js
import { API_VERSION, definePlugin } from '@semspec/plugin-api';

const OUTCOMES = ['passed', 'failed', 'not-run'];

export default definePlugin({
  manifest: { name: 'semspec-adapter-lines', port: 'evidence', apiVersion: API_VERSION, formats: ['.txt'], keyParts: ['file', 'name'] },
  adapter: {
    id: 'lines',
    read(text, options) {
      const results = [];
      for (const line of text.split('\n').filter(Boolean)) {
        const [file, name, outcome] = line.split(' ');
        if (!file || !name || !OUTCOMES.includes(outcome)) {
          throw new Error(`The line "${line}" is not valid. Use: <file> <name> <outcome>.`);
        }
        results.push({ key: { file, name }, outcome });
      }
      return { results, run: { tool: 'lines', source: options.source }, warnings: [] };
    },
  },
});
```

`definePlugin` checks the manifest and the adapter when the module loads, and returns the object.

## Test a plugin

The package `@semspec/plugin-api` has a conformance kit in the entry `@semspec/plugin-api/kit`. The function `checkConformance` takes the plugin, the text of a valid report, the results that the plugin must give, and the text of a report that is not valid. It uses only `node:assert`, so it works in every test framework. It checks:

1. The manifest has all fields, and its API version has the same major number as the API of Semspec.
2. Each result has a key of strings with both parts of a key rule and every part that `keyParts` names, and an outcome of `passed`, `failed` or `not-run`.
3. The results and the warnings equal the expected ones, and a second read of the same text gives the same answer.
4. The report that is not valid makes `read` throw an `Error` with a message. An optional pattern checks the message.

File `index.test.js`:

```js
import { test } from 'node:test';
import { checkConformance } from '@semspec/plugin-api/kit';
import plugin from './index.js';

test('passes the conformance kit', () => {
  checkConformance({
    plugin,
    valid: 'cart.test adds passed\ncart.test coupon failed\n',
    expected: [
      { key: { file: 'cart.test', name: 'adds' }, outcome: 'passed' },
      { key: { file: 'cart.test', name: 'coupon' }, outcome: 'failed' },
    ],
    invalid: 'cart.test adds maybe\n',
    invalidMessage: /is not valid/,
  });
});
```

Add tests for the formats and the edge cases of your runner. Keep a real report of the runner as a fixture, and say which fixtures you wrote by hand.

## Publish a plugin

1. Name the package `semspec-adapter-<name>` or `@<scope>/semspec-adapter-<name>`. The profile of a user then names the plugin by its short name or by the full package name.
2. Add the keyword `semspec-adapter`, so people can find it.
3. Depend on `@semspec/plugin-api` with an exact version. Run the conformance kit in your tests.
4. Run `npm publish`.

## Plugin API version

The plugin API has a version, in `API_VERSION` of `@semspec/plugin-api`. A change that keeps old plugins working raises the minor or patch number. A change that breaks old plugins raises the major number. A plugin whose `apiVersion` has another major number than Semspec is an error. The error names the plugin and both versions.
