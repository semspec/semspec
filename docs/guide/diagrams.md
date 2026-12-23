---
id: diagrams
kind: guide
title: Diagrams
description: Declare a state diagram or an event model of a part of the graph in the profile, see it in the details panel and the Graph view, and put the same text in a Markdown spec.
order: 19
related: [profile, specs, mcp, gates, model-views]
documents: [cap-views, req-mermaid-views, req-state-diagram, req-event-model, dec-mermaid-renderer, req-inline-state-machine, req-state-machine-check]
---
Some parts of a model read best as a diagram. A state machine is a drawing of states and transitions. An event model is a timeline of screens, commands, events and views.

The profile key `diagrams` declares such a diagram. Semspec writes the [Mermaid](https://mermaid.js.org) text of the diagram from the graph. A person never draws it by hand, so the diagram never differs from the graph.

The block is generic. A state is a node. A transition is an edge with properties. A command, a query and an event are data nodes. The profile names the kinds, the fields and the edges. The code knows none of them.

## The profile key

The key `diagrams` is a list. Each diagram has these keys:

| Key | Meaning |
| --- | --- |
| `id` | The id of the diagram. It is unique in the profile. |
| `label` | The title of the diagram in the page. |
| `type` | The Mermaid diagram type: `state` or `eventmodeling`. |
| `owner` | The kind of the nodes that own a diagram. The diagram of a node shows the part of the graph below it. |
| `state` or `eventmodeling` | The map of the diagram type. The key has the name of the type. |

The check of the profile refuses an unknown type, and a map that names a kind, an edge or an edge property that the profile does not have. It cannot check a plain node field, such as the field of a start mark, because a profile does not declare node fields.

## A state diagram

The states are the nodes of one kind below the owner. Below follows the parent fields of the profile. A transition is an edge between 2 states.

```yaml
kinds:
  - { id: process, label: Process, plural: processes, role: hierarchy, color: { light: "#2b8a3e", dark: "#69db7c" } }
  - { id: phase, label: Phase, plural: phases, role: hierarchy, parents: [[process]], color: { light: "#1c7ed6", dark: "#74c0fc" } }
  - { id: signal, label: Signal, plural: signals, role: linked, color: { light: "#862e9c", dark: "#e599f7" } }
edges:
  process: { labels: [Phase of, Has phase], down: true }
  moves-to: { labels: [Moves to, Reached from], target: to, properties: { on: { type: string } } }
links: [moves-to]
diagrams:
  - id: order-states
    label: Order states
    type: state
    owner: process
    state:
      kind: phase
      edge: moves-to
      label: on
      start: initial
      end: final
      parent: within
```

| Key of `state` | Meaning |
| --- | --- |
| `kind` | The kind of the state nodes below the owner. |
| `edge` | The edge name of a transition. A transition joins 2 states. An edge to a node that is not a state is left out. |
| `label` | The edge property that labels a transition. |
| `start` | The field of a state that marks a start state. The value `true`, `"true"` or `"yes"` marks it. |
| `end` | The field of a state that marks an end state. The same values mark it. |
| `parent` | Optional. The field of a state that holds the id of its parent state. A state with a parent is drawn inside it. Without this key the diagram is flat. A link field or a refs field of the profile holds objects, and the diagram reads the id from the target key of that field. Any other field holds the id as a text. |

A graph for this profile:

```yaml
- { id: proc-order, kind: process, title: Order handling }
- { id: sig-pay-ok, kind: signal, title: Payment confirmed }
- { id: ph-new, kind: phase, process: [proc-order], initial: true, moves-to: [{ to: ph-paid, on: sig-pay-ok }, { to: ph-cancelled, on: customer cancels }] }
- { id: ph-paid, kind: phase, process: [proc-order], moves-to: [{ to: ph-shipped, on: parcel sent }] }
- { id: ph-shipped, kind: phase, process: [proc-order], final: true }
- { id: ph-cancelled, kind: phase, process: [proc-order], final: true }
```

Semspec writes this Mermaid text for the node `proc-order`:

```mermaid
stateDiagram-v2
  state "New" as n_ph_new
  state "Paid" as n_ph_paid
  state "Shipped" as n_ph_shipped
  state "Cancelled" as n_ph_cancelled
  [*] --> n_ph_new
  n_ph_new --> n_ph_paid : Payment confirmed
  n_ph_new --> n_ph_cancelled : customer cancels
  n_ph_paid --> n_ph_shipped : parcel sent
  n_ph_shipped --> [*]
  n_ph_cancelled --> [*]
```

A start state gets an arrow from the start mark. An end state gets an arrow to the end mark. When the label of a transition is the id of a node, the label is the title of that node. In the example, the label `sig-pay-ok` becomes `Payment confirmed`. Any other label stays as it is.

A state with a `parent` field is drawn inside its parent state. A parent that is no state of the diagram, the state itself and a parent that closes a cycle give no parent.

## An event model

The owner is the flow node. A list field of the flow holds the steps in time order. Each step names a node, such as a screen, a command, an event or a view. A step can also hold example data.

```yaml
diagrams:
  - id: checkout-events
    label: Checkout event model
    type: eventmodeling
    owner: flow
    eventmodeling:
      steps: steps
      node: ref
      data: example
      lanes: { screen: ui, action: command, fact: event, lookup: readmodel, robot: processor }
      fields: { list: fields, name: name, type: type }
      rowLabels: { ui: Screens, command: Actions, event: Facts }
```

| Key of `eventmodeling` | Meaning |
| --- | --- |
| `steps` | The list field of the owner that holds the steps. A link field or a refs field is read by its exact name, as the graph reads it. |
| `node` | The key of the node id in a step. When `steps` is a link field, this is the target key of its edge. |
| `data` | Optional. The key of the example data in a step. |
| `lanes` | The lane of each kind of node that a step can name. A lane is `ui`, `command`, `event`, `readmodel` or `processor`. |
| `fields` | Optional. The list field of a node (`list`), and the keys of the name (`name`) and the type (`type`) of a field in an item of the list. |
| `rowLabels` | Optional. The names of the rows of the drawing: `ui` for the row of the lanes `ui` and `processor`, `command` for the row of the lanes `command` and `readmodel`, and `event` for the row of the lane `event`. A row with no name keeps the label of pele. |

A graph for this profile:

```yaml
- id: flow-checkout
  kind: flow
  title: Checkout
  steps:
    - { ref: scr-cart }
    - { ref: act-place, example: { orderId: o-1, total: 12.5 } }
    - { ref: fact-placed }
- { id: scr-cart, kind: screen, title: Cart screen }
- { id: act-place, kind: action, title: Place order }
- { id: fact-placed, kind: fact, title: Order placed, fields: [{ name: orderId, type: text }, { name: total, type: decimal }] }
```

Semspec writes this Mermaid text for the node `flow-checkout`:

```mermaid
eventmodeling
tf 01 ui Cart_screen
tf 02 command Place_order [[d_02]]
tf 03 event Order_placed [[f_fact_placed]]
data d_02 `json` {
  "orderId": "o-1",
  "total": 12.5
}
data f_fact_placed `json` {
  "orderId": "text",
  "total": "decimal"
}
```

The diagram has 1 timeframe for each step, in the order of the list. The timeframe sits in the lane of the kind of its node. A step with example data gets a data block with that data. A step with no example data gets a data block from the field list of its node, with the name and the type of each field.

The syntax of an event model has no title, and the name of an entity has no space. Semspec makes the name of each box from the title of its node: every run of characters that are not ASCII letters or digits becomes `_`. A name that starts with a digit gets a `_` in front. A name that is a word of the syntax, or that another node already has, gets a suffix. A node with no such character in its title gets the name made from its id.

The page draws the title of the node in each box, in place of the name. The page also writes the names of `rowLabels` in the rows. A title or a row name that is longer than the name that pele sized the box for is cut with an ellipsis. The full text is the tooltip. The Mermaid text in a spec file keeps the names and the labels of pele. A diagram holds at most 999 steps.

### The check of the steps

A step that names a node that is not in the graph, a step with no node, and a step whose node has a kind with no lane cannot be drawn. The diagram leaves such a step out and lists the problem under the diagram. The gate kind `bad-step` makes it fail `semspec check`:

```yaml
gates:
  fail: [bad-step]
```

`semspec deliverables` lists these steps with no gate. The MCP tool `validate` reports a step that a proposed flow node adds as an error when `gates.fail` lists `bad-step`, and as a warning if not. See [Gates](gates.md).

## A state machine in the fields of its owner

A team can keep the whole state machine in the file of the owner node. The owner has these lists: the states, the groups of the states and the transitions. This is the inline mode of the `state` map. The node mode above stays as it is. A map uses 1 mode. The check of the profile refuses a map that mixes them or misses a key.

```yaml
diagrams:
  - id: parcel-machine
    label: Parcel machine
    type: state
    owner: shipment
    state:
      notation: flowchart
      states: { field: stops, name: place, end: closing, group: leg }
      groups: { field: legs, name: slug, title: heading }
      transitions: { field: moves, from: origin, to: target, label: cause, note: remark }
      labelField: tag
      splitAfter: label
```

Each name in the map is a key of the objects in the list field.

| Key of `state` | Meaning |
| --- | --- |
| `states` | The list field of the states (`field`) with the key of the state name (`name`). Optional: the key that marks an end state (`end`) and the key that names the group of a state (`group`). |
| `groups` | Optional. The list field of the groups (`field`) with the key of the group name (`name`) and of its title (`title`). The list order is the drawing order. A state with no group, or with a group that the list does not have, is drawn outside the boxes. |
| `transitions` | The list field of the transitions (`field`) with the keys of the source state (`from`), the target state (`to`) and the label (`label`). Optional: the key of a note (`note`). A transition with no source starts at the start mark. |
| `labelField` | Optional. A field of the node that the label names. Its text is the label. Without it, the label is the title of the node. |
| `splitAfter` | Optional. A field of the owner. It needs `labelField`. |
| `notation` | `state` (the default) writes `stateDiagram-v2`. `flowchart` writes a Mermaid flowchart from top to bottom. |

A graph for this profile. The nodes `hap-registered`, `hap-loaded` and `hap-delivered` are events with the field `tag`:

```yaml
- id: shp-parcel
  kind: shipment
  label: Parcel
  legs: [{ slug: pickup, heading: Pickup leg }, { slug: drop, heading: Delivery leg }]
  stops:
    - { place: Packed, leg: pickup }
    - { place: Loaded, leg: pickup }
    - { place: Delivered, leg: drop, closing: true }
    - { place: Lost, closing: true }
  moves:
    - { target: Packed, cause: hap-registered }
    - { origin: Packed, target: Loaded, cause: hap-loaded }
    - { origin: Loaded, target: Delivered, cause: hap-delivered, remark: signed }
    - { origin: Loaded, target: Lost, cause: hap-mislaid }
```

The notation `flowchart` writes:

```mermaid
flowchart TB
  start((" ")):::start
  subgraph pickup["Pickup leg"]
    Packed(Packed)
    Loaded(Loaded)
  end
  subgraph drop["Delivery leg"]
    Delivered(Delivered):::closing
  end
  Lost(Lost):::closing
  start -->|"Parcel<br/>Registered"| Packed
  Packed -->|"Parcel<br/>Loaded"| Loaded
  Loaded -->|"Parcel<br/>Delivered<br/>[signed]"| Delivered
  Loaded -->|"Mislaid"| Lost
  classDef start fill:#000,stroke:#000,color:#000
  classDef closing stroke-width:3px
```

The start node and its class are there only when a transition has no source. The class of an end state has the name of the key `end` of `states`, here `closing`. A key with the name of a keyword, such as `end`, gives the class `c_end`. Its line is there only when a state is an end state. A state name that is a keyword or has other characters than letters, digits and `_` gets a safe id with the prefix `n_`. The visible text is escaped as in a state diagram. pele names the label of an arrow after the ids of its 2 states. When 2 pairs of ids give the same name, such as `a_b` to `c` and `a` to `b_c`, each of these arrows gets the edge id `t<n>`, with the number of its transition, for example `a_b t8@--> c`.

The notation `state` writes the same machine with each group as a composite state:

```mermaid
stateDiagram-v2
  state "Pickup leg" as pickup
  state pickup {
    state "Packed" as Packed
    state "Loaded" as Loaded
  }
  state "Delivery leg" as drop
  state drop {
    state "Delivered" as Delivered
  }
  state "Lost" as Lost
  [*] --> Packed : Parcel<br/>Registered
  Packed --> Loaded : Parcel<br/>Loaded
  Loaded --> Delivered : Parcel<br/>Delivered<br/>[signed]
  Loaded --> Lost : Mislaid
  Delivered --> [*]
  Lost --> [*]
```

### The label

The value of the label key names a node, such as an event. The label is the text of the field `labelField` of that node. When the node has no such text, the label is the title of the node. When no node has that id, the label is the value as it is.

When the owner has the field `splitAfter` and the label text starts with it and is longer, the label breaks the line after that part. In the example, the owner has the label `Parcel`, so `ParcelRegistered` becomes `Parcel<br/>Registered`. Any other text stays on 1 line. A note is the last line of the label, in square brackets.

### The page

The details panel and the Graph view draw this diagram like any other. A state is no node, so a click on a state box opens nothing. A click on a label that names a node opens that node.

### The check of the machine

Each owner of an inline diagram gets these checks. A finding has the gate kind `bad-transition`:

| Finding | Meaning |
| --- | --- |
| `unknown-source`, `unknown-target` | A transition names a state that the owner does not have, or has no target state. The diagram leaves the transition out. |
| `duplicate-transition` | 2 transitions have the same source and the same label value. A creation transition has the empty source, so 2 creation transitions with the same label are a finding. |
| `from-end` | A transition leaves an end state. |
| `same-state` | The source of a transition is its target. |
| `unreachable` | No path of transitions from a creation transition reaches the state. |
| `duplicate-state`, `duplicate-group` | A name repeats in the list of the states or of the groups. Each repeat is a finding with its number in the list. |
| `unnamed-state`, `unnamed-group` | A state or a group has no name. The diagram and the check leave it out. |
| `group-state-name` | A group has the name of a state of the same owner. |
| `unknown-group` | A state names a group that the owner does not have. |
| `empty-group` | No state names the group. |

The details of a finding are the id of the diagram, the kind of finding, the number of the transition, state or group (from 1) or the name of the state or group, and the state, group, label value or number of the repeat that it is about. Two findings never share these details, so a baseline can tell them apart.

```yaml
gates:
  fail: [bad-transition]
```

`semspec deliverables` lists the findings with no gate. The MCP tool `validate` reports a finding that a proposed owner node adds as an error when `gates.fail` lists `bad-transition`, and as a warning if not. A diagram in the node mode has no such check, because its states are nodes and the rules of the graph check its edges. See [Gates](gates.md).

## Escaping

Semspec escapes every title, label and value that it writes into the Mermaid text. In a state diagram, each character that is not a letter, a digit, a space or one of `. , ' ! ?` becomes an entity of the form `#34;`. In the data of an event model, the characters `<`, `>`, `&`, `%` and the backtick become a JSON escape such as `<`. A hash that starts an entity, such as `#65;`, becomes the entity `#35;`, so the text shows as written. A title cannot close a block, start a statement, add a link or add markup. No line of the text can close the fence of a Markdown code block.

## The details panel

The details panel of a node that owns a diagram has 1 section for each diagram of its kind. The section holds the drawing. A box of the diagram opens its node. A label that names a node opens that node too. The box and the label also take the keys Enter and Space.

pele draws the diagram. When pele cannot draw the text, the section shows the error of pele and the rest of the panel stays as it is.

## The Graph view

When the scope is a node that owns a diagram, the Graph view shows a switch above the canvas. The switch has the items Graph and 1 item for each diagram. A diagram takes the place of the canvas. The page keeps the choice in the state of the view, so a reload shows the same part. The Cards view and the Table have no switch.

The diagram opens fitted to the canvas. Zoom it with the wheel, with a pinch of the trackpad, or with the buttons Zoom in and Zoom out. Pan it with a drag. On a touch screen, pinch with 2 fingers to zoom and move the fingers to pan. The button Fit the diagram fits it again. When the canvas has the focus, the keys + and = zoom in, the key - zooms out, and the key 0 fits the diagram. A drag does not open a node. A click on a box opens its node.

## The theme

pele takes its colours from CSS variables. The page maps them to the theme tokens of the app, for example `--pele-bg` to `--card` and `--pele-border` to `--ring`. A switch between the light and the dark theme changes the colours of a drawn diagram with no new drawing.

## A Markdown spec

A section marker of a Markdown spec with `shape=diagram` names a diagram and a node:

```markdown
<!-- semspec:section shape=diagram diagram=order-states node=proc-order -->
<!-- semspec:end -->
```

The section holds the Mermaid text in a fenced `mermaid` block. A code host draws the block with its own Mermaid. `semspec spec --check` treats the section like any other generated section. A section with `shape=diagram` takes no option other than `graph`, `diagram` and `node`. In any other section, `diagram` and `node` are not options of their own: a profile can use them as names of field filters. See [Markdown specs](specs.md).

## The MCP server

The tool `get` of a node that owns a diagram lists its diagrams in the answer. Each entry has `id`, `label`, `type` and `mermaid`, the Mermaid text. An entry with a problem also has `problems`. See [MCP server](../reference/mcp.md).

The page, the spec section and the MCP server use the same function of the core, so they show the same text.

See [Model views](model-views.md) for a domain model with a state diagram for each owner and an event model for each flow.
