---
id: gates
kind: guide
title: Gates
description: Block a change that breaks the graph with semspec check, an agent hook, a pre-commit hook and a CI step.
order: 8
related: [cli, profile, specs, rules, diagrams]
documents: [feat-harness, cap-gate, req-gate-check, req-gate-hooks, req-deliverables, req-spec-check, req-coverage-query, req-graph-diff, req-graph-diff-view, req-profile-rules, req-check-baseline, req-event-model]
---
The command `semspec check` reads the graph and the profile with the rules of `build`. It exits with a code that a hook or a CI step can use. The examples on this page are copies for your project. Semspec installs none of them.

## The check command

```
semspec check --graph <graph> --profile <profile> [--exclude <pattern>]... [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
semspec check --workspace <file> [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
```

The command reports 2 kinds of finding:

- A rule error. The profile, the graph, an edge, a vocabulary, a provenance field or a cross link breaks a rule. These are the problems that stop `build`.
- A gate finding. A gap that the profile lists in `gates.fail`.

The graph has no gate finding while it has a rule error, because its model is not reliable.

| Exit code | Meaning |
| --- | --- |
| 0 | No error. |
| 1 | At least 1 error. With `--strict`, a warning counts as an error. |
| 2 | A wrong use of the command, for example a missing option. |

Each finding takes 1 line, `<level> <file or node id>: <message>`. The level is `error` or `warning`. The lines are sorted: errors first, then by file or node id, then by message. A summary line ends the output, for example `check failed: 2 errors, 1 warning`. A message about a graph file names the file. A gate finding names the node id. With `--workspace`, a gate finding names `<graph id>:<node id>`.

`--json` prints 1 line of JSON: `{ "ok", "strict", "errors", "warnings", "findings" }`. Each finding has `level`, `subject` and `message`. A gate finding also has `gate`.

`--changed` limits the gate findings to the nodes of the listed files. A node that a profile makes from an object in another node (a part) belongs to the file of its owner. A rule error always counts. When the list holds the profile file or the workspace file, all gate findings count. `--changed` with no file gives only rule errors.

## Gates in the profile

The key `gates` of the profile lists the gap kinds that fail the check. A gap kind that the profile does not list never fails the check. The default is no gap kind.

```yaml
gates:
  fail: [unplaced, unresolved-link, no-source]
```

