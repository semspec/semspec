# @semspec/adapter-go-test-json

A Semspec evidence adapter for the JSON output of `go test -json` (the events of `go tool test2json`). It reads files with the extensions `.json`, `.jsonl` and `.ndjson`. Write the output to a file: `go test -json ./... > build/go-test.json`.

The key of a test holds the package import path as `class` and `file`, and the test name as `method` and `name`. A subtest has the name `Parent/Sub`. The key also holds a `titlePath` that splits the name at the slashes. Use the key rule `class-method`, or `file-name` with the check fields set to the package and the test name. A parent test fails when a subtest fails. A skipped test is not-run, and so is a test that started and did not end.

## Use

Semspec ships this adapter. A profile names it with `adapter: go-test-json`:

```yaml
evidence:
  adapters:
    - adapter: go-test-json
      reports: [build/go-test.json]
      key: { rule: class-method }
```

To pin another version in a project, install the package. Semspec prefers the installed package over the copy inside Semspec.

```
npm install --save-exact @semspec/adapter-go-test-json
```

The package exports the plugin as its default export and as `plugin`. It also exports `goTestAdapter`.

## Fixtures

Fixture `test/fixtures/go-test-cart.json` is real: a run of Go 1.24.1 with `go test -json` on an invented module, with the events of the action `output` cut. No fixture is written by hand.

See the guide [Test evidence](../../../docs/guide/test-records.md) and [Plugins](../../../docs/guide/plugins.md).

## Licence

Apache 2.0.
