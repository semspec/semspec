// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The types of the 2 inputs, the profile and the graph, and of the model that the page reads.

export type Role = 'hierarchy' | 'part' | 'linked' | 'check';

// The shape of the box of a node in the Mermaid diagram of the change report.
export const DIAGRAM_SHAPES = ['box', 'rounded', 'stadium', 'subroutine', 'cylinder', 'circle', 'hexagon', 'parallelogram', 'parallelogram-alt', 'trapezoid', 'trapezoid-alt', 'rhombus'] as const;
export type DiagramShape = (typeof DIAGRAM_SHAPES)[number];

// A chip of a node summary. A string names a built-in chip. An object reads a field of the node.
export type ChipSpec =
  | 'lifecycle'
  | 'members'
  | 'coverage'
  | 'verified'
  | 'verifyTypes'
  | 'checkType'
  | { field: string; format?: 'upper'; tone?: ChipTone; template?: string; slice?: number };

export type ChipTone = 'life' | 'muted' | 'count' | 'level' | 'good' | 'warn' | 'plain';

export interface CitationSpec {
  source: string;
  // A dotted path to the display name of the source. A value at the path is the name as written.
  name?: string;
  subtitle?: string;
  parts: { field: string; prefix?: string; wrap?: string }[];
}

export interface ProfileLayout {
  default?: 'layered' | 'grouped' | 'force';
  groupEdge?: string;
  groupBy?: 'parents';
}

export interface KindSpec {
  id: string;
  label: string;
  plural: string;
  prefix?: string;
  role: Role;
  color: { light: string; dark: string };
  // Groups of parent fields. The first group that names a node places the node in the tree.
  parents?: string[][];
  placedUnder?: string;
  unplacedLabel?: string;
  citation?: CitationSpec;
  chips?: ChipSpec[];
  // The shape of the box of a node of this kind in the diagram of the change report. The default depends on the role.
  shape?: DiagramShape;
  // The diagram label of a node starts with the label of the kind and ": ". The value false turns this off for the kind.
  diagramPrefix?: boolean;
  // The class that the kind maps to, as a full IRI or a CURIE. See iri.ts.
  iri?: string;
}

export interface PartSpec {
  kind: string;
  owner: string;
  field: string;
  id: string;
  text: string;
  idPrefixPattern?: string;
  setup?: string;
  scope?: string;
  edge: string;
  sectionTitle?: string;
}

// An object in a node of the owner kind that is a node of its own. 1 node of `kind` is made for
// each distinct value of `id`. The owner gets `edge` to the new node, and `edge` is a parent field.
export interface EmbeddedSpec {
  owner: string;
  // A dotted path to the object in the owner.
  field: string;
  kind: string;
  // The key of the id inside the object. An object needs it. A string or a number in `field` is
  // the id itself, and the new node has no other field.
  id?: string;
  edge: string;
}

export interface CheckTypeSpec {
  key: string[];
  title: string[];
  titlePrefix?: string;
}

export interface CheckSpec {
  kind: string;
  field: string;
  edge: string;
  typeField: string;
  types?: Record<string, CheckTypeSpec>;
  // The fields that the details panel shows for a check.
  detail?: { name: string[]; file?: string; record?: string };
  sectionTitle?: string;
  noneText?: string;
}

// A status that a node carries in 1 field, for example the result of a review. A node with no
// status of its own gets the status of the nodes below it. Each value has a tone: `good`, `warn`
// or `bad`. The profile names exactly 1 value of each tone.
export interface StatusSpec {
  label: string;
  field: string;
  values: { value: string; label: string; tone: StatusTone }[];
  // A list field of a node with a status. The details panel shows it next to the status.
  detail?: { field: string; label: string };
}

// The gap kinds that can fail the check command. A gap that the profile does not list never fails the check.
//   bad-status: a node whose own status has the tone `bad`.
//   no-check: a part with no check.
//   no-source: a node that the provenance of the profile needs a source for, and that has none.
//   unplaced: a node of a kind with `placedUnder` that no parent field places under a node of that kind.
//   unresolved-link: a link that names a node that is not in the graph.
//   broken-cross-link: a cross link that names a node that is not in the other graph of the workspace.
//   missing-deliverable: a node that misses a deliverable that the profile states for its kind.
//   outdated-signoff: a sign-off whose fingerprint differs from the fingerprint of its node.
//   no-signoff: a node of a kind that takes a sign-off and has none.
//   bad-step: a step of an event model that names a node that is not in the graph, or a node whose kind has no lane.
//   bad-transition: a state machine in the fields of its owner that breaks a rule of its diagram: an unknown state or group, a state or group with no name, a repeated name, a repeated transition, a transition out of an end state or into the same state, or a state that no creation transition reaches.
export const GATE_KINDS = ['bad-status', 'no-check', 'no-source', 'unplaced', 'unresolved-link', 'broken-cross-link', 'missing-deliverable', 'outdated-signoff', 'no-signoff', 'bad-step', 'bad-transition'] as const;
export type GateKind = (typeof GATE_KINDS)[number];
// `fail` lists the built-in gate kinds and the ids of the rules of the profile (see `Rule`).
export interface GateSpec {
  fail?: string[];
}

