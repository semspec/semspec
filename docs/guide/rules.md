---
id: rules
kind: guide
title: Rules of the profile
description: Check your own model with rules that the profile composes from 7 generic rule types, and fail the check on their findings.
order: 19
related: [gates, profile, cli, mcp, model-views]
documents: [cap-rules, req-profile-rules, req-rule-types]
---
A profile can check the model of a team. For example, a team can model an order process. Each process has steps, and each step leads to the next step. The team wants 1 first step in each process, and a path from the first step to every other step.

Semspec has no code for a step or a process. The profile key `rules` lists rules. Each rule picks nodes with a selector and checks them with 1 of 7 generic rule types. A rule type knows no term of a project. The rule names the kinds, the edges and the fields.

## A rule

A rule has these keys.

| Key | Meaning |
| --- | --- |
| `id` | The name of the rule. It is unique, and it is a gate kind of `gates.fail`. It starts with a letter and has letters, digits, `-` and `_`. It is not the name of a built-in gate kind. |
| `type` | The rule type. See below. |
| `select` | The selector. It picks the nodes that the rule checks. |
| `message` | Optional. Text that ends the message of each finding. Use it to tell the reader how to fix the finding. |
| Other keys | The parameters of the rule type. |

This rule says that each process has exactly 1 first step.

```yaml
rules:
  - id: one-first
    type: count
    select: { kind: step, owner: process }
    where: { name: first, value: true }
    exactly: 1
    message: Mark exactly 1 step of a process as first.
```

The profile check refuses a rule with an unknown rule type, with a kind, an edge or an edge property that the profile does not define, with a parameter that does not fit its type, and with an id that another rule uses. It also refuses a name in `gates.fail` that is neither a built-in gate kind nor a rule id. The graph check warns when a rule names a field that no node of the selected kind holds, because a field name can have a typo.

## The selector

The selector `select` has these keys. A node must meet every key that is present.

| Key | Meaning |
| --- | --- |
| `kind` | Required. The kind of the node. |
| `field` | The node holds this value in this field. Write it as `{ name: <field>, value: <value> }`. The field holds the value as text or in a list. A number or a boolean matches its text, so `true` matches the text `true`. |
| `lifecycle` | The lifecycle state of the node. |
| `owner` | The kind of the owner node. A node with no owner of this kind is not selected. |

## The owner

The owner of a node is the nearest node above it of the owner kind. Semspec follows the parent fields of the profile, as the scope does, level by level. At the same distance, the first node in the order of the parent fields wins. A node has no owner when no node of the kind is above it. A cycle of parent fields does not stop the search.

In the order process, `step` has the parent field `inProcess`, so the owner of a step of the kind `process` is the process that the field names. A step can also be in a sub-process, and the owner is then the nearest process above it.

## The rule types

### count

The number of selected nodes below each owner is in a range. The selector needs `owner`. Give `min`, `max` or `exactly`. An owner with no selected node counts as 0. The optional `where` counts only the nodes that hold a value. The finding names the owner node.

```yaml
- id: one-first
  type: count
  select: { kind: step, owner: process }
  where: { name: first, value: true }
  exactly: 1
```

### reachable

Each selected node is reachable from a start node of the same owner. The selector needs `owner`. `start` picks the start nodes among the selected nodes by a field and a value. `edges` lists the edge kinds to follow. Semspec follows each edge from its source to its target. A start node is reachable. The finding names the node that no start node reaches.

```yaml
- id: reach
  type: reachable
  select: { kind: step, owner: process }
  start: { name: first, value: true }
  edges: [next]
```

### no-out

A selected node has no outgoing edge of the kinds in `edges`. The optional `where` narrows the nodes. The finding names the node and the edge.

```yaml
- id: no-leave
  type: no-out
  select: { kind: step, owner: process }
  where: { name: last, value: true }
  edges: [next]
```

### same-owner

The 2 nodes of each edge of the kind `edge` have the same owner. The selector needs `owner`, and it picks the source nodes. The optional `property` names an edge property that holds a node id. That node must have the same owner too. An edge with no such property is skipped. The finding names the source node and the edge, and with a property it names the property.

```yaml
- id: same-process
  type: same-owner
  select: { kind: step, owner: process }
  edge: next
  property: cause
```

### equal

The 2 nodes of each edge of the kind `edge` hold the same entries in the field `field`. The selector picks the source nodes. A field that is not a list is 1 entry. A missing field has no entry. Semspec compares the entries as sets, so the order does not matter. With `key`, an entry that is an object has the value of that key as its identity. The finding names the entries that only 1 node has and the entries with the same key and different content. Without `key`, an entry is its own identity.

```yaml
- id: same-body
  type: equal
  select: { kind: request }
  edge: answers
  field: body
  key: name
```

### one-of

A selected node holds exactly 1 of the fields in `fields`. A field with no value, an empty text and an empty list are not held. The finding names the fields that the node holds.

```yaml
- id: shape-set
  type: one-of
  select: { kind: shape }
  fields: [members, alias]
```

### target-kind

Each name names a node of the kind `targetKind`. A name comes from a field, or from an edge property.

With `field`, each entry of the field is a node id, or an object with a node id in the key `key` (the default is `id`). With `edge` and `property`, the value of the property of each outgoing edge of the kind `edge` is a node id. An edge with no such property is skipped. The finding names the node, and the field or the edge.

```yaml
- id: body-shape
  type: target-kind
  select: { kind: trigger }
  field: body
  key: shape
  targetKind: shape

- id: next-trigger
  type: target-kind
  select: { kind: step }
  edge: next
  property: cause
  targetKind: trigger
```

## The findings

A finding names the rule, the node, and the edge or the field that breaks the rule. The message starts with `Rule "<id>":` and ends with the `message` of the rule, if the rule has one.

```
warning s-lost: Rule "reach": The node "s-lost" is not reachable from a node with first true below the process "p-refund" along the edges "next". Link the step from an earlier step.
```

## The gate

A rule id is a gate kind. List it in `gates.fail` to fail `semspec check` on its findings.

```yaml
gates:
  fail: [one-first, reach, unplaced]
```

A finding of a rule in `gates.fail` is an error. A finding of any other rule is a warning, and `--strict` makes a warning fail the check. `--changed` limits the findings to the nodes of the changed files.

The MCP tool `validate` reports the findings that a new node adds. A finding of a rule in `gates.fail` is an error, and any other finding is a warning. `semspec deliverables` lists the findings of the rules for the nodes of its report. See [Gates](gates.md) and the [profile reference](../reference/profile.md).

## Check a state machine

The rule types can check a state machine without a word of the domain in the code. Model the states as nodes below an owner node, and the transitions as edges between states with the event as an edge property. These rules then check the machine.

| Check | Rule type |
| --- | --- |
| Exactly 1 start state for each owner. | `count` with `where` on the start field. |
| Each state is reachable from the start state. | `reachable` along the transition edges. |
| No transition leaves an end state. | `no-out` with `where` on the end field. |
| The 2 states and the event of a transition have the same owner. | `same-owner` with the event property. |
| The payload of an event equals the payload of the command that causes it. | `equal` on the edge between the event and the command. |
| Each field entry has a type node. | `target-kind` on the field. |
| A type node holds exactly 1 of 2 named fields, for example a list of members or an alias. | `one-of`. |

The names of the kinds, the edges and the fields come from your profile.

The [shop example](model-views.md) checks a state machine, the payloads of its events and its types with 13 rules, and the [document review example](model-views.md#the-document-review-example) checks the same things with other names.
