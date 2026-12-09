# @semspec/adapter-junit

A Semspec evidence adapter for JUnit XML. It reads the XML of JUnit, of `node --test --test-reporter=junit`, of cargo nextest and of the JUnit reporters of Playwright and Vitest. It reads files with the extension `.xml`.

## Use

Semspec ships this adapter. A profile names it with `adapter: junit`:

```yaml
evidence:
  adapters:
    - adapter: junit
      reports: [build/test-results]
      key: { rule: class-method }
```

To pin another version in a project, install the package. Semspec prefers the installed package over the copy inside Semspec.

```
npm install --save-exact @semspec/adapter-junit
```

The package exports the plugin as its default export and as `plugin`. It also exports `parseJUnit`, `readJUnit` and `junitKey`.

## Fixtures

The fixtures are in `fixtures/evidence` at the root of the repository. `node-test.xml` is real: a run of `node --test --test-reporter=junit`. `nextest.xml` and `playwright.xml` are written by hand from the documented format.

See the guide [Test evidence](../../../docs/guide/test-records.md) and [Plugins](../../../docs/guide/plugins.md).

## Licence

Apache 2.0.