// The rules of the profile. A rule checks a part of the model with 1 generic rule type. The rule types know no
// term of a project: a rule names the kinds, the edges, the fields and the properties.
// The selector `select` picks the nodes that a rule checks. See rules.ts.
export type RuleValue = string | number | boolean;
// A node holds the value in the field, as text or in a list.
export interface RuleField {
  name: string;
  value: RuleValue;
}
export interface RuleSelect {
  kind: string;
  field?: RuleField;
  lifecycle?: string;
  // The kind of the owner node. A node with no owner of this kind is not selected.
  owner?: string;
}
export interface RuleBase {
  // The id is unique. It is a gate kind of `gates.fail`.
  id: string;
  select: RuleSelect;
  // Text that ends the message of each finding.
  message?: string;
}
// The number of selected nodes below each owner node is in a range. `select.owner` is required.
export interface CountRule extends RuleBase {
  type: 'count';
  min?: number;
  max?: number;
  exactly?: number;
  // Counts only the nodes that hold this value.
  where?: RuleField;
}
// Each selected node is reachable from a start node of the same owner along the edges. `select.owner` is required.
export interface ReachableRule extends RuleBase {
  type: 'reachable';
  start: RuleField;
  edges: string[];
}
// A selected node has no outgoing edge of these kinds.
export interface NoOutRule extends RuleBase {
  type: 'no-out';
  edges: string[];
  where?: RuleField;
}
// The 2 nodes of each edge of the kind, and the node that an edge property names, have the same owner. `select.owner` is required.
export interface SameOwnerRule extends RuleBase {
  type: 'same-owner';
  edge: string;
  property?: string;
}
// The 2 nodes of each edge of the kind hold the same entries in the field.
export interface EqualRule extends RuleBase {
  type: 'equal';
  edge: string;
  field: string;
  // The key that identifies an entry that is an object.
  key?: string;
}
// A selected node holds exactly 1 of the fields.
export interface OneOfRule extends RuleBase {
  type: 'one-of';
  fields: string[];
}
// Each entry of the field, or the value of the property of each edge of the kind, names a node of the kind `targetKind`.
export interface TargetKindRule extends RuleBase {
  type: 'target-kind';
  targetKind: string;
  field?: string;
  // The key of the node id in an entry that is an object. The default is `id`.
  key?: string;
  edge?: string;
  property?: string;
}
export const RULE_TYPES = ['count', 'reachable', 'no-out', 'same-owner', 'equal', 'one-of', 'target-kind'] as const;
export type Rule = CountRule | ReachableRule | NoOutRule | SameOwnerRule | EqualRule | OneOfRule | TargetKindRule;

// What a task on a node of 1 kind must deliver. Every part is optional.
//   parts: the node has at least `min` parts.
//   checks: `each-part` means each part of the node has a check. `node` means the node has a check.
//   status: the status of the node (rolled up from the nodes below) is one of these values or tones.
//   fields: these node fields have a value.
//   links: for each edge or cross link field, the node has at least `min` links. `direction` is `out` (the default) or `in`.
//   provenance: the node has the marker and the source that the profile provenance names.
// `skip` is not a deliverable. It lists lifecycle states: a node of the kind in one of these states has no deliverable to meet.
export const DELIVERABLE_KEYS = ['parts', 'checks', 'status', 'fields', 'links', 'provenance'] as const;
export type DeliverableKey = (typeof DELIVERABLE_KEYS)[number];
export interface DeliverableSpec {
  parts?: { min: number };
  checks?: 'each-part' | 'node';
  status?: string[];
  fields?: string[];
  links?: Record<string, { min: number; direction?: 'out' | 'in' }>;
  provenance?: boolean;
  skip?: string[];
}

export type StatusTone = 'good' | 'warn' | 'bad';

// The settings of the decisions that an agent asks for. See decisions.ts.
// `match` holds the parts of 1 routing rule. Every part that is present must hold.
export interface DecisionMatch {
  // The kind of decision that the request states.
  kind?: string;
  // A node that the decision concerns has this value in this field, as text or in a list.
  field?: { name: string; value: string };
  // The decision concerns this node or a node below it in the hierarchy.
  node?: string;
  // Every node that the decision concerns is in this lifecycle state.
  lifecycle?: string;
}

export type DecisionTo = 'agent' | { person: string } | { role: string };

export interface DecisionRule {
  match: DecisionMatch;
  to: DecisionTo;
}

