# @semspec/adapter-vitest-json

A Semspec evidence adapter for the JSON report of Vitest (`vitest run --reporter=json --outputFile=<path>`). It reads files with the extension `.json`. The key of a test holds its file, its name and its title path.

## Use

Semspec ships this adapter. A profile names it with `adapter: vitest-json`:

```yaml
evidence:
  adapters:
    - adapter: vitest-json
      reports: [build/vitest.json]
      key: { rule: file-name }
```

To pin another version in a project, install the package. Semspec prefers the installed package over the copy inside Semspec.

```
npm install --save-exact @semspec/adapter-vitest-json
```

The package exports the plugin as its default export and as `plugin`. It also exports `vitestAdapter`.

## Fixtures

The fixtures are in `fixtures/evidence` at the root of the repository. `vitest-cart.json` is real: a run of Vitest on an invented spec. `vitest-semspec-cut.json` is a cut copy of a real run of this repository. No fixture is written by hand.

See the guide [Test evidence](../../../docs/guide/test-records.md) and [Plugins](../../../docs/guide/plugins.md).

## Licence

Apache 2.0.
