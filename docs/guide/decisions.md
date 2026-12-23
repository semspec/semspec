---
id: decisions
kind: guide
title: Decisions on the go
description: Let an agent ask for a decision through the MCP server and go on, route each decision by rules, and keep each answer as a node of the graph.
order: 18
related: [mcp, profile, provenance, agent-context]
documents: [cap-decisions, req-decision-request, req-decision-routing, req-decision-record, req-decision-dashboard]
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
| `field` | A node that the decision concerns has the `value` in the field `name`, as text or in a list. The rule reads the node as its graph file holds it, so `name` can be the id key or the kind key of the graph files. |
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

Without `id`, it lists decisions of all graphs, newest first by the time of the request. Decisions with the same time keep the order of the graphs, and the later request comes first. The tool sorts the list before it applies `limit`. The filters are `agent` (an agent that asked), `status` and `graph`. It uses `limit` and `truncated` like the other tools. The list covers all graphs that have the key `decisions`.

```json
{"total":1,"decisions":[{"graph":"graph","id":"dec-how-do-we-write-the-labels-of-the-badges-5b0c1d2e","status":"answered","question":"How do we write the labels of the badges?","kind":"naming","concerns":["story-badges"],"askedBy":["builder-1"],"route":{"to":"agent","rule":1},"answer":{"by":{"type":"agent","name":"builder-1"},"choice":"short","reason":"Short labels fit the narrow table.","time":"2026-03-02T10:00:00.000Z"}}]}
```

Two graphs can hold the same decision id, for example when both ask the same question about the same node ids. A read by `id` with no `graph` then answers with an error that names the graphs. Give `graph` to pick one.

`answer.by.type` says who took the decision: `agent` or `person`. A person can replace the answer of an agent. The earlier answer then stays in the `history` of the decision.

## Dashboard

A person answers the open decisions of all projects in the page that `semspec serve` sends.

- A graph of a workspace shows its decisions when its profile has the key `decisions`. A single graph (`--graph` and `--profile`) is a workspace with 1 graph.
- The header has the entry Decisions. It shows the count of the open decisions and the count of the blocking ones. It shows only when at least 1 graph has decisions. The entry opens the dashboard in place of the explorer. The button Back to the explorer returns. A reload of the page keeps the dashboard open.
- The tab Open lists the open decisions of all graphs. Blocking decisions come first, then the newest. Filters pick the project, the kind of decision and the agent.
- Each card shows the question, the project, the kind, the agents that asked, the time and the route. A blocking decision shows the text for `meanwhile`.
- Each card lists the nodes that the decision concerns, with the kind, the title, the statement and the status. The words come from the profile of the graph of the decision. A node that the graph no longer has shows as missing. The title opens the node in the first view of its graph. When the workspace has no view of that graph, the node shows as not reachable and has no link.
- To answer, the person picks an option, or writes another answer and a reason. The recommended option shows with its reason. The button Answer stays off until the answer is valid. The answer reaches the agent through the tool `decisions`, and the graph gets the decision node.
- The tab History lists the answered decisions, the newest answer first, with who took each one, when, the choice and the reason. The action Decide as a person on a decision of an agent replaces the answer. The earlier answers show under the card.
- On a phone the dashboard has 1 column, and each control has the size of a touch target.

Updates reach the open page. A new request in the log reloads the page like any other change of a file. The text that a person typed in a card stays in the session storage of the browser, so a reload does not lose it.

### Who answers

The server decides the name of the person. The page never sends a name. The dashboard shows "Answers are recorded as <name>". The name is the first one of these:

1. The option `person` of the server function (tests use it).
2. The result of `git config user.name`, run in the folder of the profile. For a workspace, it is the folder of the profile of the first graph.
3. The user name of the operating system.

### Safety

`serve` binds to a local address, but any web page that the person has open can send a request to it. So the endpoint that takes an answer, `POST /api/decisions/answer`, refuses with the status 403, and writes nothing, in these cases:

- The `Host` header is not the host and the port that the server listens on. A server on a loopback address also answers to `localhost`, `127.0.0.1` and `[::1]`. A server on a wildcard address (`0.0.0.0`) answers to any IP address, so a phone can reach it by the address of the computer.
- The request has an `Origin` header that is not the origin of the server.
- The header `x-semspec-token` is missing or wrong. The server makes a random token each time it starts and puts it into the page that it sends. The page sends it back with each answer.