// The names of the node fields that the answer of a decision writes. A name that is left out has the default of DEFAULT_DECISION_FIELDS.
export interface DecisionFieldNames {
  options?: string;
  choice?: string;
  reason?: string;
  takenBy?: string;
  by?: string;
  at?: string;
  askedBy?: string;
  decisionKind?: string;
}

export interface DecisionsSpec {
  // The kind of the decision nodes. It is a kind of the profile.
  kind: string;
  // The event log, relative to the folder of the profile file.
  log: string;
  // The folder of the node files, relative to the graph folder.
  folder: string;
  // The link field of the decision node that names the nodes the decision concerns. It is one of `links`.
  links: string;
  fields?: DecisionFieldNames;
  // The first rule that matches a decision routes it. A decision that no rule matches goes to a person.
  routing?: DecisionRule[];
  // The marker codes of the provenance of a decision node, when the profile has a provenance marker.
  marker?: { agent?: string; person?: string };
}

// The names of the fields of 1 sign-off entry. A name that is left out has the default of DEFAULT_SIGNOFF_ENTRY_FIELDS.
// `comment` is used by the entries of a return for revision only.
export interface SignoffEntryFields {
  name?: string;
  email?: string;
  date?: string;
  fingerprint?: string;
  comment?: string;
}

// The settings of the sign-off of a node. See signoff.ts.
export interface SignoffSpec {
  // The kinds that take a sign-off.
  kinds: string[];
  // The list field of the node that holds the sign-off entries.
  field: string;
  // The list field of the node that holds the entries of the returns for revision. The default is `returns`.
  returnField?: string;
  entry?: SignoffEntryFields;
  fingerprint?: {
    // The node fields that go into the fingerprint. The default is the statement fields of the profile.
    fields?: string[];
    // The text, the id and the checks of each part go into the fingerprint. The default is true.
    parts?: boolean;
    // A hash of each test file goes into the evidence part of the fingerprint. The default is false.
    testFiles?: boolean;
  };
  // The codes of the provenance marker that the review lists as needing a look. Each is a code of the marker vocabulary.
  // The default is the code `inferred`, when the vocabulary has it. It needs `provenance.marker`.
  reviewMarkers?: string[];
}

// A sign-off entry with its state. `current` means the fingerprint of the entry equals the fingerprint of the node.
export interface SignoffEntryState {
  name: string;
  email: string;
  date: string;
  fingerprint: string;
  state: 'current' | 'outdated';
}

// An entry of a return for revision with its state. `open` means the fingerprint of the entry equals the fingerprint of the node.
// `answered` means the node changed after the return.
export interface ReturnEntryState {
  name: string;
  email: string;
  date: string;
  fingerprint: string;
  comment: string;
  state: 'open' | 'answered';
}

// The sign-offs of a node. `fingerprint` is the fingerprint of the node now. `signed` is true when 1 entry is current.
// `returns` holds the returns for revision of the node.
export interface NodeSignoff {
  fingerprint: string;
  entries: SignoffEntryState[];
  returns: ReturnEntryState[];
  signed: boolean;
}

// What a person decides for a node in a review.
export type SignoffAction = 'signoff' | 'return';

// A pending decision. It stays in the pending file of the repository until the commit.
// `graph` is the path of the graph in the repository. `fingerprint` is the fingerprint of the node as the person saw it.
export interface SignoffDecision {
  graph: string;
  node: string;
  // 'state' is a change of the lifecycle state. It has its own place in the pending file, apart from a sign-off or a return of the same node.
  action: SignoffAction | 'state';
  // The reason of a return. A return needs it. A sign-off has none.
  comment?: string;
  // The new lifecycle state. Only an action 'state' has it.
  state?: string;
  // The lifecycle state that the person saw before the change. Only an action 'state' has it. The commit refuses the change when the node has another state then.
  from?: string;
  name: string;
  email: string;
  // A UTC time with seconds, for example 2026-01-31T09:30:00Z.
  time: string;
  fingerprint: string;
}

// A pending decision as the endpoint of serve lists it. `file` is the node file in the repository.
// `clean` is false when the file has changes that git does not hold in HEAD. Such a file takes no commit.
export interface SignoffPendingItem {
  node: string;
  action: SignoffAction | 'state';
  comment?: string;
  // The new lifecycle state of an action 'state'.
  state?: string;
  // The lifecycle state that the person saw before the change.
  from?: string;
  name: string;
  email: string;
  time: string;
  fingerprint: string;
  file: string;
  clean: boolean;
  // Why the decision cannot be committed now, when it cannot.
  problem?: string;
}

// The sign-off part of 1 graph of the server.
export interface SignoffGraphPayload {
  id: string;
  label: string;
  pending: SignoffPendingItem[];
  // The git identity of the repository of this graph, or why there is none. They are set only when they differ from the
  // `person` or the `personError` of the whole answer, as for a graph in another repository.
  person?: { name: string; email: string };
  personError?: string;
  // The ids of the nodes whose file has changes that git does not hold in HEAD.
  changed: string[];
  error?: string;
}

