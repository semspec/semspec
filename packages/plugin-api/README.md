# @semspec/plugin-api

The plugin API of Semspec. It holds the types of the evidence port, the API version, the helper `definePlugin` and a conformance kit for plugin authors.

## Use

```js
import { API_VERSION, definePlugin } from '@semspec/plugin-api';

export default definePlugin({
  manifest: { name: 'semspec-adapter-example', port: 'evidence', apiVersion: API_VERSION, formats: ['.txt'], keyParts: ['file', 'name'] },
  adapter: { id: 'example', read: (text, options) => ({ results: [], run: { tool: 'example', source: options.source }, warnings: [] }) },
});
```

Test the plugin with the kit. The kit uses only `node:assert`.

```js
import { checkConformance } from '@semspec/plugin-api/kit';

checkConformance({ plugin, valid, expected, invalid });
```

See the guide [Plugins](../../docs/guide/plugins.md) for the manifest, the lookup order and a complete example.

## Entries

| Entry | Content |
|---|---|
| `@semspec/plugin-api` | The port types, `API_VERSION`, `definePlugin`, `pluginProblems` and `apiVersionProblem`. It has no import and runs in the browser. |
| `@semspec/plugin-api/kit` | `checkConformance`. It needs Node. |
| `@semspec/plugin-api/xml` | `scanXml`, a strict XML reader for adapters of XML reports. It rejects a DTD, an entity declaration, an unknown entity and a duplicate attribute. It has no import. |

## Licence

Apache 2.0.
