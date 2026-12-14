---
id: profile
kind: reference
title: The profile
description: The keys of a profile.
order: 2
related: [signoff, external-links, markdown-folder, kinds-and-roles, edges, vocabularies, provenance, export, layouts, cross-links, specs, diagrams]
documents: [feat-author, req-profile-only, req-validate-profile, req-deliverables, req-embed-provider, req-spec-presets, req-external-links, req-decision-record, req-decision-routing, req-signoff-attribute, req-signoff-fingerprint, req-mermaid-views]
---
The profile is a JSON or YAML object. See [`schema/profile.schema.json`](../../schema/profile.schema.json) and the 2 examples in [`fixtures/`](../../fixtures/).

| Key | Meaning |
|---|---|
| `project` | The name of the project. The page shows it as secondary text. |
| `source` | The keys of the list of nodes, the id and the kind. The optional `defaultKind` is the kind of a node with no value in the kind key. The optional `origin` names the field of a node that holds the path of the file the node was copied from. The path is relative to the profile, or to the workspace file in a workspace. The Source section of the details panel shows that file. See [The Source section](cli.md#the-source-section). The optional `markdown.body` names the field that gets the text of a Markdown page. A graph folder reads `*.md` files only when `markdown` is set. See [Markdown pages as nodes](../guide/markdown-folder.md). |
| `fields` | The fields for the title, the statement, the level and the delivery state, and a pattern that cuts a prefix from an id. |
| `lifecycle` | The field of the state, a fallback, a fallback for each kind, and the states that show muted. |
| `kinds` | The node kinds: id, label, plural, role, colour for the light and the dark theme, parent field groups, a citation rule (with an optional `name` path for the display name of the source) and the chips of a summary. The optional `shape` is the shape of the box of the kind in the Mermaid diagram of `semspec diff`: `box`, `rounded`, `stadium`, `subroutine`, `cylinder`, `circle`, `hexagon`, `parallelogram`, `parallelogram-alt`, `trapezoid`, `trapezoid-alt` or `rhombus`. The default is `parallelogram` for the role `linked` and `box` for the other roles. The optional `diagramPrefix: false` leaves the label of the kind out of the diagram label. |
| `edges` | A label pair for each edge name, and a `down` flag for an edge whose target is the more general node. An entry can also have `target` (the key of the node id in an object of a link field, default `id`), `from` and `to` (the kinds of the 2 nodes of an edge) and `properties` (the declared properties of an edge). See [Edges](../concept/edges.md). |
| `links`, `supersededBy` | Link fields that are not parent fields. |
| `refs` | A field that holds a list of objects: `field`, `target` (the key of the node id in an object) and `note` (the key of the edge note). Give 1 entry or a list of entries. Each `field` needs an entry in `edges`, which gives the labels of its edge. An entry can have `many`, the key of a boolean in an object. When the boolean is true, the edge note gets the suffix `[]`, so a note `lines` reads `lines[]`. Every other key of an object is a property of the edge. |
| `crossLinks` | Fields that hold node ids of another graph of a workspace: the field, the id of the target graph and a label. See [Cross links](../concept/cross-links.md). |
| `linkedScopeEdges` | The edges that pull a linked node into the scope of a node. |
| `parts` | Which kinds own parts, in which field, and the fields of a part. |
| `embedded` | Objects in a node that are nodes of their own: the owner kind, the dotted path of the object, the new kind, the key of the id in the object (needed only for an object) and the edge. The edge is a parent field of the owner. It differs from the field. |
| `checks` | The check field, the check kind, the check types and their identity. |
| `evidence` | Derives the status of the conditions from test reports. The shared settings are `record`, `root`, `inputs`, `exclude` and `fallback`. `adapters` lists the report formats: each entry has `adapter` (the plugin: one of the 7 first-party adapters `junit` (JUnit XML), `vitest-json` (Vitest JSON report), `jest-json` (Jest JSON report), `playwright-json` (Playwright JSON report), `node-test` (TAP output of `node --test`), `go-test-json` (`go test -json`) and `trx` (the TRX reports of `dotnet test`), another short name, a package name or a path to a module; see [Plugins](../guide/plugins.md)), `reports` (paths relative to `root`), `checkTypes` (the check types it answers) and `key` (the key rule). The key rule is `class-method`, `file-name` or `file-titlepath`. It can name the check field of each part (`class`, `method`, `file`, `name`) and a `separator` for a title path. The key `verification` (with `classField` and `methodField`) is the alias for 1 JUnit adapter with the key rule `class-method`. A profile has `evidence` or `verification`, not both. See [Test evidence](../guide/test-records.md). |
| `externalLinks` | Links from a node or a check to an outside tool. Each entry has `label`, `template` and the optional `kinds`, `checkTypes` and `field`. See [External links](#external-links). |
| `status` | A status field with 3 values, 1 for each tone: good, warn and bad. A node with no status of its own gets the roll-up of the nodes below it: all good is good, all bad is bad, and a mix is warn. A node with a muted lifecycle does not count. A toggle colours the canvas by status, and a filter selects the status values. |
| `fieldFilters` | Filters on a list field or a text field: the field, a label, labels for values, a separator that groups the values in the picker, and an optional `from`. A node without the field takes the values of the nodes above or below it. The table has a column for each field. |
| `vocabularies`, `fieldVocabularies` | The codes that a field can take, and what each code means. See [Vocabularies](vocabularies.md). |
| `search` | The words that the search reads. `synonymFields` names node fields with words that mean the same as the title, for example a list of words to avoid. `fields` names more node fields to index. `boost` maps a field name to a weight. The built-in names are `id`, `title`, `sub`, `statement` and `parts`, with the weights 2, 3, 1, 1 and 1. A coded field is indexed under its own name with the weight 1. `embeddings` names the optional model for meaning search: `provider` (`ollama`, `openai-compatible` or `command`), `model`, and the optional `endpoint`, `dimensions`, `batch`, `apiKeyEnv`, `command`, `documentPrefix`, `queryPrefix` and `index`. The workspace file can hold the same key, and then it wins. Semspec ships no model and has no default model. See [Meaning search](../guide/meaning-search.md) and [MCP server](mcp.md). |
| `gates` | The gap kinds that fail `semspec check`: `gates.fail` lists any of `bad-status`, `no-check`, `no-source`, `unplaced`, `unresolved-link`, `broken-cross-link`, `missing-deliverable`, `outdated-signoff`, `no-signoff`, `bad-step` and `bad-transition`, and the id of any rule of the key `rules`. The default is none. See [Gates](../guide/gates.md). |
| `rules` | A list of rules that check the model. Each rule has an `id` (unique, and a gate kind of `gates.fail`), a `type` (`count`, `reachable`, `no-out`, `same-owner`, `equal`, `one-of` or `target-kind`), a `select` (the selector: `kind`, and optionally `field` with a `name` and a `value`, `lifecycle` and `owner`), the parameters of its type and an optional `message`. The profile check refuses an unknown rule type, an unknown kind, edge or edge property, a parameter that does not fit the type and an id that 2 rules use. See [Rules](../guide/rules.md). |
| `deliverables` | What a task on a node of a kind must deliver, by kind id. See [Deliverables](#deliverables). |
| `diagrams` | The Mermaid diagrams of parts of the graph. Each entry has `id`, `label`, `type` (`state` or `eventmodeling`), `owner` (the kind of the nodes that own the diagram) and the map of its type under the key `state` or `eventmodeling`. A `state` map names the kind of the states, the edge of the transitions, the edge property that labels a transition, the fields of the start and the end marks, and the optional field of the parent state. A `state` map can also read the machine from list fields of the owner (the inline mode: `states`, `groups`, `transitions`, `labelField`, `splitAfter` and `notation`). A map uses 1 mode. An `eventmodeling` map names the list field of the steps, the key of the node of a step, the optional key of the example data, the lane of each kind (`ui`, `command`, `event`, `readmodel` or `processor`), the optional list of fields of a data node and the optional names of the 3 rows (`rowLabels`). See [Diagrams](../guide/diagrams.md). |
| `signoff` | The sign-off of a node by a person: the kinds, the list field of the entries, the names of the fields of an entry and what goes into the fingerprint. See [Sign-off](#sign-off). |
| `spec` | The settings of `semspec spec`. `roots` lists the kinds whose nodes get a default document. `presets` maps a name to the options of a section marker, for example `{ shape: table, status: [open] }`. A marker takes a set with `use=<name>`. An unknown option in a set is an error. See [Markdown specs](../guide/specs.md). |
| `provenance` | Where a fact comes from: the fields of the marker, the source, the date, the agent and the note, and the markers that need a source. See [Provenance](provenance.md). |
| `iri`, `fieldIris` | The IRIs of the export: a base, prefixes, the field that holds a node IRI, and the property of a field. A kind, an edge, an edge property, a vocabulary and a concept can name an `iri` too. See [Export](export.md). |
| `layout` | The layout of the Graph and Cards views. The optional `default` is `layered`, `grouped` or `force`. The optional `groupEdge` names the edge whose target is the container of its source. The optional `groupBy` has the value `parents`. It nests each node in the parent that the parents rule of its kind picks, and it wins over `groupEdge`. The value `grouped` needs `groupEdge` or `groupBy`. See [Layouts](../guide/layouts.md). |
| `facets`, `entry`, `groups` | The group facet, the start page and the names of tree groups. |
| `details` | The sections of the details panel: properties, text sections, option lists, source lists, object lists, tagged lists and citations. |

A profile can also read a node from a Markdown page. See [Markdown pages as nodes](../guide/markdown-folder.md).

## Option sections

The key `details.optionSections` lists option sections. An option section shows a list field of a node as cards. Each object of the list is one card.

| Key | Meaning |
| --- | --- |
| `title` | The title of the section. |
| `field` | The field of the node that holds the list of objects. |
| `primary` | The key of the object that gives the heading of the card. |
| `secondary` | The key of the object that gives the text below the heading. An object with no value at this key gives no text line. |
| `secondaryPrefix` | Optional. The text that comes before the secondary value. |
| `kinds` | Optional. The kinds of node that show the section. Without `kinds`, the section shows for each node that has the list field. |
| `rows` | Optional. The lines below the text. Each row has a `label` and a `path`. |

The keys `field`, `primary` and `secondary` are literal keys. A key can hold a dot. Only the `path` of a row is a dotted path.

A row reads a dotted path in the object, for example `owner.team`. A card shows 1 line for each row with a value, in the order of the rows: the label, then the value. A row with no value gives no line.

The value of a row shows by its type:

- A text or a number shows as it is.
- A boolean shows Yes or No.
- A list of texts shows its items, separated by a comma and a space.
- Any other value shows as compact JSON.

When a node of any graph of the workspace has the row value as its id, the line shows the title of that node and links to it. The active graph is searched first. A click selects a node of the same graph. A click on a node of another graph jumps to that graph.

```yaml
details:
  optionSections:
    - title: Steps
      field: steps
      primary: title
      secondary: note
      secondaryPrefix: "Note: "
      kinds: [task]
      rows:
        - label: Owner
          path: assigned.team
        - label: Blocked
          path: state.blocked
        - label: Depends on
          path: needs.task
```

With this profile, a `task` node can hold this list:

```yaml
steps:
  - title: Review the draft
    note: Read it twice.
    assigned:
      team: docs
    state:
      blocked: false
    needs:
      task: task-outline
```

The card shows the heading "Review the draft", the text "Note: Read it twice.", the line "Owner: docs" and the line "Blocked: No". When the node `task-outline` exists, the line "Depends on" shows its title as a link.

## External links

The key `externalLinks` lists link specs. A spec turns fields of a node or of a check into a link to an outside tool, for example a story in a story tool or a run in CI.

```yaml
externalLinks:
  - label: Story
    template: "https://stories.example.org/?path=/story/{story}"
    checkTypes: [story]
  - label: Tracker
    template: "https://tracker.example.org/items/{id}"
    kinds: [requirement]
```

| Key | Meaning |
|---|---|
| `label` | The text of the link. |
| `template` | An `http` or `https` URL with placeholders. `{story}` reads the field `story`. `{a.b}` reads a dotted path. |
| `kinds` | The node kinds that get the link. |
| `checkTypes` | The check types that get the link. A key of `checks.types`. |
| `field` | The link shows only when this field has a value. |

A spec with neither `kinds` nor `checkTypes` applies to every node and every check. The placeholder with the name of the key `source.id` reads the id of a node.

Semspec URL-encodes each value with `encodeURIComponent`, so `/` becomes `%2F`. The author of the template places each placeholder where an encoded value is valid. A link whose placeholder has no value does not show. After it fills the template, Semspec accepts only an `http` or `https` address.

`semspec check` reports a template with no placeholder and no fixed URL, a template that does not start with `http://` or `https://`, an unknown kind or check type, and a protocol other than `http` or `https`. See [Links to outside tools](../guide/external-links.md).

## Decisions

The key `decisions` turns on the MCP tools `decide` and `decisions`. An agent asks for a decision, the rules route it, and each answer becomes a decision node. See [Decisions on the go](../guide/decisions.md).

```yaml
decisions:
  kind: decision
  log: decisions/log.jsonl
  folder: decisions
  links: governs
  routing:
    - match: { kind: naming }
      to: agent
```

| Part | Meaning |
| --- | --- |
| `kind` | Required. The kind of the decision nodes. It must be a kind of the profile, with the role `linked` or `hierarchy`. |
| `log` | Required. The path of the event log, relative to the folder of the profile file. |
| `folder` | Required. The folder of the node files, relative to the graph folder. |
| `links` | Required. The link field of a decision node. It names the nodes that the decision concerns. It must be one of `links`. |
| `fields` | The names of the node fields that an answer writes: `options`, `choice`, `reason`, `takenBy`, `by`, `at`, `askedBy` and `decisionKind`. Each name has a default of the same text. Each name is different, and none is the id key, the kind key, the title, the statement, the link field or a provenance field. |
| `routing` | A list of rules. A rule has `match` and `to`. `match` has at least 1 of `kind`, `field` (`name` and `value`), `node` and `lifecycle`. `to` is `agent`, `{ person: <name> }` or `{ role: <name> }`. |
| `marker` | `agent` and `person`: the provenance marker codes of a decision node. It needs `provenance.marker`. |

`semspec check` reports an unknown kind, a link field that is not in `links`, a rule with no `match` part, a wrong `to`, a field name used twice, an unknown marker code, and a `log` or `folder` that leaves its root.

## Sign-off

The key `signoff` lets a person sign off a node. The sign-off is an entry in a list field of the node. A profile with no key has no sign-off behaviour. See [Sign off a node](../guide/signoff.md).

```yaml
signoff:
  kinds: [requirement]
  field: signoffs
  returnField: returns
  entry:
    name: name
    email: email
    date: date
    fingerprint: fingerprint
    comment: comment
  fingerprint:
    fields: [statement, rationale]
    parts: true
    testFiles: false
```

| Key | Meaning |
|---|---|
| `kinds` | The kinds that take a sign-off. Needed. Each is a kind of the profile, and none has the role `check`. |
| `field` | The list field of the node that holds the entries. Needed. It must not be a field that another part of the profile uses. |
| `returnField` | The list field of the node that holds the entries of the returns for revision. It must not be a field that another part of the profile uses, and not a fingerprint field. The default is `returns`. |
| `entry` | The names of the fields of an entry: `name`, `email`, `date`, `fingerprint` and `comment`. The defaults are the same words. The 5 names differ. A return for revision uses all 5. A sign-off uses the first 4. |
| `fingerprint.fields` | The node fields in the fingerprint. Each holds a text or a list of texts. The default is the statement fields of the profile. |
| `fingerprint.parts` | The id, the text and the checks of each part go into the fingerprint. The default is `true`. |
| `fingerprint.testFiles` | A hash of each test file goes into the evidence part of the fingerprint. It needs `evidence` with a `file-name` or `file-titlepath` key rule, or `checks.detail.file`. The default is `false`. |
| `reviewMarkers` | The codes of the provenance marker that the review in `serve` lists as needing a look. Each is a code of the marker vocabulary. It needs `provenance.marker`. The default is the code `inferred`, when the vocabulary has it. |

`semspec check` reports an unknown kind, a field that another part of the profile uses, an entry field name used twice, a return field that another part uses, a fingerprint field that is a part, a check, a link or the sign-off field, and a review marker that is not a code of the marker vocabulary.

## Deliverables

The key `deliverables` states what a task on a node of each kind must deliver. An agent that reads the slice of a node knows when the task is done. The command `semspec deliverables`, the tool `gaps` and the gate `missing-deliverable` list what a node still misses.

```yaml
deliverables:
  requirement:
    parts: { min: 1 }
    checks: each-part
    status: [good]
    fields: [rationale]
    links: { governs: { min: 1, direction: in } }
    skip: [draft]
  condition:
    checks: node
```

The key is a map from a kind id to an entry. Each part of an entry is optional. A node of a kind with no entry has no deliverable.

| Part | The node delivers |
|---|---|
| `parts` | At least `min` parts, as the profile key `parts` defines them. |
| `checks` | `each-part`: each part of the node has a check. `node`: the node has a check. Needs the profile key `checks`. |
| `status` | A status that is in the list. An item is a status value or a tone (`good`, `warn`, `bad`). The status of a node with parts or children rolls up from them. Needs the profile key `status`. |
| `fields` | A value in each listed node field. An empty text and an empty list have no value. |
| `links` | For each key, at least `min` links. A key is an edge or a cross link field. `direction` is `out` (the default) for the links of the node, or `in` for the links that name the node. `direction` has no effect on a cross link field. |
| `provenance` | `true`: the node has a value in the marker field and in the source field of the profile key `provenance`. |
| `skip` | A list of lifecycle states. A node of the kind in one of these states has no deliverable to meet, so a planned node does not fail the gate. It is not a deliverable. The slice, the tool `gaps`, the gate `missing-deliverable` and `semspec deliverables` skip the node in the same way. |

Each missing item makes 1 finding with a short message, for example `The requirement "Pay" has the part "pay#declined" with no check.` `skip` is in the entry of 1 kind, because the key is a map from a kind id to an entry. A top-level `skip` would clash with a kind with that id. Each kind lists its own states. Semspec rejects a profile that names an unknown kind, edge, cross link field, status or lifecycle state. It also rejects a part that needs a profile key that the profile does not have.