// The answer of `GET /api/signoff`. `person` is the git identity of the repository.
export interface SignoffPayload {
  person?: { name: string; email: string };
  // Why there is no person: what the user must set in git.
  personError?: string;
  graphs: SignoffGraphPayload[];
}

// The body of `POST /api/signoff/decide`.
export interface SignoffDecideBody {
  graph: string;
  node: string;
  action: SignoffAction;
  comment?: string;
  // The fingerprint of the node as the page showed it. serve refuses the decision when the node has another fingerprint now.
  fingerprint?: string;
}

// The body of `POST /api/signoff/withdraw`.
export interface SignoffWithdrawBody {
  graph: string;
  node: string;
  // 'state' withdraws the pending state change of the node. With no action, the call withdraws the sign-off or the return.
  action?: 'state';
}

// The body of `POST /api/signoff/state`.
export interface SignoffStateBody {
  graph: string;
  node: string;
  // The new lifecycle state. The profile names the allowed states.
  state: string;
  // The lifecycle state that the page showed. serve refuses the change when the node has another state now.
  from: string;
  // The fingerprint of the node as the page showed it. serve refuses the change when the node has another fingerprint now.
  fingerprint: string;
}

// A lifecycle change that a commit made, with the state before and after.
export interface SignoffStateChange {
  node: string;
  from: string;
  to: string;
}

// The state of the sign-off of a node: signed (1 entry is current), outdated (entries, none current) or none (no entry).
export type SignoffState = 'signed' | 'outdated' | 'none';

// The badge of a node: the state and its text, for example "Signed off by Ada Example on 2026-01-31".
export interface SignoffBadge {
  state: SignoffState;
  text: string;
}

// The changes of a node since the commit that added 1 out-of-date sign-off entry.
// `fields` and `conditions` have the shape of the diff of the Changes mode. `commit` is missing when no commit holds the entry.
export interface SignoffSinceEntry {
  name: string;
  email: string;
  date: string;
  fingerprint: string;
  commit?: string;
  fields: FieldChange[];
  conditions: ConditionChange[];
  // Why the changes are not known, when they are not.
  problem?: string;
}

// The answer of `GET /api/signoff/since`: 1 item for each out-of-date entry of the node.
export interface SignoffSincePayload {
  graph: string;
  node: string;
  entries: SignoffSinceEntry[];
}

// The answer of `POST /api/signoff/decide`.
export interface SignoffDecideResult {
  graph: string;
  decision: SignoffPendingItem;
}

// The commit that the commit endpoint or the command makes.
export interface SignoffCommitResult {
  commit: string;
  signedOff: string[];
  returned: string[];
  // The lifecycle changes of the commit. The key is there only when the commit has a change.
  stateChanged?: SignoffStateChange[];
  // Problems after the commit, for example a node file that changed while the commit ran.
  warnings: string[];
}

// A filter on a list field or a text field of a node.
export interface FieldFilterSpec {
  field: string;
  label: string;
  // A label for a value. A value with no label shows as it is.
  values?: Record<string, string>;
  // The picker groups the values by the text before the first separator.
  groupBy?: string;
  // `keys` takes the values from the keys of the objects in the list field.
  from?: 'keys';
}

export interface PropertySpec {
  label: string;
  field: string;
  format?: 'upper' | 'list' | 'code' | 'yesno';
}

export interface DetailsSpec {
  properties?: PropertySpec[];
  statementTitle?: Record<string, string>;
  textSections?: { title: string; field: string; kinds?: string[] }[];
  // A list field as cards. `primary` is the heading and `secondary` is the text of a card. Both are keys of the object.
  // `rows` are lines under the text: a label and a dotted path in the object. `kinds` limits the section to these node kinds.
  optionSections?: { title: string; field: string; primary: string; secondary: string; secondaryPrefix?: string; kinds?: string[]; rows?: { label: string; path: string }[] }[];
  sourceSections?: { title: string; field: string; name: string; section?: string; url?: string; retrieved?: string }[];
  objectLists?: { title: string; field: string; badge: string; value: string[]; suffix?: string; suffixSeparator?: string }[];
  // A list of tagged objects, 1 key each. `labels` maps "<tag>.<key>" and "<tag>" to a label.
  // `linkKey` names an inner key whose value is a URL. It links the line of its entry and gives no line.
  taggedLists?: { title: string; field: string; labels?: Record<string, string>; linkKey?: string }[];
  citations?: {
    kind: string;
    title: string;
    rows: { label: string; path: string; template?: string; link?: boolean }[];
    anchor?: string;
    url?: string;
  }[];
}

