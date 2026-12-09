# @semspec/core

The framework-free logic of Semspec: the graph model, scope, walk, casing, CSV and export. It has no dependency on a framework, a browser API or a Node module.

## Use

```
npm install --save-exact @semspec/core
```

```js
import { evidenceOf, joinCheck } from '@semspec/core';
```

The package takes its plugin types from `@semspec/plugin-api`. Most users install the root package `semspec` and never import this package.

See the guide [Plugins](../../docs/guide/plugins.md) for the evidence port.

## Licence

Apache 2.0.
