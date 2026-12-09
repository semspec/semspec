# @semspec/adapter-jest-json

A Semspec evidence adapter for the JSON report of Jest (`jest --json --outputFile=<path>`). It reads files with the extension `.json`. The key of a test holds its file, its name and its title path.

## Use

Semspec ships this adapter. A profile names it with `adapter: jest-json`:

```yaml
evidence:
  adapters:
    - adapter: jest-json
      reports: [build/jest.json]
      key: { rule: file-name }
```

To pin another version in a project, install the package. Semspec prefers the installed package over the copy inside Semspec.

```
npm install --save-exact @semspec/adapter-jest-json
```

The package exports the plugin as its default export and as `plugin`. It also exports `jestAdapter`.

## Fixtures

Fixture `test/fixtures/jest-cart.json` is real: a run of Jest 30.5.2 on an invented cart project, with the stack traces cut and the paths replaced by `/work/cart`. No fixture is written by hand.

See the guide [Test evidence](../../../docs/guide/test-records.md) and [Plugins](../../../docs/guide/plugins.md).

## Licence

Apache 2.0.
