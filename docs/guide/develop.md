---
id: develop
kind: guide
title: Develop
description: Run the tests and build the app and the command line tool.
order: 7
related: [semspec-requirements]
documents: []
---
```
npm install
npm test          # unit tests, build tests and CLI tests
npm run typecheck
npm run build     # the core in packages/core/dist, the app in packages/app/dist and the command line tool in packages/cli/dist
```

The repository is an npm workspace. The root package `semspec` installs the command line tool. The pure logic is in `packages/core` (`@semspec/core`). It has no framework dependency and imports no Node module. The port types, the API version and the conformance kit for plugins are in `packages/plugin-api` (`@semspec/plugin-api`). The evidence adapters are plugin packages in `packages/adapters/` (`junit`, `vitest-json`, `jest-json`, `playwright-json`, `node-test` and `go-test-json`). Each of them imports only `plugin-api`. The app is in `packages/app`. It uses React, shadcn/ui on Base UI, Tailwind CSS, React Flow with dagre, and TanStack Table. The command line tool is in `packages/cli`. It imports `core`, `app`, `mcp`, `plugin-api` and the adapter packages, and bundles them. The package `core` takes only types from `plugin-api`. The package `plugin-api` imports no other package. Run `npm run build` to build `plugin-api` first, then `core`, the adapters, the app and the command line tool. The fixtures in `fixtures/` use 2 profiles with different kinds.
