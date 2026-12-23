---
id: model-views
kind: guide
title: Model views
description: Keep the domain model of a system in a graph of its own, next to the requirements, with state machines, event models and checks. Start from the examples.
order: 20
related: [diagrams, rules, workspace, cross-links, edges, profile]
documents: [req-model-view-example, req-init]
---
A team can specify the domain layer of a system in the same tool as its requirements. The domain model is a graph of its own. A view of the workspace shows it next to the requirements. The view shows what a requirements view does not show: the events and the state machines.

Semspec has no code for any term of a domain model. A command, a query and an event are plain data nodes. A state machine is plain state nodes below an owner node, and a transition is an edge between 2 states that an event drives. The profile of the model composes these generic parts. Your profile gives them your names.

## Why a model view

- A requirement says what the system must do. The model says how the parts of the system behave. A team reviews both in 1 place.
- A requirement links to the nodes of the model that it concerns. A reader goes from the text to the state machine, and back.
- The rules of the profile check the model on each run of `semspec check`. A state that no transition reaches fails the check.
- The diagrams come from the graph. They never differ from it.

## The parts

| Part | What it does in the model | Page |
| --- | --- | --- |
| Kinds | Each kind of node has a name, a colour and a role. An aggregate, a state, a command, an event, a query, a projection, a screen, an automation, a flow and a type are kinds of the example. | [Profile](../reference/profile.md) |
| Parent fields | A state, a command and an event name their owner in a parent field. The owner is the nearest node above them of a kind. | [Rules](rules.md#the-owner) |
| Refs with edge properties | A state holds a list of transitions. Each item names the target state, and its edge property names the event that drives the transition. | [Edges](../concept/edges.md) |
| Rules | The rule types check the state machine, the payloads and the types. | [Rules](rules.md) |
| Diagrams | A state diagram for each owner, and an event model for each flow. | [Diagrams](diagrams.md) |
| Cross links | A requirement names nodes of the model. | [Cross links](../concept/cross-links.md) |
| Workspace views | The model has a view next to the requirements. | [Workspaces](workspace.md) |

## The shop example

The folder [`examples/domain-model`](../../examples/domain-model/) is a workspace for a small shop with an order and a payment. It has a graph of the requirements, a graph of the model and a view for each.

```
examples/domain-model/
  workspace.yaml
  requirements/profile.yaml
  requirements/graph/        features and requirements, with acceptance conditions
  model/profile.yaml
  model/graph/               aggregates, states, commands, events, queries, projections, screens, flows, types
```

Check it with:

```
semspec check --workspace examples/domain-model/workspace.yaml --strict
```

### The kinds and the parent fields

The example shows some kinds of the model profile. An aggregate owns a state machine. A state, a command and an event name their aggregate in the parent field `ofAggregate`.

```yaml
kinds:
  - { id: aggregate-root, label: Aggregate, role: hierarchy, ... }
  - { id: lifecycle-state, label: State, role: hierarchy, parents: [[ofAggregate]], ... }
  - { id: domain-command, label: Command, role: hierarchy, parents: [[ofAggregate]], ... }
  - { id: domain-event, label: Event, role: hierarchy, parents: [[ofAggregate]], ... }
```

A query, a projection, a screen, an automation and a type have no owner. A flow holds ordered steps. The kinds with an owner have `placedUnder: aggregate-root`, and the gate `unplaced` fails the check for a state, a command or an event with no owner link.

A query holds typed input fields in `payloadFields`. A projection holds the fields of its data in `payloadFields` too, so the event model draws the data block of a projection with the same field list as for a command and an event.

### The data of a command, an event and a type

A command and an event hold a payload and metadata. Each is a list of fields. A field has a name and a type, and the type names a type node.

```yaml
- id: cmd-capture-payment
  kind: domain-command
  ofAggregate: [agg-payment]
  payloadFields:
    - { fieldName: paymentId, valueType: vt-uuid }
    - { fieldName: amount, valueType: vt-money }
  metaFields:
    - { fieldName: requestedAt, valueType: vt-timestamp }
- id: ev-payment-captured
  kind: domain-event
  ofAggregate: [agg-payment]
  causedBy: [cmd-capture-payment]
  payloadFields: [...]
```

The profile key `refs` turns each of these lists into edges, so the Graph view shows which node uses a type. The `note` of the entry is the name of the field.

An event names the command that causes it in the link field `causedBy`. An event that comes from a clock or from an outside callback names no command. The example has 1 such event, `ev-payment-failed`.

A type node holds either `memberFields` (a composite type) or a `representation` (a primitive type, a pattern or a code list). The optional field `definedBy` names a standard or an extension.

```yaml
- { id: vt-currency, kind: value-type, representation: "code list: EUR, USD, GBP", definedBy: ISO 4217 }
- id: vt-money
  kind: value-type
  memberFields:
    - { fieldName: amount, valueType: vt-decimal }
    - { fieldName: currency, valueType: vt-currency }
```

### The state machine

A state is a node below its aggregate. The fields `initial` and `final` mark a start state and an end state. The field `withinState` holds the parent state of a nested state. A transition is an item of the refs field `leadsTo`. The edge property `drivenBy` names the event.

```yaml
- id: st-placed
  kind: lifecycle-state
  ofAggregate: [agg-order]
  initial: true
  leadsTo:
    - { nextState: st-picking, drivenBy: ev-order-paid }
    - { nextState: st-cancelled, drivenBy: ev-order-cancelled }
- id: st-picking
  kind: lifecycle-state
  ofAggregate: [agg-order]
  withinState: [st-paid]
```

The profile declares the edge, the refs and the diagram:

```yaml
edges:
  leadsTo:
    labels: [Leads to, Reached from]
    properties: { drivenBy: { type: string, required: true } }
refs:
  - { field: leadsTo, target: nextState, note: edgeNote }
diagrams:
  - id: aggregate-states
    type: state
    owner: aggregate-root
    state: { kind: lifecycle-state, edge: leadsTo, label: drivenBy, start: initial, end: final, parent: withinState }
```

Semspec writes this Mermaid text for the node `agg-order`:

```mermaid
stateDiagram-v2
  state "Placed" as n_st_placed
  state "Paid" as n_st_paid
  state n_st_paid {
    state "Picking" as n_st_picking
    state "Packed" as n_st_packed
    n_st_picking --> n_st_packed : Items packed
  }
  state "Shipped" as n_st_shipped
  state "Cancelled" as n_st_cancelled
  [*] --> n_st_placed
  n_st_placed --> n_st_picking : Order paid
  n_st_placed --> n_st_cancelled : Order cancelled
  n_st_paid --> n_st_cancelled : Order cancelled
  n_st_packed --> n_st_shipped : Order shipped
  n_st_shipped --> [*]
  n_st_cancelled --> [*]
```

The nested state `Picking` has no start mark. A transition enters it from outside, so the aggregate keeps 1 start state.

### The flow and its event model

A flow node holds a list of steps. A step names a screen, an automation, a command, an event or a projection, and it can hold example data. The profile maps each kind to a lane of the event model: `ui`, `processor`, `command`, `event` or `readmodel`.

Each pair of steps that follow each other follows a pattern of event modeling. A screen or an automation leads to a command. A command leads to an event. An event leads to another event or to a projection. A projection leads to a screen or an automation. A flow starts with a screen or an automation.

```yaml
- id: flow-ship-order
  kind: user-flow
  timeline:
    - { stepNode: scr-packing-list }
    - { stepNode: cmd-pack-items }
    - { stepNode: ev-items-packed }
    - { stepNode: proj-orders-to-ship }
    - { stepNode: scr-shipping-desk }
    - stepNode: cmd-ship-order
      sampleData: { orderId: "5b1c0e2a-0000-4000-8000-000000000001", trackingCode: "TRK-0042" }
    - { stepNode: ev-order-shipped }
    - { stepNode: proj-order-status }
```

```mermaid
eventmodeling
tf 01 ui Packing_list
tf 02 command Pack_items [[f_cmd_pack_items]]
tf 03 event Items_packed [[f_ev_items_packed]]
tf 04 readmodel Orders_to_ship [[f_proj_orders_to_ship]]
tf 05 ui Shipping_desk
tf 06 command Ship_order [[d_06]]
tf 07 event Order_shipped [[f_ev_order_shipped]]
tf 08 readmodel Order_status [[f_proj_order_status]]
data f_cmd_pack_items `json` {
  "orderId": "vt-uuid"
}
data f_ev_items_packed `json` {
  "orderId": "vt-uuid"
}
data f_proj_orders_to_ship `json` {
  "orderId": "vt-uuid",
  "total": "vt-money"
}
data d_06 `json` {
  "orderId": "5b1c0e2a-0000-4000-8000-000000000001",
  "trackingCode": "TRK-0042"
}
data f_ev_order_shipped `json` {
  "orderId": "vt-uuid",
  "trackingCode": "vt-text"
}
data f_proj_order_status `json` {
  "orderId": "vt-uuid",
  "status": "vt-text",
  "total": "vt-money"
}
```

The map of the event model has `rowLabels: { ui: Presentation, command: Application, event: Domain }`. The page names the rows Presentation, Application and Domain, and shows the title of each node in its box. The automations are in the Presentation row, because pele puts them in the row of the screens.

A step with example data shows that data. A step with no example data shows the name and the type of each field of its node.

### The rules

Each rule is in `gates.fail`, so a break fails `semspec check`.

| Rule | Type | What it checks |
| --- | --- | --- |
| `one-start` | `count` | Each aggregate has exactly 1 start state. |
| `all-reached` | `reachable` | Each state is reachable from the start state. A state is reached when a transition enters it or enters 1 of its inner states. |
| `no-leaving-final` | `no-out` | No transition leaves an end state. |
| (the profile check of the edge `leadsTo`) | `from` and `to` | A transition joins 2 state nodes. A transition to another kind of node is an error. |
| `transition-event-kind` | `target-kind` | The property `drivenBy` of a transition names an event. |
| `transition-owner` | `same-owner` | The 2 states and the event of a transition have the same aggregate. |
| `parent-owner` | `same-owner` | A parent state has the same aggregate. |
| `payload-equals-command` | `equal` | The payload of an event equals the payload of the command that causes it. |
| `command-payload-type`, `command-meta-type`, `event-payload-type`, `event-meta-type`, `query-payload-type`, `projection-payload-type`, `member-type` | `target-kind` | Each field of a payload, of metadata, of a query, of a projection and of a composite type names a type node. |
| `type-shape` | `one-of` | A type node holds exactly 1 of `memberFields` and `representation`. |

### The requirements and the workspace

The requirements graph has its own profile. A requirement names the nodes of the model in the field `touchesModel`. The profile declares the field as a cross link.

```yaml
crossLinks:
  - { field: touchesModel, graph: model, label: Concerns in the domain model }
```

The workspace file lists the graphs and the views:

```yaml
graphs:
  - { id: req, label: Requirements, graph: requirements/graph, profile: requirements/profile.yaml }
  - { id: model, label: Domain model, graph: model/graph, profile: model/profile.yaml }
views:
  - { id: req, label: Requirements, graph: req }
  - { id: model, label: Domain model, graph: model, layout: { default: layered } }
```

Run `semspec serve --workspace examples/domain-model/workspace.yaml` and open the view Domain model. Select the node `agg-order` to see its state diagram in the details panel. Select the node `flow-place-order` to see its event model. The section of the cross links in a requirement opens the node of the model.

## The document review example

The folder [`examples/document-review`](../../examples/document-review/) models the life of a report in a review process. It uses the same rule types and the same diagram types as the shop example. Every kind, field, edge and property has another name.

| In the shop example | In the review example |
| --- | --- |
| An aggregate with states | A document class with stages |
| A command | An action |
| An event | A record |
| A projection | A review queue |
| `leadsTo` with the property `drivenBy` | `movesTo` with the property `byAction` |
| `initial` and `final` | `isOpening` and `isClosing` |
| A flow with steps | A scenario with beats |
| A type with `memberFields` or a `representation` | A data shape with `memberSlots` or a `valueForm` |

The example is a single graph. Check it with:

```
semspec check --graph examples/document-review/graph --profile examples/document-review/profile.yaml --strict
```

A test shows that no name of either example appears in the source code of Semspec.

## Start with the shop example

```
semspec init --starter domain-model
```

The command writes the files of `examples/domain-model` into the current folder, and the JSON Schema of each kind of both profiles. It writes no file that exists already. Then run:

```
semspec check --workspace workspace.yaml --strict
```

Change the names, the colours and the nodes to fit your system. Keep the rules, and rename the kinds and fields that they name. The profile check refuses a rule that names a kind, an edge or an edge property that the profile does not have. See [`semspec init`](../reference/cli.md#init).
