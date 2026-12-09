---
'@semspec/core': minor
'@semspec/plugin-api': minor
'@semspec/adapter-junit': minor
'@semspec/adapter-vitest-json': minor
'@semspec/adapter-jest-json': minor
'@semspec/adapter-playwright-json': minor
'@semspec/adapter-node-test': minor
'@semspec/adapter-go-test-json': minor
'@semspec/adapter-trx': minor
---

Add plugins. A plugin is an npm package that reads one report format. The profile names it in the key `adapter` of an evidence entry, by a short name, a package name or a path to a module. Semspec looks for `@semspec/adapter-<name>`, then `semspec-adapter-<name>`, in the packages that the project installed, and never installs a plugin. The new package `@semspec/plugin-api` holds the port types, the plugin API version, `definePlugin` and a conformance kit for plugin authors. The subpath `@semspec/plugin-api/xml` exports the strict XML reader that the JUnit and TRX adapters use. The JUnit and Vitest JSON adapters move into the packages `@semspec/adapter-junit` and `@semspec/adapter-vitest-json`, and profiles keep working. The TRX adapter moves into the package `@semspec/adapter-trx`. The new packages `@semspec/adapter-jest-json`, `@semspec/adapter-playwright-json`, `@semspec/adapter-node-test` and `@semspec/adapter-go-test-json` read the native report of Jest, Playwright, `node --test` and `go test -json`. The new command `semspec plugins` lists the plugins of a profile. The package `@semspec/core` takes the port types from `@semspec/plugin-api` and re-exports them. The manifest of a plugin has the required field `keyParts`, which names the parts of the key that each result gives. The check of a profile refuses a key rule that reads a part that the plugin does not give, and the conformance kit checks that each result has every named part. The release job publishes to npm each public package that npm knows and whose version npm does not have, with npm trusted publishing and provenance. Each package tarball holds the LICENSE, the NOTICE and a README. The Playwright adapter takes the outcome from the last try of a test, so a test marked with `test.fail()` whose last try failed is failed. The option `--junit` of `test-record` also works when the profile names the JUnit adapter by its package name. The `NOTICE` of each package other than `semspec` holds only the notice of the project, and the package `semspec` ships `THIRD-PARTY-NOTICES.txt` with the licence text of each third-party package that its command line tool and page hold.
