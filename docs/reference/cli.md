---
id: cli
kind: reference
title: Command line
description: The commands and options of the semspec command.
order: 1
related: [getting-started, yaml-folder, workspace, export, schemas, mcp, gates, meaning-search, specs]
documents: [req-build-info, req-serve, req-build-html, req-serve-live, req-node-source, cap-validate, req-validate-graph, req-validate-profile, req-mcp-serve, req-search-keyword, req-gate-check, req-context-slice, req-deliverables, req-embed-provider, req-embed-index, req-embed-hybrid, req-spec-markers, req-spec-check, req-spec-default, req-coverage-query, req-plugin-packages, req-graph-diff, req-check-baseline, req-init, req-signoff-check, req-signoff-commit]
---
## Commands

```
semspec serve --graph <graph> --profile <profile> [--port 4173] [--host 127.0.0.1] [--exclude <pattern>]... [--base <revision>]
semspec build --graph <graph> --profile <profile> --out explorer.html [--exclude <pattern>]... [--base <revision>] [--sources]
semspec serve --workspace <file> [--port 4173] [--host 127.0.0.1] [--base <revision>]
semspec build --workspace <file> --out workspace.html [--base <revision>] [--sources]
semspec mcp --graph <graph> --profile <profile> [--exclude <pattern>]...
semspec mcp --workspace <file>
semspec search --graph <graph> --profile <profile> "<query>" [--kind <kind>]... [--scope <id>] [--limit <n>] [--mode keyword|hybrid|vector] [--json] [--exclude <pattern>]...
semspec search --workspace <file> "<query>" [--in <graph>] [--kind <kind>]... [--scope <id>] [--limit <n>] [--mode keyword|hybrid|vector] [--json]
semspec index --graph <graph> --profile <profile> [--exclude <pattern>]...
semspec index --workspace <file>
semspec eval-search [--set <file>] [--workspace <file> | --graph <graph> --profile <profile>] [--mode keyword|hybrid|vector]
semspec slice --graph <graph> --profile <profile> <id> [--depth <n>] [--budget <n>] [--json] [--exclude <pattern>]...
semspec slice --workspace <file> <id> [--in <graph>] [--depth <n>] [--budget <n>] [--json]
semspec coverage --graph <graph> --profile <profile> [--scope <id>] [--kind <kind>]... [--lifecycle <state>]... [--delivery <value>]... [--status <value>]... [--marker <value>]... [--field <name>=<value>]... [--group <kind|field>] [--list <status|no-status|no-check|differ|stale>]... [--status-source authored|derived] [--limit <n>] [--gate <tone>]... [--json] [--exclude <pattern>]...
semspec coverage --workspace <file> [--in <graph>] [same options]
semspec diff --graph <graph> --profile <profile> (--base <revision> | --base-graph <path>) [--json] [--exclude <pattern>]...
semspec diff --workspace <file> [--in <graph>] (--base <revision> | --base-graph <path>) [--json]
semspec deliverables --graph <graph> --profile <profile> [--scope <id>] [--kind <kind>]... [--json]
semspec deliverables --workspace <file> [--in <graph>] [--scope <id>] [--kind <kind>]... [--json]
semspec spec --graph <graph> --profile <profile> <template.md>... [--check] [--json] [--exclude <pattern>]...
semspec spec --workspace <file> --out <dir> [--roots <kind,...>] [--glossary <graph id>] [--check] [--json]
semspec check --graph <graph> --profile <profile> [--exclude <pattern>]... [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
semspec check --workspace <file> [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
semspec signoff --graph <graph> --profile <profile> (--commit | --patch [--out <file>] | --list) [--exclude <pattern>]...
semspec signoff --workspace <file> (--commit | --patch [--out <file>] | --list)
semspec init [--dir <folder>] [--starter requirements|domain-model]
semspec schema --profile <profile> --out <dir>
semspec export --graph <graph> --profile <profile> --format turtle|jsonld|shacl|cypher --out <file> [--annotations annotation|reified]
semspec export --workspace <file> --format turtle|jsonld|shacl|cypher --out <file> [--annotations annotation|reified]
semspec plugins --profile <profile> [--json]
semspec --version
semspec version --json
```

