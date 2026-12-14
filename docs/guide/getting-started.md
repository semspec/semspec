---
id: getting-started
kind: guide
title: Getting started
description: Install Semspec and open a graph in the browser.
order: 1
related: [cli, yaml-folder]
documents: [cap-html, req-serve, req-serve-live, req-build-html, req-init]
---
## Install

Semspec is not on npm yet. Install it from GitHub:

```
npm install --save-dev github:semspec/semspec
```

The install builds the tool. The lockfile keeps the commit. It needs Node 22.23.4 or later.

## Start a new graph

```
semspec init [--dir <folder>] [--starter requirements|domain-model]
```

The command writes a starter profile, a graph folder with 1 example node of each kind, and the JSON Schema of each kind into `requirements/` of the folder. The default folder is the current folder. It lists each file that it writes. It writes no file that exists already: it names the file that exists, and it writes nothing.

The starter is a generic requirements graph: product, feature, capability, requirement with acceptance conditions, decision and test checks. The profile has a lifecycle with draft, active and retired, a status for each condition, and the gates `unplaced` and `unresolved-link`. The files pass the check at once:

```
semspec check --graph requirements/graph --profile requirements/profile.yaml
```

Change the names, the colours and the example nodes to fit your project. The schemas let an editor check the YAML files. Each example file names its schema in its first line.

The option `--starter domain-model` writes a workspace with a requirements graph and a domain model with its own view, rules and diagrams. See [Model views](model-views.md).

## First use

```
semspec serve --graph <graph> --profile <profile> [--port 4173] [--host 127.0.0.1] [--exclude <pattern>]...
semspec build --graph <graph> --profile <profile> --out explorer.html [--exclude <pattern>]...
```

- `serve` starts a server on localhost. It reads both inputs again on each page load. It watches the files, and the open page reloads when you save a file. The page keeps the view, scope, selection, layout and filters. See [Live reload](../reference/cli.md#live-reload).
- `build` writes 1 HTML file. The file has the data, the script and the style inline. It opens from disk and makes no network request.
