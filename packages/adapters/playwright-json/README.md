# @semspec/adapter-playwright-json

A Semspec evidence adapter for the JSON report of Playwright (`reporter: [['json', { outputFile: 'playwright.json' }]]`). It reads files with the extension `.json`. The key of a test holds its file, its name and its title path.

A test runs once for each project, and may run again on a retry. The adapter gives 1 result for each project and takes the outcome of the last try. A test that passed on a retry (flaky) is passed. A test that failed, timed out or was interrupted on its last try is failed. A skipped test is not-run. The status of the test does not decide when the test has a try: a test marked with `test.fail()` has the status `expected` when its last try failed, and the adapter gives failed for it. A test with no try takes the outcome of its status (`expected` and `flaky` give passed, `unexpected` gives failed, `skipped` gives not-run), and not-run when it has none. The key has no project, because the key rules `file-name` and `file-titlepath` do not read it. The results of all projects join into 1 key, and the port gives failed when 1 project failed, passed when all projects passed, and not-run in all other cases.

## Use

Semspec ships this adapter. A profile names it with `adapter: playwright-json`:

```yaml
evidence:
  adapters:
    - adapter: playwright-json
      reports: [build/playwright.json]
      key: { rule: file-titlepath }
```

To pin another version in a project, install the package. Semspec prefers the installed package over the copy inside Semspec.

```
npm install --save-exact @semspec/adapter-playwright-json
```

The package exports the plugin as its default export and as `plugin`. It also exports `playwrightAdapter`.

## Fixtures

Fixture `test/fixtures/playwright-cart.json` is real: a run of Playwright 1.65.0 with several projects and a retry on an invented cart project, with the errors, the output and the attachments cut and the paths replaced by `/work/cart`. Fixture `test/fixtures/playwright-testdir.json` is written by hand from the documented format. It has projects whose `testDir` differs from the `rootDir`. Playwright writes each file relative to the `rootDir`, so the adapter does the same for every project. The tests need no browser.

See the guide [Test evidence](../../../docs/guide/test-records.md) and [Plugins](../../../docs/guide/plugins.md).

## Licence

Apache 2.0.