// A field that points into another graph of the workspace. The field holds 1 node id or a list of node ids
// of the target graph. The field can also be an `embedded` field. `graph` is the id of the target graph in the workspace file.
export interface CrossLinkSpec {
  field: string;
  graph: string;
  label: string;
}

// A link from a node or a check to an outside tool. The template is a URL with placeholders such as
// `{story.id}`. A placeholder reads a field of the node or of the check by its dotted path.
//   kinds: the spec applies to nodes of these kinds.
//   checkTypes: the spec applies to checks of these types.
//   With neither key, the spec applies to every node and every check.
//   field: the link shows only when this field has a value.
export interface ExternalLinkSpec {
  label: string;
  template: string;
  kinds?: string[];
  checkTypes?: string[];
  field?: string;
}

// A filled link: the label of the spec and an http or https URL.
export interface ExternalLink {
  label: string;
  url: string;
}

// The type of an edge property. `date` is an ISO date string: YYYY, YYYY-MM or YYYY-MM-DD.
export type PropertyType = 'string' | 'number' | 'boolean' | 'date';

// The declaration of one edge name. `labels` is [reading from the source, reading from the target].
// `down` marks an edge whose target is the more general node. `target` is the key of the node id in
// an object of a link field (default "id"). `from` and `to` are the kinds of the source node and of
// the target node that an edge of this name may join. `properties` declares the properties of an edge.
export interface EdgeSpec {
  labels: [string, string];
  down?: boolean;
  target?: string;
  from?: string[];
  to?: string[];
  properties?: Record<string, { type: PropertyType; required?: boolean; vocabulary?: string; iri?: string }>;
  // The property that the edge name maps to, as a full IRI or a CURIE. See iri.ts.
  iri?: string;
}

// The IRIs of a profile. `base` starts the IRI of each node and of each minted term. `prefixes` maps a prefix
// to a namespace IRI, so a CURIE in an `iri` of the profile has a meaning. `field` names a node field that holds
// the IRI of the node.
export interface IriSpec {
  base?: string;
  prefixes?: Record<string, string>;
  field?: string;
}

// Provenance: where a fact comes from. The same fields apply to a node, to an edge property and to a
// refs item. See provenance.ts for the mapping to W3C PROV-O. Every part is optional.
export interface ProvenanceSpec {
  // The label of the filter by marker. The default is "Provenance".
  label?: string;
  // The field of the marker, and the vocabulary that holds its codes.
  marker?: { field: string; vocabulary: string };
  // The field of the source. With `kind`, the field holds the id of a node of that kind, and the model makes
  // an edge from the node to the source node. `edge` names that edge (default "derivedFrom").
  source?: { field: string; kind?: string; edge?: string };
  retrieved?: string;
  agent?: string;
  note?: string;
  // The marker codes whose node or edge must have a source.
  requireSource?: string[];
}

// A concept of a vocabulary. It maps to skos:Concept: `code` to skos:notation, `label` to
// skos:prefLabel, `definition` to skos:definition, `broader` to skos:broader (the code of another
// concept of the scheme) and `altLabels` to skos:altLabel. Only a code is a valid value of a field.
export interface Concept {
  code: string;
  label: string;
  definition?: string;
  broader?: string;
  altLabels?: string[];
  // Sorts the concepts in a list. A concept with no order comes after the ones with an order.
  order?: number;
  iri?: string;
}

// A vocabulary maps to skos:ConceptScheme.
export interface Vocabulary {
  label: string;
  definition?: string;
  iri?: string;
  concepts: Concept[];
}

// A vocabulary in a profile file: inline, or in a file next to the profile.
export type VocabularyInput = Vocabulary | { file: string };

// One refs field. `target` is the key of the node id in an item and `note` is the key of the edge
// note. `many` is the key of a boolean in an item. When it is true, the note gets the suffix `[]`.
export interface RefsSpec {
  field: string;
  target: string;
  note: string;
  many?: string;
}

// A profile as a file holds it: `refs` is 1 entry or a list.
export type ProfileInput = Omit<Profile, 'refs' | 'vocabularies'> & { refs?: RefsSpec | RefsSpec[]; vocabularies?: Record<string, VocabularyInput> };

export interface SearchSpec {
  synonymFields?: string[];
  fields?: string[];
  boost?: Record<string, number>;
  // The optional model for meaning search. See `EmbeddingConfig`. A workspace file can set it too, and then it wins.
  embeddings?: import('./embed.js').EmbeddingConfig;
}

// The settings of the spec command. `roots` names the kinds of the root nodes that get a default document.
// `presets` names sets of marker options. A marker uses a set with `use=<name>`.
export interface SpecSpec {
  roots?: string[];
  presets?: Record<string, Record<string, string | number | boolean | (string | number)[]>>;
}

// The Mermaid diagram types that a profile can declare.
export const DIAGRAM_TYPES = ['state', 'eventmodeling'] as const;
export type DiagramType = (typeof DIAGRAM_TYPES)[number];