| Gap kind | A finding for |
| --- | --- |
| `bad-status` | A node whose own status has the tone `bad`. |
| `no-check` | A part with no check. |
| `no-source` | A node that needs a source and has none. The profile `provenance.source` and the roles `hierarchy` and `linked` decide this. |
| `unplaced` | A node of a kind with `placedUnder` that has no node of that kind above it at any depth. |
| `unresolved-link` | A link that names a node that is not in the graph. Without this gate, the link is a warning. |
| `broken-cross-link` | A cross link that names a node that is not in the other graph of the workspace. |
| `missing-deliverable` | A node that misses a deliverable that the profile key `deliverables` states for its kind. One finding for each missing item. A node in a lifecycle state of the entry `skip` has no finding. See [The profile](../reference/profile.md#deliverables). |
| `outdated-signoff` | A sign-off entry whose fingerprint differs from the fingerprint of its node. One finding for each entry. See [Sign off a node](signoff.md). |
| `no-signoff` | A node of a kind that the profile key `signoff` names, with no sign-off entry. See [Sign off a node](signoff.md). |
| a rule id | A finding of a rule of the profile key `rules`. The rule id is the gate kind. Without this gate, the finding is a warning. See [Rules](rules.md). |
| `bad-step` | A step of an event model that names a node that is not in the graph, or a node whose kind has no lane. See [Diagrams](diagrams.md). |
| `bad-transition` | A state machine in the fields of its owner that breaks a rule of its diagram: an unknown state or group, a state or group with no name, a repeated name, a repeated transition, a transition out of an end state or into the same state, or a state that no creation transition reaches. See [Diagrams](diagrams.md#a-state-machine-in-the-fields-of-its-owner). |

These are the same gaps as the MCP tool `gaps`, except the rule findings, `bad-step` and `bad-transition`, which the MCP tool `validate` and `semspec deliverables` show. `semspec deliverables` lists the missing deliverables, the rule findings, the steps that cannot be drawn and the problems of state machines, with no gate. The MCP tool `validate` reports a `bad-step` or `bad-transition` finding that a proposed node adds as an error when `gates.fail` lists that kind, and as a warning if not. In a workspace, each graph uses the `gates` of its own profile.

## The baseline

A graph that a team moves from another format can have many old gaps. The team fixes them over time and blocks each new gap at once. A baseline file holds the gate findings that the team accepts for now.

```
semspec check --graph <graph> --profile <profile> --write-baseline check-baseline.json
semspec check --graph <graph> --profile <profile> --baseline check-baseline.json
```

`--write-baseline <file>` writes the current gate findings of the whole graph to the file. Commit the file. `--baseline <file>` then fails only on a gate finding that the file does not hold. It lists each finding of the file that is fixed, as `fixed <key>`, and it exits with 0 when no new finding exists. A finding of the file is not an error. A rule error, a warning with `--strict` and any gate finding that is not in the file still fail.

The command never adds a finding to the file without `--write-baseline`. A new write replaces the file with the current findings, so it removes the fixed findings. A write with a rule error in the graph writes nothing, because the graph has no gate findings then. With a rule error, `--baseline` runs no comparison and reports no finding as fixed. A warning is not a baseline finding. `--write-baseline` still reports each warning, and with `--strict` the command then exits with 1. `--baseline` and `--write-baseline` cannot combine.

The file is a JSON object. Each name is a gate kind, and its value is the sorted list of the keys of the findings of that kind:

```json
{
  "unplaced": ["unplaced:story-loose:"],
  "unresolved-link": ["unresolved-link:story-pay:complies>nothing"]
}
```

A key is `<gate kind>:<node id>:<detail 1>:<detail 2>...`. In a workspace it is `<gate kind>:<graph id>:<node id>:<detail 1>...`, so a node id can repeat in 2 graphs. Each part is percent-encoded, so a `:` or a `%` in an id cannot join 2 parts, and 2 different findings never share a key. The details tell apart 2 findings of 1 gate kind on 1 node: the status value of `bad-status`, the edge and the target of `unresolved-link`, the field, the graph and the target of `broken-cross-link`, and the kind of the deliverable and the missing item of `missing-deliverable`. A finding of a rule has 6 details: the edge (kind, source and target), the field, the kind of the violation and the entry or reference that breaks the rule. So 2 bad references in 1 field of 1 node have 2 keys. The details are empty when 1 finding of the kind is possible. A key holds no file name, no line number and no title, so it does not change when files change their order, a node moves to another file, a line shifts or a title changes. A key changes when a node id changes.

With `--changed`, the command reports only the new findings of the changed files. It does not call a finding of another file fixed. `--write-baseline` with `--changed` still writes the findings of the whole graph. With `--json`, each gate finding has a `key`.

## The coverage gate

`semspec coverage --gate <tone>` is a gate for a selection of nodes. It exits with 1 when the selection has a condition whose status value has one of the tones, and it names each such condition. The selection takes the scope and the filters of the explorer, so a gate can cover one capability, one area or one delivery.

```
semspec coverage --graph <graph> --profile <profile> --scope <id> --gate bad
semspec coverage --graph <graph> --profile <profile> --field area=core --status open --gate bad,warn
```

The exit code is 0 when no condition has such a tone, 1 when the gate fails, and 2 for a wrong use of the command. A condition with no status has no tone, so it never fails the gate. Run the command next to `semspec check` in a hook or a CI step. See [Command line](../reference/cli.md#coverage).

## The change report in a pull request

`semspec diff` writes the requirement part of a pull request body from the graph. It compares the graph of the branch with the graph at the base revision. The author pastes the output, or a CI step writes it. A change with no requirement node shows as a 1 line report, so the missing requirement is visible.

```
semspec diff --graph <graph> --profile <profile> --base origin/main
```

The output has a table of the nodes that the change adds, changes and removes, 1 Mermaid diagram for each connected part, and a table of the conditions with their status. Put it under the heading of the requirement graph in the body. Run the command after the tests, so that the status of each condition is the derived status of the fresh evidence. The agent can call the MCP tool `diff` with `base` for the same report. See [Command line](../reference/cli.md#diff).

## The Changes mode of the page

The page can show the change in the graph itself. Start `semspec serve --base origin/main` or write a page with `semspec build --base origin/main`. The header then has a Changes toggle. The toggle is one of 3 colour modes next to the kind colours and the status colours. Only 1 mode is on at a time. Without a base the toggle is off, and its tooltip says why.

In the Changes mode, a node is new, changed, removed or unchanged against the base.

- The Graph, Cards and tree show a new node in green, a changed node in amber and a removed node in red. Each state also has a word. The Table has a Change column. An unchanged node is muted, and the kind colours turn grey. The legend lists the 4 values.
- A removed node comes from the base graph. It has a dashed outline and dashed base edges. You can select it, and the details panel shows its base fields. The page shows removed nodes in the Changes mode only.
- The details panel of a changed node has a Changes section. It lists each changed field with its base value and its new value, and the added, changed and removed conditions.
- The Change filter selects nodes by their change and shows a count for each value. It works with the scope and the other filters.
- A served page offers the branches and the tags of the repository and a field for a revision. A new base reads the change again.
- The page keeps the mode and the base in the browser storage and in the hash, for example `#graph=main&scope=epic-1&base=origin%2Fmain&colour=changes`. A link opens the same view of the change.

## Agent hook

A hook of Claude Code can run the check after each write to the graph folder and report the findings to the agent. Put the settings in `.claude/settings.json` of the project:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/semspec-check.sh" }]
      }
    ]
  }
}
```

The hook reads the tool call as JSON on stdin. This script, `.claude/hooks/semspec-check.sh`, needs `jq`. It ignores files outside the graph folder. On a finding it writes the lines to stderr and exits with code 2, which Claude Code returns to the agent:

```sh
#!/bin/sh
file=$(jq -r '.tool_input.file_path // empty')
case "$file" in
  "$CLAUDE_PROJECT_DIR"/requirements/graph/*) ;;
  *) exit 0 ;;
esac
cd "$CLAUDE_PROJECT_DIR" || exit 0
if ! out=$(semspec check --graph requirements/graph --profile requirements/profile.yaml --changed "$file"); then
  echo "$out" >&2
  exit 2
fi
```

Change the graph folder and the profile path to your own. Make the script executable with `chmod +x`. The test suite of Semspec runs the script. It does not run Claude Code, so check the format of the settings against the current Claude Code hooks documentation before you rely on it.

## Pre-commit hook

A pre-commit hook blocks a commit that breaks the graph. Save this as `.githooks/pre-commit` and make it executable:

```sh
#!/bin/sh
exec semspec check --graph requirements/graph --profile requirements/profile.yaml --changed $(git diff --cached --name-only)
```

Tell git to use the folder:

```
git config core.hooksPath .githooks
```

The check reads the files of the working tree, not the staged content. A file name with a space does not work with this script. The command `semspec` must be in the `PATH` of the hook. With a local install, use `npx semspec` instead.

## CI step

This GitHub Actions workflow checks the graph on each push and pull request. Pin each action to a full commit SHA and write the version in a comment, as this repository does in its own workflow.

```yaml
name: Check
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<full commit SHA> # v4
      - uses: actions/setup-node@<full commit SHA> # v4
        with:
          node-version: 20
      - run: npm ci
      - run: npx semspec check --graph requirements/graph --profile requirements/profile.yaml
```

## Spec check in CI

A document that `semspec spec` fills can go stale when the graph changes. `semspec spec --check` writes nothing. It exits with 1 when a marked section differs from the graph, and it names the file, the line and the section. See [Markdown specs](specs.md).

Add a step after the graph check:

```yaml
      - run: npx semspec spec --graph requirements/graph --profile requirements/profile.yaml docs/requirements.md --check
```

To fix a failed step, run the same command without `--check` and commit the files that it changes. This repository does the same for `docs/reference/requirements.md`.
