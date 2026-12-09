# @semspec/adapter-trx

A Semspec evidence adapter for TRX reports. It reads the Visual Studio test reports that `dotnet test --logger trx` writes. It reads files with the extension `.trx`.

## Use

Semspec ships this adapter. A profile names it with `adapter: trx`:

```yaml
evidence:
  adapters:
    - adapter: trx
      reports: [build/trx]
      key: { rule: class-method }
```

The adapter gives the key parts `class`, `method` and `name`, so use the key rule `class-method`.

To pin another version in a project, install the package. Semspec prefers the installed package over the copy inside Semspec.

```
npm install --save-exact @semspec/adapter-trx
```

The package exports the plugin as its default export and as `plugin`. It also exports `trxAdapter` and `readTrx`.

## Fixtures

The fixtures are in `fixtures/evidence` at the root of the repository. `dotnet-cart.trx` and `dotnet-orders.trx` are cut copies of a real run of `dotnet test` on 2 invented xUnit projects. The tests build small reports that are written by hand from the documented format.

See the guide [Test evidence](../../../docs/guide/test-records.md) and [Plugins](../../../docs/guide/plugins.md).

## Licence

Apache 2.0.