// The lanes of an event model. A step is drawn in the lane of its node.
export const EVENT_LANES = ['ui', 'command', 'event', 'readmodel', 'processor'] as const;
export type EventLane = (typeof EVENT_LANES)[number];

// The map of a state diagram. It has 1 of 2 modes. A map uses 1 mode and never both.
// Node mode: the states are the nodes of `kind` below the owner (along the parent fields).
// A transition is an edge of the name `edge` between 2 states. The edge property `label` is its label.
// A state with a true value in the field `start` gets a start arrow. A true value in `end` gives an end mark.
// The field `parent` of a state names its parent state. A diagram with no `parent` is flat.
// Inline mode: the owner holds the machine in list fields. Each name below is a key of the objects in the list field.
// `states.name` is the key of the state name, `states.end` marks an end state, `states.group` names the group of a state.
// `groups` lists the groups of the states in drawing order, with the key of the name and of the title.
// `transitions.from` and `transitions.to` name the states. A transition with no `from` value starts at the start mark.
// `transitions.label` holds a value that names a node, such as an event, or a plain text. `transitions.note` is an extra line.
// `labelField` is the field of the node that the label names whose text is the label. `splitAfter` is a field of the owner.
// When the label text starts with that field and is longer, the label breaks the line after that part.
// `notation` is `state` (stateDiagram-v2, the default) or `flowchart` (a Mermaid flowchart from top to bottom).
export interface StateDiagramMap {
  kind?: string;
  edge?: string;
  label?: string;
  start?: string;
  end?: string;
  parent?: string;
  states?: { field: string; name: string; end?: string; group?: string };
  groups?: { field: string; name: string; title: string };
  transitions?: { field: string; from: string; to: string; label: string; note?: string };
  labelField?: string;
  splitAfter?: string;
  notation?: 'state' | 'flowchart';
}

// The notations of a state diagram.
export const STATE_NOTATIONS = ['state', 'flowchart'] as const;

// The map of an event model. The owner is the flow node. The list field `steps` of the owner holds the steps in time order.
// A step is an object. The key `node` holds the id of its node. The optional key `data` holds example data.
// `lanes` maps the kind of a node to a lane. A step whose node has a kind with no lane is a finding of the check.
// A node with a list field `fields.list` gives a data block with the name (key `fields.name`) and the type (key `fields.type`) of each field.
// `rowLabels` names the 3 rows of the drawing. `ui` is the row of the ui and processor steps, `command` the row of the command and
// readmodel steps, and `event` the row of the event steps. A row with no name keeps the label of the renderer.
export interface EventModelMap {
  steps: string;
  node: string;
  data?: string;
  lanes: Record<string, EventLane>;
  fields?: { list: string; name: string; type: string };
  rowLabels?: RowLabels;
}

// The names of the 3 rows of an event model.
export const ROW_KEYS = ['ui', 'command', 'event'] as const;
export type RowLabels = { [K in (typeof ROW_KEYS)[number]]?: string };

// A diagram of the profile. The kind `owner` owns the diagram. The key `state` or `eventmodeling` holds the map of the type.
export interface DiagramSpec {
  id: string;
  label: string;
  type: DiagramType;
  owner: string;
  state?: StateDiagramMap;
  eventmodeling?: EventModelMap;
}