- `serve` starts a server on localhost. It reads both inputs again on each page load. It also watches the files and reloads the open pages. See [Live reload](#live-reload).
- `build` writes 1 HTML file. The file has the data, the script and the style inline. It opens from disk and makes no network request. The option `--sources` puts the text of the source files into the file. See [The Source section](#the-source-section).
- `--base <revision>` sets the base of the Changes mode of the page. It is a git revision of the repository of the graph. With a workspace, each graph is compared with the base. `build --base` embeds the change of each node, so the page shows the base and has no choice of a base. `serve --base` computes the change on each page request. A served page also lists the branches and the tags of the repository (`GET /api/refs`), takes a revision in a field, and reads the change of a new base (`GET /api/diff?base=<revision>`). A request of the page with `?base=<revision>` sets the base for that page. A base that starts with `-` or holds a control character is refused. A command with a base that git cannot read stops with a message. See [The Changes mode of the page](../guide/gates.md#the-changes-mode-of-the-page).
- The page has a Light, Dark and System switch in the header. It keeps the choice in the browser storage of the viewer.
- `mcp` serves the graph or the workspace to an AI agent over the Model Context Protocol on stdio. See [MCP server](mcp.md).
- `check` validates the inputs and the gates of the profile, and exits with a code for a hook or a CI step. See below.
- `search` ranks the nodes for the query and prints the hits. See below.
- `index` embeds the nodes with the model of `search.embeddings` and writes the index files. See below.
- `eval-search` prints recall at 5 and MRR of the keyword and the hybrid search. See below.
- `slice` prints the brief for a task on 1 node. See below.
- `deliverables` lists the nodes that miss a deliverable of the profile. See below.
- `coverage` reports the status of the conditions in a selection. See below.
- `diff` reports the nodes and conditions that the graph adds, changes or removes against a base version, with a Mermaid diagram. See below.
- `spec` fills the marked sections of Markdown templates from the graph, or writes default documents. See below.
- `signoff` commits the pending decisions of a review as 1 signed git commit, writes them as a patch, or lists them. See below.
- `plugins` lists the plugins that the profile names. See below.
- `init` writes a starter profile, a graph folder and the schemas. See [Init](#init).
- `schema` writes 1 JSON Schema for each kind of the profile. See [The schemas of the kinds](schemas.md).
- `export` writes the graph for other tools. See [Export](export.md).
- `semspec --version` (or `-v`) prints `semspec <version> (<commit>)`, with ` dirty` after the commit when the tree was dirty at build time. `semspec version --json` prints `{ "name", "version", "commit", "dirty" }`. The page has the same text in `<meta name="generator">`.

`<graph>` is a JSON file, a YAML file or a folder of YAML files. `<profile>` is a JSON file or a YAML file (`.yaml` or `.yml`).

`--exclude` skips paths of a graph folder. It can repeat. See [The YAML folder](../guide/yaml-folder.md).

`--workspace` reads a workspace file instead of `--graph` and `--profile`. See [Workspace](../guide/workspace.md). It cannot combine with `--graph`, `--profile` or `--exclude`.

## Live reload

`serve` watches the graph folders and files, the profiles, the vocabulary files and the workspace file. When 1 of them changes, `serve` sends 1 event to each open page, and the page reloads. Several changes within 100 ms give 1 reload.

On some platforms, a change of the set of watches can lose an event. So `serve` keeps that set stable. A new node file in a watched folder changes no watch. A node whose origin file lies outside the graph folder adds a watch when the node appears, and a folder that a restage replaces gets a new watch. A save in the short moment after a new watch can give no event.

- After the reload, the page shows the same view, scope, selection, layout and filters. A selected node that no longer exists is dropped. See [What the page remembers](../guide/state.md).
- When the new files are not valid, `serve` keeps the last valid data. The page shows the error with the name of the file. The next valid save removes the error. A page that you open while the files are not valid shows the last valid data and the error.
- The page uses Server-Sent Events on the path `/events` of `serve`. A page that `build` writes, or that you open from a file, has no event channel and makes no network request.
- `serve` sends the event `reload` and the event `invalid`. The data of `invalid` is `{ "message": "<error>" }`.
- `serve` also watches the decision log of each graph with the profile key `decisions`. A new request of an agent reloads the open pages.
- `serve` offers the decision dashboard and its endpoints, `GET /api/decisions` and `POST /api/decisions/answer`. Each request to a path under `/api/` must have the `Host` of the server and no foreign `Origin`. The answer also needs the token of the server run. A page that `build` writes has no dashboard. See [Decisions on the go](../guide/decisions.md#dashboard).

## The Source section

The details panel of a node that comes from a file has a Source section. It shows the path of the file. The button Show the text loads the whole text of the file. A file with several nodes shows the whole file.

- The path is relative to the workspace file, or to the profile in the single-graph form.
- The profile key `source.origin` names a field of the node that holds the path of the file the node was copied from. When the field has a value, the Source section shows that file. See [The profile](profile.md).
- `serve` gives the text when the section opens, on `GET /source?graph=<graph id>&node=<node id>`. The graph id of the single-graph form is `main`. The page data holds the path only.
- `serve` returns the text only when the file is the source of a node and lies inside the source root. The source root is the key `sourceRoot` of the workspace file, or else the folder of the workspace file, or the folder of the profile in the single-graph form. `serve` resolves symbolic links before it checks the root. A path that leaves the root gives no text and the answer 404. No other file is ever served.
- `build` writes the paths only. The option `--sources` puts the texts of the files inside the source root into the page. The paths in the page are relative.

`serve`, `build` and `mcp` check both inputs first and stop with a message when an input is not valid. A message about a YAML node names its file. `mcp` writes the message to stderr and exits with code 1.

## Check

`semspec check` reads the graph, or all graphs of a workspace, with the rules of `build`. It also fails on the gaps that the profile key `gates.fail` lists. A gap kind is a built-in gate kind (such as `bad-step` or `bad-transition`) or the id of a rule of the profile key `rules`. A finding of a rule that `gates.fail` does not list is a warning. See [Gates](../guide/gates.md) for the gap kinds, the hooks and a CI example, and [Rules](../guide/rules.md) for the rules.

| Option | Meaning |
| --- | --- |
| `--exclude <pattern>` | As for `build`. The option can repeat. |
| `--changed <file>...` | Keep only the gate findings of the nodes in these files. A rule error always counts. The option takes all values up to the next option, and can take none. |
| `--json` | Print the findings as 1 line of JSON. |
| `--strict` | A warning also fails the check. |
| `--baseline <file>` | Fail only on a gate finding that the baseline file does not hold. List the findings of the file that are fixed. The command never changes the file. |
| `--write-baseline <file>` | Write the gate findings of the whole graph to the file, and drop the findings that are fixed. `--changed` does not limit the file. The command writes nothing when the graph has a rule error. A warning is not a baseline finding: the command still reports it, and with `--strict` it exits with 1. It cannot combine with `--baseline`. |

Each finding takes 1 line, `<level> <file or node id>: <message>`, sorted, and a summary line ends the output. The exit code is 0 when the check finds no error, 1 when it finds an error, and 2 for a wrong use of the command.

The gate kinds of `gates.fail` are `bad-status`, `no-check`, `no-source`, `unplaced`, `unresolved-link`, `broken-cross-link`, `missing-deliverable`, `outdated-signoff` and `no-signoff`. A profile with the key `signoff` also gets a check of the commit of each sign-off entry. An entry whose commit has no valid signature of its person is an error. An entry that is not committed yet, and a repository that cannot verify signatures, are warnings. See [Sign off a node](../guide/signoff.md).

With `--baseline`, the summary line follows a line `baseline <file>: <n> known findings skipped, <m> findings fixed.` and 1 line `fixed <key>` for each fixed finding. A gate finding in the baseline is not an error. When the graph has a rule error, there is no comparison and no finding is fixed. `--json` adds `baseline: { file, known, fixed }`, and each gate finding has a `key`. A missing or wrong baseline file stops the command with exit code 1. See [Gates](../guide/gates.md#the-baseline) for the file and the key of a finding.

## Signoff

`semspec signoff` works on the decisions that a person took in the review of `serve`. It makes no decision. Only `serve` takes a decision, from a page on the same machine. See [Sign off a node](../guide/signoff.md#the-review-in-serve).

| Option | Meaning |
| --- | --- |
| `--commit` | Make 1 signed git commit of the pending decisions. The commit holds the entries and no other change of the working tree. |
| `--patch` | Print the pending decisions as a patch against HEAD. `git apply --cached` applies the patch to a clean node file. |
| `--out <file>` | With `--patch`: write the patch to the file. Without it, the command prints the patch. |
| `--list` | List the pending decisions. |
| `--exclude <pattern>` | As for `build`. The option can repeat. |

Use exactly 1 of `--commit`, `--patch` and `--list`. The commit uses the git identity and the signing setup of the repository. A failed commit keeps the pending decisions, changes no file and prints the error of git. The exit code is 0 for success, 1 for a failure and 2 for a wrong use of the command.

## Init

`semspec init [--dir <folder>] [--starter requirements|domain-model]` writes a starter into the folder `--dir`. The default is the current folder. The option `--starter` picks the starter. The default is `requirements`.

| File | Content |
| --- | --- |
| `requirements/profile.yaml` | The starter profile of a requirements graph. |
| `requirements/graph/<kind>/<id>.yaml` | 1 example node for each kind of the profile that has files: a product, a feature, a capability, a requirement and a decision. The requirement holds acceptance conditions, and each condition holds its tests. |
| `requirements/schemas/<kind>.schema.json` | The JSON Schema of each kind, as `semspec schema` writes it. |

The starter `domain-model` writes the example `examples/domain-model` instead: `workspace.yaml`, the profile and the graph folder of the requirements in `requirements/`, the profile and the graph folder of the domain model in `model/`, and the schemas of both profiles in the folders `schemas` next to the profiles. The files pass `semspec check --workspace workspace.yaml --strict` at once. See [Model views](../guide/model-views.md).

The command lists each file that it writes. It writes no file that exists already: it stops, names each file that exists, and writes nothing. The files pass `semspec check` at once. The command exits with 0, with 1 when a file exists or cannot be written, and with 2 for a wrong use. See [Getting started](../guide/getting-started.md#start-a-new-graph).

## Plugins

`semspec plugins --profile <profile>` lists the plugins that the key `evidence` of the profile names, once each, in the order of the profile. A plugin is an npm package that reads one report format. See [Plugins](../guide/plugins.md).

| Option | Meaning |
| --- | --- |
| `--profile <profile>` | The profile. It is required. Semspec looks for the plugins in the packages that the project has installed, from the folder of the profile. |
| `--json` | Print `{ "plugins": [...] }` as 1 line of JSON. |

Each line of the text output has the name from the profile, the package with its version, the port, the plugin API version, the report extensions and the source. The source is `project` for an installed package, `bundled` for a first-party adapter inside Semspec and `file` for a local module. A plugin that does not resolve shows `NOT RESOLVED` and the error. In JSON, it has the fields `error` and `tried` (the packages that Semspec tried). The exit code is 0 when every plugin resolves, and 1 when a plugin does not resolve or the profile is not valid. The command never installs a plugin.

## Deliverables

`semspec deliverables` lists the nodes that miss a deliverable of the profile key `deliverables`. See [The profile](profile.md#deliverables).

```
semspec deliverables --graph <graph> --profile <profile> [--scope <id>] [--kind <kind>]... [--json] [--exclude <pattern>]...
semspec deliverables --workspace <file> [--in <graph>] [--scope <id>] [--kind <kind>]... [--json]
```

| Option | Meaning |
| --- | --- |
| `--scope <id>` | Keep only the node and the nodes in its scope. |
| `--kind <kind>` | Keep only nodes of this kind. The option can repeat. A comma separates several kinds. |
| `--in <graph>` | With `--workspace`: report 1 graph. The default is all graphs. With `--scope`, the default is the first graph. |
| `--json` | Print `{ "nodes", "findings" }` as 1 line of JSON. A finding has `graph`, `node`, `kind`, `title`, `deliverable`, `item` and `message`. When a rule of the profile has a finding for the nodes of the report, the line also has `rules`: a list of findings with `graph`, `rule`, `node`, `message` and the optional `edge` and `field`. When a step of an event model cannot be drawn, the line also has `steps`: a list of findings with `graph`, `node`, `diagram`, `step`, `problem`, `target` and `message`. |
| `--exclude <pattern>` | As for `build`. |

Each finding takes 1 line, `<node id>: <message>`. A workspace finding has the graph id before the node id. The findings of the rules of the profile follow, in the same form, and the line `<n> finding(s) of rules.` follows them. The steps of event models that cannot be drawn follow in the same form, with the line `<n> step(s) of event models that cannot be drawn.` The problems of state machines in the fields of their owners follow in the same form, with the line `<n> problem(s) of state machines in the fields of their owners.` A summary line ends the output. The command exits with 0, or with 1 and a message on stderr when an input or an option is not valid. A missing deliverable does not change the exit code. To fail on it, list `missing-deliverable` in `gates.fail` and run `semspec check`.

## Slice

`semspec slice` prints the brief for a task on 1 node: the node, its path to the root, its parts and checks, its linked nodes, its cross links with their definitions, the definitions of its coded values, its gaps, its missing deliverables and the nodes below it. The content and the budget rules are those of the MCP tool `slice`. See [MCP server](mcp.md).

| Option | Meaning |
| --- | --- |
| `<id>` | Required. The node id. |
| `--in <graph>` | With `--workspace`: the graph of the node. The default is the first graph. |
| `--depth <n>` | The levels of nodes below the node, from 1 to 5. The default is 1. |
| `--budget <n>` | The approximate size of the text in characters. The default is 6000. |
| `--json` | Print the slice as 1 line of JSON in place of Markdown. |
| `--exclude <pattern>` | As for `build`. |

The command exits with 0, or with 1 and a message on stderr when the node, the graph or an option is not valid.

```
semspec slice --graph requirements/graph --profile requirements/profile.yaml req-mcp-check-tools
```

## Coverage

`semspec coverage` reports the status of the conditions in a selection of nodes. A condition is a node of a kind in the `parts` of the profile. The inputs, the answer and the rules are those of the MCP tool `coverage`. See [MCP server](mcp.md#coverage).

| Option | Meaning |
| --- | --- |
| `--in <graph>` | With `--workspace`: report 1 graph. The default is all graphs. |
| `--scope <id>` | Keep only the node and the nodes in its scope. With several graphs, it needs `--in`. |
| `--kind <kind>` | Filter by kind. The option can repeat. A comma separates several values. |
| `--lifecycle <state>` | Filter by lifecycle state. Repeat or comma as above. |
| `--delivery <value>` | Filter by delivery. Repeat or comma as above. |
| `--status <value>` | Filter by status value. Repeat or comma as above. |
| `--marker <value>` | Filter by provenance marker. Repeat or comma as above. |
| `--field <name>=<value>` | Filter by a field filter of the profile, for example `--field area=core,cli`. The option can repeat for other fields. |
| `--group <kind or field>` | Give 1 row of counts for each node of a hierarchy kind or each value of a field. |
| `--list <value>` | List the conditions with this status value, `no-status`, `no-check`, `differ` or `stale`. Repeat or comma as above. |
| `--status-source <source>` | `authored` or `derived`. The status that the filters, the groups, the counts and the gate use. The default is the derived status when the profile derives a status from evidence. |
| `--limit <n>` | The most conditions in the list. The default is 50. |
| `--gate <tone>` | Fail when a condition has a status with this tone: `good`, `warn` or `bad`. Repeat or comma as above. |
| `--json` | Print the answer as 1 line of JSON in place of Markdown. |
| `--exclude <pattern>` | As for `build`. |

The command exits with 0. With `--gate`, it exits with 1 when the selection has a condition whose status has one of the tones, and it names each such condition. It exits with 2 and a message on stderr when an input or an option is not valid. See [Gates](../guide/gates.md#the-coverage-gate).

```
semspec coverage --graph requirements/graph --profile requirements/profile.yaml --group capability
semspec coverage --graph requirements/graph --profile requirements/profile.yaml --field area=core --list open --limit 10
```

## Diff

`semspec diff` compares the current graph with the graph of a base version. It prints the nodes that the change adds, changes and removes, a Mermaid diagram of the affected part of the graph, and a table of the conditions with their status. The output is Markdown for the body of a pull request. The MCP tool `diff` gives the same answer. See [MCP server](mcp.md#diff).

| Option | Meaning |
| --- | --- |
| `--base <revision>` | The base is a git revision of the repository of the graph, for example `origin/main`. The command reads the graph folder or the graph file at that revision with `git ls-tree` and `git show`, with the same profile and the same `--exclude` patterns. It writes no file. |
| `--base-graph <path>` | The base is a second graph, a file or a folder. Give `--base` or `--base-graph`, not both. |
| `--in <graph>` | With `--workspace`: report 1 graph. The default is all graphs, each under a heading with its label. `--base-graph` needs `--in`. |
| `--json` | Print the answer as 1 line of JSON in place of Markdown. |
| `--exclude <pattern>` | As for `build`. It applies to the current graph and to the base. |

The report has these parts:

1. A table of the added, changed and removed nodes. A change of a field, a link or a check of a node counts as a change of the node.
2. One Mermaid flowchart for each connected part of the affected subgraph. The subgraph holds the added, changed and removed nodes, their direct neighbours and the edges among them. A condition and a check are never boxes. A removed node comes from the base graph.
3. A table of the added and changed conditions, with owner, condition id, text as written, checks and status. With evidence, the status is the derived status with the outcome and the stale flag. Without evidence, it is the authored status. A table of the removed conditions follows.

When the change adds, changes and removes no node, the report is 1 line, with no diagram and no table.

The diagram follows the convention of `.github/pull_request_template.md`. A box has a short key and a line `%% key: node-id`. Its label is the label of its kind, a colon and the title. A profile can turn the label of a kind off with `diagramPrefix: false`. The shape of a box comes from `shape` of its kind, with the default parallelogram for the role `linked` and box for the other roles. See [The profile](profile.md). The classes `new`, `changed` and `removed` are the only colours. An edge has the name of its relation. A row has at most 4 boxes.

The command exits with 0, with 1 when a revision or an input is not valid, and with 2 for a wrong use. A warning on stderr says when the graph does not exist at the revision. The base is then an empty graph. See [Gates](../guide/gates.md#the-change-report-in-a-pull-request).

```
semspec diff --graph requirements/graph --profile requirements/profile.yaml --base origin/main
semspec diff --workspace semspec.workspace.yaml --in product --base v1.2.0 --json
```

## Spec

`semspec spec` writes Markdown specification documents from the graph. The author owns the document, and Semspec owns its marked sections. See [Markdown specs](../guide/specs.md) for the markers, the options and the shapes.

| Option | Meaning |
| --- | --- |
| `<template.md>...` | Template files. The command fills their marked sections and rewrites each file in place. A file that has no change stays as it is. |
| `--out <dir>` | Write default documents into the folder, in place of template files. A file that exists keeps its text, and only its marked sections change. |
| `--roots <kind,...>` | With `--out`: the kinds of the root nodes. The default is `spec.roots` of the profile. Each node of these kinds gets a document with a tree section and a traceability section. |
| `--glossary <graph id>` | With `--out`: also write a glossary document for this graph. |
| `--check` | Write nothing. Exit with 1 and name the file, the line and the section when a section is stale or an author changed it. Exit with 0 when all sections match the graph. |
| `--json` | Print `{ "ok", "findings", "written", "sections" }` as 1 line of JSON. A finding has `code` (`error` or `stale`), `file`, `line`, `section` and `message`. |
| `--exclude <pattern>` | As for `build`. |

The command exits with 0, with 1 when a section is stale (with `--check`), when a template has an error or when a file cannot be read, and with 2 when the options are wrong. An error names the file and the line, as `docs/spec.md:12: Unknown option "colour".`. When one section has an error, the command writes no file.

```
semspec spec --graph requirements/graph --profile requirements/profile.yaml docs/requirements.md
semspec spec --graph requirements/graph --profile requirements/profile.yaml docs/requirements.md --check
```

## Search

`semspec search` finds nodes by words. The words that are not an option make the query. The ranking and the synonyms are those of the MCP tool `search`. See [MCP server](mcp.md).

| Option | Meaning |
| --- | --- |
| `--kind <kind>` | Keep only nodes of this kind. The option can repeat. A comma separates several kinds. |
| `--scope <id>` | Keep only nodes in the scope of this node. |
| `--in <graph>` | With `--workspace`: search 1 graph. The default is all graphs. |
| `--limit <n>` | The most hits. The default is 50. |
| `--mode <mode>` | `keyword`, `hybrid` or `vector`. The default is `hybrid` when the graph has an index of vectors, and `keyword` when it has none. See [Meaning search](../guide/meaning-search.md). |
| `--json` | Print the result as 1 line of JSON, as the MCP tool does, with `omitted` in place of `truncated`. |

Each hit takes 2 lines: the rank, the id, the kind, the title, the parent and the status, then the snippet with the matched words in `**`. A workspace hit has the graph id before the node id. A line at the end gives the count of hits that the limit cuts. A query with no match prints `No node matches "<query>".` and exits with code 0. A wrong option or an unknown kind writes a message to stderr and exits with code 1.

When the model of the meaning search does not answer, the search uses keywords only. The text output then ends with a line `note: <reason>`, and the JSON has a `notes` list.

## Index

`semspec index` embeds the text of each node with the model that `search.embeddings` names, and writes one index file for each graph. It needs the setting in the workspace file or in the profile. Without a setting, it prints a message and exits with code 1. A rerun embeds only the new nodes and the nodes whose text changed, and drops the removed nodes. A change of the model, `dimensions` or a prefix embeds all nodes again. Each line of the output gives the graph id, the counts of embedded, kept and removed nodes, and the path of the index file. See [Meaning search](../guide/meaning-search.md).

## Eval-search

`semspec eval-search` runs a set of questions and prints recall at 5 and the mean reciprocal rank (MRR). With no `--mode`, it prints the `keyword` line and the `hybrid` line. It uses the model of the configuration, so run `semspec index` first. The npm script `npm run eval:search -- <options>` runs it in this repository.

| Option | Meaning |
| --- | --- |
| `--set <file>` | A YAML file with `questions`, each with `q` and the `expect` node ids. The default is `requirements/search-eval.yaml`. |
| `--workspace <file>`, or `--graph <file>` and `--profile <file>` | The graphs to search. The default is the graphs that the set names. |
| `--mode <mode>` | Run 1 mode only. |

## Opt-ins for the meaning search

`search`, `index`, `eval-search` and `mcp` accept these flags with no value. `--allow-command` lets a `command` provider run. `--allow-remote` lets Semspec send node texts to an endpoint that is not a loopback address. The environment variables `SEMSPEC_ALLOW_COMMAND=1` and `SEMSPEC_ALLOW_REMOTE=1` do the same. A file in the repository cannot give them, so a cloned repository cannot run a command or send text to a remote host by itself. Without the opt-in, `search` uses keywords only with a note, and `index` and `eval-search` exit with code 1. See [Meaning search](../guide/meaning-search.md).
