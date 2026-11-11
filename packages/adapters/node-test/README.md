# @semspec/adapter-node-test

A Semspec evidence adapter for the TAP output of `node --test --test-reporter=tap`. It reads files with the extensions `.tap` and `.txt`. Write the output to a file: `node --test --test-reporter=tap > build/node-test.tap`. The key of a test holds its file, its name and its title path.

Node prints a location (`file:line:column`) only for a failed test and a failed suite. A test that passed gets the file of a failed test or suite in the same top-level block. A test in a block with no location has no file. The adapter skips such a test and gives a warning with the count. To read all tests of a run, use `node --test --test-reporter=junit` with the adapter `junit`.

## Use

Semspec ships this adapter. A profile names it with `adapter: node-test`:

```yaml
evidence:
  adapters:
    - adapter: node-test
      reports: [build/node-test.tap]
      key: { rule: file-name }
```

To pin another version in a project, install the package. Semspec prefers the installed package over the copy inside Semspec.

```
npm install --save-exact @semspec/adapter-node-test
```

The package exports the plugin as its default export and as `plugin`. It also exports `nodeTestAdapter`.

## Fixtures

Fixture `test/fixtures/node-test-cart.tap` is real: a run of Node 26.12.1 on an invented cart project, with the stack lines cut and the paths replaced by `/work/cart`. No fixture is written by hand.

See the guide [Test evidence](../../../docs/guide/test-records.md) and [Plugins](../../../docs/guide/plugins.md).

## Licence

Apache 2.0.