export interface Profile {
  // The name of the project, shown as secondary text.
  project: string;
  // `defaultKind` is the kind of a node with no value in the `kind` key.
  // `markdown` turns on the reading of `*.md` files in a graph folder. `body` is the field that gets the text after the front matter.
  // `origin` names the field that holds the path of the file a node was copied from. The Source section shows that file.
  source: { nodes: string; id: string; kind: string; defaultKind?: string; markdown?: { body: string }; origin?: string };
  fields: { title: string[]; idPrefixPattern?: string; statement: string[]; level?: string; delivery?: string; decided?: string };
  lifecycle: {
    field: string;
    fallback: string;
    byKind?: Record<string, string>;
    states?: Record<string, { muted?: boolean }>;
  };
  kinds: KindSpec[];
  // Edge declarations, by edge name.
  edges: Record<string, EdgeSpec>;
  links?: string[];
  // Links into other graphs. They are not edges of this graph.
  crossLinks?: CrossLinkSpec[];
  // Fields that hold a list of objects, each with the id of a node and a note. A profile file holds
  // 1 entry or a list of entries. `normalise` makes the list.
  refs?: RefsSpec[];
  supersededBy?: string;
  linkedScopeEdges?: string[];
  parts?: PartSpec[];
  embedded?: EmbeddedSpec[];
  checks?: CheckSpec;
  // The links to outside tools. See `ExternalLinkSpec`.
  externalLinks?: ExternalLinkSpec[];
  status?: StatusSpec;
  // Local test evidence. The record and root are relative to the profile. The inputs and the report paths are relative to root.
  evidence?: EvidenceSpec;
  // The alias of `evidence` with 1 JUnit adapter and the key rule class and method.
  verification?: { record: string; root: string; inputs: string[]; exclude?: string[]; classField: string; methodField: string };
  fieldFilters?: FieldFilterSpec[];
  // Vocabularies by scheme id. The command line tool reads the ones that name a file.
  vocabularies?: Record<string, Vocabulary>;
  // The scheme of a field, by field path. The field is a node field, the lifecycle field or a field filter field.
  fieldVocabularies?: Record<string, string>;
  provenance?: ProvenanceSpec;
  // The property that a node field maps to, by field name, as a full IRI or a CURIE.
  fieldIris?: Record<string, string>;
  iri?: IriSpec;
  // The words that the search reads. `synonymFields` name node fields with words that mean the same as the title. `fields`
  // name more node fields to read. `boost` sets the weight of a field. The built-in names are id, title, sub, statement and parts.
  search?: SearchSpec;
  // The gates of the check command. See `GateSpec`.
  gates?: GateSpec;
  // The rules that check the model. See `Rule`.
  rules?: Rule[];
  // The settings of the spec command. See `SpecSpec`.
  spec?: SpecSpec;
  // What a task on a node of a kind must deliver, by kind id. See `DeliverableSpec`.
  deliverables?: Record<string, DeliverableSpec>;
  facets?: { groupKind: string; groupLabel: string };
  entry?: { kind: string; childKind: string; title: string; countLabel: string };
  groups?: { hierarchy: string };
  details?: DetailsSpec;
  // The layout of the Graph and Cards views. `groupEdge` names the edge whose target is the container of its source.
  // `groupBy: 'parents'` nests each node in the parent that the parents rule of its kind picks. It wins over `groupEdge`.
  layout?: ProfileLayout;
  // The decisions that an agent asks for through the MCP server. See `DecisionsSpec`.
  decisions?: DecisionsSpec;
  // The sign-off of a node by a person. See `SignoffSpec`.
  signoff?: SignoffSpec;
  // The Mermaid diagrams of parts of the graph. See `DiagramSpec` and diagrams.ts.
  diagrams?: DiagramSpec[];
}

// A graph is a list of nodes. Each node has an id, a kind and any other fields.
// The profile says which fields name other nodes.
export type RawNode = { id?: string; [field: string]: unknown };
export type Graph = { [key: string]: unknown };

// The rules that join a result to a check. The fields name where the check holds each part of the key.
// A field that the profile leaves out has the name of the part: class, method, file, name.
export type EvidenceRule = 'class-method' | 'file-name' | 'file-titlepath';

export interface EvidenceKeyRule {
  rule: EvidenceRule;
  class?: string;
  method?: string;
  file?: string;
  // With the rule file-titlepath, this field of the check holds the title path. Its parts are joined with the separator.
  name?: string;
  // Joins the titles of a title path. The default is " > ".
  separator?: string;
}

export interface EvidenceAdapterSpec {
  adapter: string;
  // The report files or folders that the adapter reads, relative to root.
  reports?: string[];
  // The check types that the adapter answers. Without it, the adapter answers every check type.
  checkTypes?: string[];
  key: EvidenceKeyRule;
}

export interface EvidenceSpec {
  record: string;
  root: string;
  inputs: string[];
  exclude?: string[];
  // What a load gives when the evidence is stale or absent. The default is 'not-run': every condition is not-run.
  // With 'authored', the load keeps the authored status and writes a warning.
  fallback?: 'not-run' | 'authored';
  adapters: EvidenceAdapterSpec[];
}

export interface VNode {
  id: string;
  kind: string;
  title: string;
  sub: string;
  lifecycle: string;
  delivery: string;
  level: string;
  statement: string;
  parents: string[];
  up: string[];
  cov?: { parts: number; verified: number };
  // The status value of the node itself, when the profile has a status and the node names a known value.
  // With derived evidence, this is the derived status of a condition. A node above the conditions has none.
  status?: string;
  // The status value that the graph file holds. It is set only when the model has derived evidence.
  authoredStatus?: string;
  // The status value that the evidence gives to a condition.
  derivedStatus?: string;
  // The fields of the graph node that the details panel reads.
  d: Record<string, any>;
  // The change against the base, set by the page in the Changes mode. A node with no value is unchanged.
  change?: NodeChange;
  // True for a node that the base has and the current graph lacks. The page adds it in the Changes mode.
  removed?: boolean;
  // The sign-offs of the node with their state. Set only when the profile has the key `signoff` and the kind takes a sign-off.
  signoff?: NodeSignoff;
  // The fingerprint of the node, for a state change. Set when the profile has the key `signoff` and the kind is no part and no check.
  fingerprint?: string;
}