The endpoint also refuses a method other than POST (405), a content type other than `application/json` (415), a body over 64 KB (413), a body that is not a JSON object with the fields `graph`, `id`, `choice`, `other` and `reason` (400), an unknown graph or decision (404), an answer in other words with no reason (400) and an answer that the rules of the decision refuse (400, with the message). The other endpoints of the API (`/api/diff`, `/api/refs`, `/api/decisions`) check the `Host` and the `Origin` header too.

### The endpoints

- `GET /api/decisions` returns `{ "person": "<name>", "graphs": [ { "id", "label", "decisions" } ] }`. A graph with no key `decisions` is left out. A graph with an error has `error` in place of `decisions`, and the other graphs stay in the answer.
- `POST /api/decisions/answer` takes `{ "graph", "id", "choice" | "other", "reason" }` and returns `{ "graph", "decision" }`.

### A built page has no dashboard

A page that `semspec build` writes has no server to take an answer. It has no token and no entry Decisions. Use `semspec serve` to answer decisions.

## Where the data lives

- The event log is a JSON Lines file at `log`. Each line is 1 event: `asked`, `joined`, `routed` or `answered`. Semspec only appends to it.
- Each answered decision is 1 YAML file at `<graph folder>/<folder>/<id>.yaml`. A later answer rewrites the file.
- The lock file `<log>.lock` is next to the log. It exists only while a writer works.

The node has the id, the kind, the title (the question), the options, the choice, the reason, who took it, when, the agent that asked, and the link field with the ids of the nodes it concerns. The names of these fields come from `fields`. The defaults are `options`, `choice`, `reason`, `takenBy`, `by`, `at`, `askedBy` and `decisionKind`. The `choice` holds the id of the chosen option, or the answer as text.

When the profile has the key `provenance`, the node also has the provenance fields:

- The marker is the code from `marker` for an agent or for a person.
- The source is the log path with the decision id, or the first concerned node of the source kind when `provenance.source.kind` is set.
- The date is the day of the answer. The agent is the name of who took the decision. The note is the reason.

The node then passes the gate `no-source` of `semspec check`. With a source kind, a decision that concerns no node of that kind has no source.

### One writer at a time

Several processes can work on the same log: some MCP servers and `serve`. A process that writes holds the lock file `<log>.lock` for the whole read, plan and write. The tool `decide` and an answer of a person both take the lock. A process that finds the lock tries again for 5 seconds. Then it fails with a message and writes nothing. Run the request again.

A lock is stale when its file is older than 30 seconds or when its process no longer runs. The next writer takes a stale lock over. If a lock stays and no process runs a decision tool, delete the file.

An answer must name an option of the decision, or give another answer as text. The store refuses a choice that is not an option. The reader of the log reports a line with such a choice and names its line number. The log also needs the right type in each part of a line, for example the options as objects with an `id` and a `label`. A line that is not valid is an error of its graph only. The other graphs stay in the dashboard.

### The log and the node file

The log is the truth. The store writes a node file in these steps. It writes a temporary file, appends the events to the log, and renames the temporary file. If the append fails, the old node file stays and the store removes the temporary file. If a process stops between the append and the rename, the node file lacks the last answer. The next write under the lock writes the node file again from the log. `serve` does the same when it reads the decisions, if no other process holds the lock.

The store replaces an existing node file only when the file holds 1 node with the id of the decision and the decision kind of the profile. If the file holds another node, several nodes or text that is not YAML, the store refuses and writes nothing. Move or rename that file, or change the key `folder`.

### Exclude patterns

A pattern of `exclude` of a graph can match the decision folder or a node file. The graph then skips the node file at its next load. The store refuses an answer in that case, writes nothing, and names the pattern. A workspace file that lists a graph whose pattern matches the decision folder is an error when it loads. Change the pattern or the key `folder`.

Two graphs of a workspace must not share a log. Give each graph its own profile file or its own `log` path.

A change to a log or a node file shows in the explorer after a reload. `semspec serve` watches the graph folder and the decision log of each graph.
