---
id: decisions
kind: guide
title: Decisions on the go
description: Let an agent ask for a decision through the MCP server and go on, route each decision by rules, and keep each answer as a node of the graph.
order: 18
related: [mcp, profile, provenance, agent-context]
documents: [cap-decisions, req-decision-request, req-decision-routing, req-decision-record]
---
An agent that builds software often needs a decision. Without Semspec it stops and waits. The question and the answer stay in a chat.

With the key `decisions` in the profile, the agent asks through the MCP tool `decide` and goes on with other work. The profile states which decisions the agent takes itself and which need a person. Each answer becomes a decision node of the graph.

## Turn it on

Add the key `decisions` to the profile. The profile also needs a kind for the decision nodes and a link field.

```yaml
kinds:
  - { id: decision, label: Decision, plural: decisions, prefix: dec-, role: linked, color: { light: "#495057", dark: "#adb5bd" } }
edges:
  governs: { labels: [Governs, Governed by] }
links: [governs]
decisions:
  kind: decision
  log: decisions/log.jsonl
  folder: decisions
  links: governs
  fields:
    choice: picked
    reason: why
  routing:
    - match: { kind: naming }
      to: agent
    - match: { field: { name: area, value: billing } }
      to: { person: Dana }
    - match: { node: epic-checkout, lifecycle: draft }
      to: { role: lead }
  marker: { agent: by-agent, person: by-person }
```

| Key | Meaning |
| --- | --- |
| `kind` | The kind of the decision nodes. It must be a kind of the profile. Use the role `linked`. |
| `log` | The path of the event log, relative to the folder of the profile file. |
| `folder` | The folder of the node files, relative to the graph folder. |
| `links` | The link field of a decision node. It names the nodes that the decision concerns. It must be one of the `links` of the profile. |
| `fields` | The names of the node fields that an answer writes. Optional. |
| `routing` | The rules that route a decision. Optional. |
| `marker` | The codes of the provenance marker for a decision that an agent took and for one that a person took. Optional. It needs `provenance.marker`. |

A path in `log` or `folder` stays inside its root. A path with `..` or an absolute path is an error.

The command `semspec mcp` serves the tools. A graph must be a folder, because each answer is a node file. A profile with no key `decisions` has no decision tools. The tools answer with an error that says how to turn them on.

## Ask for a decision

The tool `decide` records a decision and returns at once.

```json
{
  "agent": "builder-1",
  "question": "How do we write the labels of the badges?",
  "options": [
    { "id": "short", "label": "Short labels" },
    { "id": "long", "label": "Long labels", "description": "Full words" }
  ],
  "recommended": { "option": "short", "reason": "Short labels fit the narrow table." },
  "concerns": ["story-badges"],
  "kind": "naming",
  "blocking": true,
  "meanwhile": "Build the table with the old labels."
}
```

The answer of a decision that waits for a person:

```json
{"graph":"graph","id":"dec-how-do-we-write-the-labels-of-the-badges-5b0c1d2e","status":"open","route":{"to":"person","name":"Dana","rule":2},"joined":false}
```

- `status` is `open` or `answered`.
- `route` says who takes the decision. `to` is `agent`, `person` or `role`. `name` is the person or the role. `rule` is the position of the rule that matched. A decision that no rule matched has no `rule`.
- `joined` is true when the request joined a decision that was already open.

A request needs the `question`, 2 or more `options` with different ids, the `recommended` option with its `reason`, and `blocking`. A decision that blocks the work also needs `meanwhile`, which says what the agent does until the answer comes. Each node id in `concerns` must exist in the graph.

The id of a decision has no random part. It is the prefix of the decision kind, a slug of the question and a short hash of the question and the sorted node ids. Case and extra spaces in the question do not change the id. A second request with the same question about the same nodes joins the open decision. A request for a decision that is answered returns the answer and records nothing.

## Route a decision

A rule has `match` and `to`. The first rule that matches a decision routes it. `match` can have these parts, and all parts of 1 `match` must hold.

| Part | The rule matches when |
| --- | --- |
| `kind` | The request states this kind of decision. |
| `field` | A node that the decision concerns has the `value` in the field `name`, as text or in a list. |
| `node` | The decision concerns this node, or a node below it in the hierarchy. |
| `lifecycle` | Every node that the decision concerns is in this lifecycle state. |

`to` is `agent`, `{ person: <name> }` or `{ role: <name> }`.

- A decision that a rule routes to `agent` is answered at once with the recommended option and its reason. The answer is recorded as taken by the agent. People see it in the history.
- A decision that no rule matches goes to a person. A new kind of decision is never taken in silence.

## Read the answer

The tool `decisions` reads decisions. With `id`, it returns 1 decision with its options, route, answer and the answers that it replaced.

```json
{"id":"dec-how-do-we-write-the-labels-of-the-badges-5b0c1d2e"}
```

Without `id`, it lists decisions, newest first. The filters are `agent` (an agent that asked), `status` and `graph`. It uses `limit` and `truncated` like the other tools. The list covers all graphs that have the key `decisions`.

```json
{"total":1,"decisions":[{"graph":"graph","id":"dec-how-do-we-write-the-labels-of-the-badges-5b0c1d2e","status":"answered","question":"How do we write the labels of the badges?","kind":"naming","concerns":["story-badges"],"askedBy":["builder-1"],"route":{"to":"agent","rule":1},"answer":{"by":{"type":"agent","name":"builder-1"},"choice":"short","reason":"Short labels fit the narrow table.","time":"2026-03-02T10:00:00.000Z"}}]}
```

`answer.by.type` says who took the decision: `agent` or `person`. A person can replace the answer of an agent. The earlier answer then stays in the `history` of the decision.

## Where the data lives

- The event log is a JSON Lines file at `log`. Each line is 1 event: `asked`, `joined`, `routed` or `answered`. Semspec only appends to it.
- Each answered decision is 1 YAML file at `<graph folder>/<folder>/<id>.yaml`. A later answer rewrites the file.

The node has the id, the kind, the title (the question), the options, the choice, the reason, who took it, when, the agent that asked, and the link field with the ids of the nodes it concerns. The names of these fields come from `fields`. The defaults are `options`, `choice`, `reason`, `takenBy`, `by`, `at`, `askedBy` and `decisionKind`. The `choice` holds the id of the chosen option, or the answer as text.

When the profile has the key `provenance`, the node also has the provenance fields:

- The marker is the code from `marker` for an agent or for a person.
- The source is the log path with the decision id, or the first concerned node of the source kind when `provenance.source.kind` is set.
- The date is the day of the answer. The agent is the name of who took the decision. The note is the reason.

The node then passes the gate `no-source` of `semspec check`. With a source kind, a decision that concerns no node of that kind has no source.

Two graphs of a workspace must not share a log. Give each graph its own profile file or its own `log` path.

A change to a log or a node file shows in the explorer after a reload. `semspec serve` already watches the graph folder.