// The change of a node against a base: new, changed or removed. A node that is not in the diff is unchanged.
export type NodeChange = 'new' | 'changed' | 'removed';

// A field of a changed node. `base` and `value` are the JSON values of the base and of the current graph.
export interface FieldChange {
  field: string;
  base?: unknown;
  value?: unknown;
}

// A condition that the change adds, changes or removes. It sits under the id of its owner.
export interface ConditionChange {
  // The id of the condition node: the owner id, `#` and the name.
  id: string;
  name: string;
  change: NodeChange;
  text: string;
  // The text and the status label of the base, for a changed condition.
  baseText?: string;
  status: string | null;
  baseStatus?: string | null;
  checks: string[];
}

// The change of 1 graph against its base, as the page holds it. It lists only the changed items.
export interface GraphDiff {
  // The change of each node and condition that is new or changed, and of each removed node, by id.
  nodes: Record<string, NodeChange>;
  // The removed nodes with their fields from the base.
  removed: VNode[];
  // The edges of the base that touch a removed node.
  removedEdges: VEdge[];
  // The changed fields of each changed node, by id.
  fields: Record<string, FieldChange[]>;
  // The condition changes, by the id of the owner.
  conditions: Record<string, ConditionChange[]>;
}

// The diff part of a page: the base, whether the page can choose another base and the diff of each graph, by graph id.
export interface PageDiff {
  base: string | null;
  choose: boolean;
  graphs: Record<string, GraphDiff>;
  // The diff of a view that has its own model, by view id. A view with its own parents rule or profile has its own removed nodes.
  // A view with no entry uses the diff of its graph.
  views?: Record<string, GraphDiff>;
  // The warnings of the base reader.
  warnings?: string[];
  // Set when the base cannot be read.
  error?: string;
}

export interface VEdge {
  s: string;
  t: string;
  k: string;
  n?: string;
  // The properties of the edge.
  p?: Record<string, unknown>;
}

// A link from a node of this graph to a node of another graph. `t` may name no node.
export interface CrossLink {
  s: string;
  field: string;
  graph: string;
  t: string;
}

export interface Model {
  profile: Profile;
  // True when the conditions of the graph carry a derived status. Set only then.
  derived?: boolean;
  nodes: VNode[];
  edges: VEdge[];
  unresolved: { s: string; t: string; k: string }[];
  // The links to other graphs, in the order of the nodes and of the profile.
  crossLinks: CrossLink[];
  unplaced: string[];
  stats: { unplaced: number; unplacedLive: number };
  disclosure: Record<string, unknown>;
  problems: number;
  // The file of each node, by node id: a path relative to the workspace file, or to the profile in the single graph form.
  // The CLI sets it. A node that comes from no file has no entry.
  files?: Record<string, string>;
}

export interface Index {
  profile: Profile;
  byId: Map<string, VNode>;
  children: Map<string, string[]>;
  scopeChildren: Map<string, string[]>;
  out: Map<string, VEdge[]>;
  inc: Map<string, VEdge[]>;
  // The outgoing cross links of each node.
  crossOut: Map<string, CrossLink[]>;
  model: Model;
  moduleCache: Map<string, Set<string>>;
  statusCache: Map<string, Set<string>>;
  carrierCache: Map<string, Set<string>>;
  fieldCache: Map<string, Map<string, boolean>>;
  unplaced: Set<string>;
}

export interface Filters {
  q: string;
  kinds: string[];
  lifecycles: string[];
  deliveries: string[];
  modules: string[];
  statuses: string[];
  // The selected markers of the provenance filter. '' selects the nodes without a marker.
  markers?: string[];
  // The selected values of each field filter, by field. '' selects the nodes without a value.
  fields?: Record<string, string[]>;
  // The selected changes of the Changes mode: new, changed, removed or unchanged.
  changes?: string[];
  // The selected sign-off states: signed, outdated or none. A node of a kind that takes no sign-off matches none of them.
  signoffs?: string[];
}

export interface Walk {
  shown: Set<string>;
  intro: Map<string, Set<string>>;
}

export interface Chip {
  text: string;
  tone: ChipTone;
  struck?: boolean;
}

export interface Summary {
  kind: string;
  title: string;
  sub: string;
  id: string;
  muted: boolean;
  chips: Chip[];
  // The sign-off badge of a node of a kind that takes a sign-off.
  signoff?: SignoffBadge;
}

// The status of a node: its own value, or the roll-up of the nodes below it.
// `counts` holds the number of nodes with a status of their own, for each value.
// `value` is null when no node with a status is below the node.
export interface NodeStatus {
  value: string | null;
  tone: StatusTone | null;
  counts: Record<string, number>;
  total: number;
}

export interface Groups {
  edge: { k: string; dir: 'in' | 'out'; count: number }[];
  kind: { kind: string; count: number }[];
  total: number;
}
