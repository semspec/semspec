// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The tools of the MCP server. Each tool maps its input to 1 function of the core.
import Ajv from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { DECISION_STATUSES, DEFAULT_LIMIT, QueryError, TONES, decisionNode, decisionNodeProblems, foldDecisions, planDecisionRequest, coverage, coverageMarkdown, describeSchema, diffGraphs, diffMarkdown, gaps, graphById, impact, indexGraphs, kindSchemas, nodeDetail, searchSemantic, SEARCH_MODES, slice, sliceMarkdown, DEFAULT_SLICE_BUDGET, MAX_SLICE_DEPTH, trace, validateNode, walk, MAX_WALK_DEPTH, type Decision, type DecisionEvent, type DecisionOption, type DecisionRequest, type DecisionStatus, type GraphIndex, type Graph, type StatusTone, type StatusSource, type SearchMode, type SearchResult, type SemanticSource, type Model, type Profile } from '@semspec/core';

// A graph as the loader returns it. `graph` is the raw graph, and `profile` is the profile with its vocabulary files read.
export interface LoadedGraph {
  id: string;
  label: string;
  graph: Graph;
  profile: Profile;
  model: Model;
  // The model and the index of vectors for the meaning search. Missing when the graph has no embedding setting.
  embedding?: SemanticSource;
  // Reads the raw graph at a git revision of the repository of the graph. Missing when the server cannot read a base version.
  readBase?: (revision: string) => { graph: Graph; warnings: string[] };
  // Where the graph and its profile are. The decision store needs it. Missing when the loader does not know it.
  location?: { graphPath: string; profileDir: string; exclude?: string[] };
}

// What the decision tools need from the outside. The cli implements it with files. The tools do no file I/O.
export interface DecisionStore {
  // The time of now, as an ISO 8601 text.
  now(): string;
  // The events of the decision log of a graph, in the order of the log.
  read(graph: LoadedGraph): DecisionEvent[];
  // Appends events to the log. With `node`, it writes the decision node first.
  // It refuses before any write when the graph cannot take node files.
  append(graph: LoadedGraph, events: DecisionEvent[], node?: { id: string; data: Record<string, unknown> }): void;
  // Runs `fn` as the only writer of the log of a graph, across processes. The read, the plan and the write of a request all happen inside `fn`.
  // It throws when it cannot get the lock in a short time.
  locked<T>(graph: LoadedGraph, fn: () => T): T;
}

export interface Loaded {
  title: string;
  graphs: LoadedGraph[];
  warnings: string[];
}

// Reads the inputs. It throws an error with a clear message when an input is not valid.
export type Loader = () => Loaded;

export const MAX_LIMIT = 500;

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  // A tool that calls a model returns a promise. All others return the answer.
  run(loaded: Loaded, graphs: GraphIndex[], args: Record<string, unknown>, store?: DecisionStore): unknown;
}

const graphProp = { type: 'string', description: 'The id of the graph in the workspace. The default is the first graph.' };
const limitProp = { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `The most items in a list. The default is ${DEFAULT_LIMIT}. An answer says in "truncated" when it cuts a list.` };

function text(args: Record<string, unknown>, name: string, required: boolean): string | undefined {
  const v = args[name];
  if (v === undefined || v === null) {
    if (required) throw new QueryError(`The input "${name}" is required.`);
    return undefined;
  }
  if (typeof v !== 'string' || (required && !v)) throw new QueryError(`The input "${name}" must be a text${required ? ' that is not empty' : ''}.`);
  return v;
}

function whole(args: Record<string, unknown>, name: string, fallback: number, max: number): number {
  const v = args[name];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) throw new QueryError(`The input "${name}" must be a whole number from 1 to ${max}.`);
  return v;
}

function list(args: Record<string, unknown>, name: string): string[] | undefined {
  const v = args[name];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new QueryError(`The input "${name}" must be a list of texts.`);
  return v as string[];
}

// Parses the text of a node, as YAML or JSON.
function parseNode(source: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = parse(source);
  } catch (e) {
    throw new QueryError(`The node is not valid YAML or JSON: ${(e as Error).message.split('\n')[0]}`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new QueryError('The node must be 1 object with fields.');
  return value as Record<string, unknown>;
}

// The problems of a node against the JSON Schema of its kind.
function schemaProblems(profile: Profile, node: Record<string, unknown>): string[] {
  const kind = node[profile.source.kind] ?? profile.source.defaultKind;
  const schema = typeof kind === 'string' ? kindSchemas(profile)[kind] : undefined;
  if (!schema) return [];
  const check = new Ajv({ allErrors: true, strict: false }).compile(schema);
  if (check(node)) return [];
  return (check.errors ?? []).map((e) => `The node${e.instancePath} ${e.message}`);
}


const NO_DECISIONS = (id: string) => `The profile of the graph "${id}" has no key "decisions", so the decision tools are off. Add the key "decisions" to the profile to turn them on. See docs/guide/decisions.md.`;

function decisionStoreOf(store: DecisionStore | undefined): DecisionStore {
  if (!store) throw new QueryError('This server has no decision store, so the decision tools are off.');
  return store;
}

// The graph of a decision tool: it needs the key "decisions" in its profile.
function decisionGraph(loaded: Loaded, graphs: GraphIndex[], id: string | undefined) {
  const g = graphById(graphs, id);
  const source = loaded.graphs.find((x) => x.id === g.id)!;
  if (!source.profile.decisions) throw new QueryError(NO_DECISIONS(g.id));
  return { g, source, spec: source.profile.decisions };
}

function objectList(args: Record<string, unknown>, name: string): Record<string, unknown>[] {
  const v = args[name];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'object' || x === null || Array.isArray(x))) throw new QueryError(`The input "${name}" must be a list of objects.`);
  return v as Record<string, unknown>[];
}

function requestOf(args: Record<string, unknown>): DecisionRequest {
  const options: DecisionOption[] = objectList(args, 'options').map((o) => {
    if (typeof o.id !== 'string' || typeof o.label !== 'string' || (o.description !== undefined && typeof o.description !== 'string')) throw new QueryError('Each option needs an "id" and a "label" as text. A "description" is optional.');
    return { id: o.id, label: o.label, ...(o.description ? { description: o.description } : {}) };
  });
  const rec = args.recommended;
  if (typeof rec !== 'object' || rec === null || Array.isArray(rec) || typeof (rec as Record<string, unknown>).option !== 'string' || typeof (rec as Record<string, unknown>).reason !== 'string') {
    throw new QueryError('The input "recommended" must be an object with "option" (the id of an option) and "reason" as text.');
  }
  if (typeof args.blocking !== 'boolean') throw new QueryError('The input "blocking" is required. It must be true or false.');
  return {
    agent: text(args, 'agent', true)!,
    question: text(args, 'question', true)!,
    options,
    recommended: { option: (rec as Record<string, string>).option, reason: (rec as Record<string, string>).reason },
    concerns: list(args, 'concerns') ?? [],
    kind: text(args, 'kind', false),
    blocking: args.blocking,
    meanwhile: text(args, 'meanwhile', false),
  };
}

// 1 decision as the tools show it. A list leaves out the fields that only 1 decision needs.
function decisionView(graph: string, d: Decision, full: boolean) {
  return {
    graph,
    id: d.id,
    status: d.status,
    question: d.question,
    ...(d.kind ? { kind: d.kind } : {}),
    concerns: d.concerns,
    askedBy: d.askedBy,
    ...(d.route ? { route: d.route } : {}),
    ...(d.answer ? { answer: d.answer } : {}),
    ...(full ? { options: d.options, recommended: d.recommended, blocking: d.blocking, ...(d.meanwhile ? { meanwhile: d.meanwhile } : {}), askedAt: d.askedAt, history: d.history } : {}),
  };
}

export const TOOLS: Tool[] = [
  {
    name: 'schema',
    description: 'Describe the profile of a graph: the kinds, the edges with their properties, the vocabularies with their codes, the provenance fields and the cross links. With "kind", return the JSON Schema of that kind.',
    inputSchema: { type: 'object', properties: { graph: graphProp, kind: { type: 'string', description: 'A kind id. The answer is then the JSON Schema of this kind.' } }, additionalProperties: false },
    run: (loaded, graphs, args) => {
      const g = graphById(graphs, text(args, 'graph', false));
      return { graph: g.id, ...describeSchema(g.index.profile, text(args, 'kind', false)) };
    },
  },
  {
    name: 'search',
    description:
      'Find nodes by words. The tool ranks the nodes with BM25 over the id, title, statement, parts and coded labels, and widens the query with the synonyms of the profile. When the user configured an embedding model and built an index, the tool also ranks by meaning and merges both rankings (mode "hybrid"). It searches all graphs unless "graph" is set. Each hit has the kind, the parent, the status and a snippet with the matched words in ** marks. "notes" says when the model did not answer and the ranking used keywords only.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The words to find, as a question or as keywords.' },
        graph: { type: 'string', description: 'The id of 1 graph. The default is all graphs.' },
        kinds: { type: 'array', items: { type: 'string' }, description: 'Return only nodes of these kinds.' },
        lifecycles: { type: 'array', items: { type: 'string' }, description: 'Return only nodes in these lifecycle states.' },
        statuses: { type: 'array', items: { type: 'string' }, description: 'Return only nodes with these status values.' },
        scope: { type: 'string', description: 'The id of a node. Return only nodes in the scope of this node.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `The most hits. The default is ${DEFAULT_LIMIT}. The answer has "truncated" when it cuts the hits.` },
        mode: { type: 'string', enum: SEARCH_MODES, description: 'keyword: words only. vector: meaning only. hybrid: both. The default is hybrid when an index exists, and keyword when none exists.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    run: (loaded, graphs, args) => {
      const query = text(args, 'query', true)!;
      const mode = text(args, 'mode', false) as SearchMode | undefined;
      if (mode !== undefined && !SEARCH_MODES.includes(mode)) throw new QueryError(`The input "mode" must be one of: ${SEARCH_MODES.join(', ')}.`);
      const sources = new Map(loaded.graphs.flatMap((g) => (g.embedding ? [[g.id, g.embedding] as const] : [])));
      const shape = (found: SearchResult) => ({ query, total: found.total, hits: found.hits, ...(found.omitted ? { truncated: { hits: found.omitted } } : {}), ...(found.notes ? { notes: found.notes } : {}) });
      const found = searchSemantic(graphs, sources, query, {
        mode,
        graph: text(args, 'graph', false),
        kinds: list(args, 'kinds'),
        lifecycles: list(args, 'lifecycles'),
        statuses: list(args, 'statuses'),
        scope: text(args, 'scope', false),
        limit: whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT),
      });
      return found instanceof Promise ? found.then(shape) : shape(found);
    },
  },
  {
    name: 'get',
    description: 'Return 1 node: its kind, title, statement, fields, lifecycle and status, its edges in and out grouped by edge name, its provenance, its cross links out and in, its links to outside tools (`links`, for the node and for each check in its edges), and, when its kind owns a diagram of the profile key `diagrams`, the Mermaid text of each diagram (`diagrams`, with `id`, `label`, `type` and `mermaid`).',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The id of the node.' }, graph: graphProp, limit: limitProp }, required: ['id'], additionalProperties: false },
    run: (loaded, graphs, args) => nodeDetail(graphs, text(args, 'graph', false), text(args, 'id', true)!, whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT)),
  },
  {
    name: 'trace',
    description: 'Follow the scope parents. With direction "up", return the paths from the node to the roots. With direction "down", return the tree below the node to "depth" levels.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of the node.' },
        direction: { type: 'string', enum: ['up', 'down'], description: 'up: the paths to the roots. down: the tree below the node.' },
        depth: { type: 'integer', minimum: 1, maximum: 20, description: 'The levels of the tree for direction "down". The default is 2.' },
        graph: graphProp,
        limit: limitProp,
      },
      required: ['id', 'direction'],
      additionalProperties: false,
    },
    run: (loaded, graphs, args) => {
      const direction = text(args, 'direction', true);
      if (direction !== 'up' && direction !== 'down') throw new QueryError('The input "direction" must be "up" or "down".');
      return trace(graphs, text(args, 'graph', false), text(args, 'id', true)!, direction, whole(args, 'depth', 2, 20), whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT));
    },
  },
  {
    name: 'walk',
    description:
      'Return the neighbours of a node, grouped by edge and direction, so that you can move through the graph step by step. A step with a depth above 1 lists the new nodes at that distance, and "paths" gives the way to each one. A node shows only once. The walk also follows the cross links into other graphs of a workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of the start node.' },
        graph: graphProp,
        edges: { type: 'array', items: { type: 'string' }, description: 'The edge names and cross link fields to follow. The default is all.' },
        direction: { type: 'string', enum: ['out', 'in', 'both'], description: 'out: edges that leave the node. in: edges that arrive at it. The default is both.' },
        kinds: { type: 'array', items: { type: 'string' }, description: 'Keep only nodes of these kinds. The walk does not pass through other nodes.' },
        depth: { type: 'integer', minimum: 1, maximum: MAX_WALK_DEPTH, description: `The number of steps. The default is 1 and the largest value is ${MAX_WALK_DEPTH}.` },
        crossLinks: { type: 'boolean', description: 'Also follow the cross links into other graphs. The default is true.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `The most nodes in the answer. The default is ${DEFAULT_LIMIT}. The answer has "truncated" and a note when it cuts nodes.` },
      },
      required: ['id'],
      additionalProperties: false,
    },
    run: (loaded, graphs, args) => {
      const direction = text(args, 'direction', false);
      if (direction !== undefined && direction !== 'out' && direction !== 'in' && direction !== 'both') throw new QueryError('The input "direction" must be "out", "in" or "both".');
      const cross = args.crossLinks;
      if (cross !== undefined && cross !== null && typeof cross !== 'boolean') throw new QueryError('The input "crossLinks" must be true or false.');
      return walk(graphs, text(args, 'graph', false), text(args, 'id', true)!, {
        edges: list(args, 'edges'),
        direction,
        kinds: list(args, 'kinds'),
        depth: whole(args, 'depth', 1, MAX_WALK_DEPTH),
        crossLinks: typeof cross === 'boolean' ? cross : true,
        limit: whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT),
      });
    },
  },
  {
    name: 'slice',
    description:
      'Return the brief for a task on 1 node: the node with its fields, lifecycle, status and provenance, the path to the root, the parts with their checks, the links of the node and of each check to outside tools (`links`), the linked nodes (decisions, rules, standards) with notes and edge properties, the cross links into other graphs with their definitions, the definitions of the coded values it uses, its gaps, its missing deliverables, and the nodes below it. Call it at the start of a task. The text stays near "budget" characters and names what it cut.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of the node.' },
        graph: graphProp,
        depth: { type: 'integer', minimum: 1, maximum: MAX_SLICE_DEPTH, description: `The levels of nodes below the node. The default is 1 and the largest value is ${MAX_SLICE_DEPTH}.` },
        budget: { type: 'integer', minimum: 1, description: `The approximate size of the Markdown text in characters. The default is ${DEFAULT_SLICE_BUDGET}. The slice drops the deep children first, then the long statements of linked nodes, and says what it cut.` },
        format: { type: 'string', enum: ['markdown', 'json'], description: 'markdown: text for an agent (the default). json: the structured slice.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    run: (loaded, graphs, args) => {
      const format = text(args, 'format', false) ?? 'markdown';
      if (format !== 'markdown' && format !== 'json') throw new QueryError('The input "format" must be "markdown" or "json".');
      const found = slice(graphs, { graph: text(args, 'graph', false), id: text(args, 'id', true)!, depth: whole(args, 'depth', 1, MAX_SLICE_DEPTH), budget: whole(args, 'budget', DEFAULT_SLICE_BUDGET, Number.MAX_SAFE_INTEGER) });
      return format === 'json' ? found : sliceMarkdown(found);
    },
  },
  {
    name: 'impact',
    description: 'List the nodes that depend on a node: all nodes below it in the scope, the nodes that link to it, and the nodes of other graphs that link to it across graphs. The answer groups them by graph and kind.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The id of the node.' }, graph: graphProp, limit: limitProp }, required: ['id'], additionalProperties: false },
    run: (loaded, graphs, args) => impact(graphs, text(args, 'graph', false), text(args, 'id', true)!, whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT)),
  },
  {
    name: 'gaps',
    description: 'List the gaps in a scope: nodes with a warn or bad status, parts with no check, facts with no source, unplaced nodes, links to missing nodes and missing deliverables (what the profile says a node of its kind must deliver). The scope is a node id, or the whole graph.',
    inputSchema: { type: 'object', properties: { scope: { type: 'string', description: 'The id of a node. The default is the whole graph.' }, graph: graphProp, limit: limitProp }, additionalProperties: false },
    run: (loaded, graphs, args) => gaps(graphs, text(args, 'graph', false), text(args, 'scope', false), whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT)),
  },
  {
    name: 'coverage',
    description:
      'Report the status of the conditions (the nodes of the kinds in the "parts" of the profile) in a selection of nodes. The selection takes the scope and the filters of the explorer. The answer counts the conditions for each status value of the profile, with no status and with no check, each with a percentage of the selection. With "group", the counts have 1 row for each value of a field or each node of a hierarchy kind. With "list", the answer lists the conditions of the chosen status values with owner, text and checks. With "gate", the answer names each condition whose status has one of the tones. When the profile derives a status from evidence, a condition has an authored status and a derived status. The answer then counts both, counts the conditions where they differ, and counts the stale conditions apart. "statusSource" selects the status that the filters, the groups, the counts and the gate use. It covers all graphs unless "graph" is set, and gives the counts of each graph and the total.',
    inputSchema: {
      type: 'object',
      properties: {
        graph: { type: 'string', description: 'The id of 1 graph. The default is all graphs.' },
        scope: { type: 'string', description: 'The id of a node. The selection covers this node and its scope. It needs "graph" when the workspace has several graphs.' },
        kinds: { type: 'array', items: { type: 'string' }, description: 'Keep the conditions that have one of these kinds themselves or below a node of one of these kinds.' },
        lifecycles: { type: 'array', items: { type: 'string' }, description: 'Keep the conditions whose owner has one of these lifecycle states.' },
        deliveries: { type: 'array', items: { type: 'string' }, description: 'Keep the conditions that have one of these deliveries themselves or below a node with one of these deliveries.' },
        statuses: { type: 'array', items: { type: 'string' }, description: 'Keep the conditions with one of these status values. The empty text selects the conditions with no status.' },
        markers: { type: 'array', items: { type: 'string' }, description: 'Keep the conditions that have one of these provenance markers themselves or below a node with one of them. The empty text selects the nodes with no marker.' },
        fields: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } }, description: 'The values of each field filter of the profile, by field. The values of 1 field are OR. The fields are AND.' },
        group: { type: 'string', description: 'A hierarchy kind id or a field. The counts get 1 row for each node of the kind, or for each value of the field. A condition counts in each group of its owner. A node of the kind counts the conditions of all nodes below it.' },
        list: { type: 'array', items: { type: 'string' }, description: 'Status values, "no-status", "no-check", "differ" (the derived status differs from the authored status) or "stale". The answer lists the conditions that match one of them.' },
        statusSource: { type: 'string', enum: ['authored', 'derived'], description: 'The status that the filters, the groups, the counts and the gate use. The default is the derived status when the profile derives a status from evidence.' },
        limit: limitProp,
        gate: { type: 'array', items: { type: 'string', enum: TONES }, description: 'Tones. The answer has "gate" with each condition whose status has one of these tones, and "pass" is false when it finds one.' },
        format: { type: 'string', enum: ['markdown', 'json'], description: 'markdown: text (the default). json: the structured answer.' },
      },
      additionalProperties: false,
    },
    run: (loaded, graphs, args) => {
      const format = text(args, 'format', false) ?? 'markdown';
      if (format !== 'markdown' && format !== 'json') throw new QueryError('The input "format" must be "markdown" or "json".');
      const fields = args.fields;
      if (fields !== undefined && fields !== null && (typeof fields !== 'object' || Array.isArray(fields) || Object.values(fields).some((v) => !Array.isArray(v) || v.some((x) => typeof x !== 'string')))) {
        throw new QueryError('The input "fields" must be an object with a list of texts for each field.');
      }
      const gate = list(args, 'gate');
      const found = coverage(graphs, {
        graph: text(args, 'graph', false),
        scope: text(args, 'scope', false),
        kinds: list(args, 'kinds'),
        lifecycles: list(args, 'lifecycles'),
        deliveries: list(args, 'deliveries'),
        statuses: list(args, 'statuses'),
        markers: list(args, 'markers'),
        fields: (fields as Record<string, string[]> | null | undefined) ?? undefined,
        group: text(args, 'group', false),
        list: list(args, 'list'),
        statusSource: text(args, 'statusSource', false) as StatusSource | undefined,
        limit: whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT),
        gate: gate as StatusTone[] | undefined,
      });
      return format === 'json' ? found : coverageMarkdown(found);
    },
  },
  {
    name: 'diff',
    description:
      'Report what the current graph adds, changes and removes against a base version. The base is a git revision of the repository of the graph, for example "origin/main". The answer lists each added, changed and removed node, gives a Mermaid flowchart for each connected part of the affected subgraph (the nodes and their direct neighbours, with the classes new, changed and removed), and a table of the added, changed and removed conditions with their owner, text, checks and status. With evidence, the status is the derived status with the outcome and the stale flag. When no node changes, the answer is 1 line. The server reads the revision where it runs, so the graph must be in a git repository. The tool writes nothing.',
    inputSchema: {
      type: 'object',
      properties: {
        base: { type: 'string', description: 'The git revision of the base version: a branch, a tag or a commit.' },
        graph: graphProp,
        format: { type: 'string', enum: ['markdown', 'json'], description: 'markdown: text for the body of a pull request (the default). json: the structured answer.' },
      },
      required: ['base'],
      additionalProperties: false,
    },
    run: (loaded, graphs, args) => {
      const format = text(args, 'format', false) ?? 'markdown';
      if (format !== 'markdown' && format !== 'json') throw new QueryError('The input "format" must be "markdown" or "json".');
      const base = text(args, 'base', true)!;
      const g = graphById(graphs, text(args, 'graph', false));
      const source = loaded.graphs.find((x) => x.id === g.id)!;
      if (!source.readBase) throw new QueryError('This server cannot read a base version of the graph.');
      const found = source.readBase(base);
      const result = diffGraphs(found.graph, source.graph, source.profile);
      return format === 'json' ? { graph: g.id, base, ...result, ...(found.warnings.length ? { warnings: found.warnings } : {}) } : diffMarkdown(result);
    },
  },
  {
    name: 'validate',
    description: 'Check 1 new node against the profile as if it were added to the graph. Give the node as YAML or JSON text. The answer lists errors and warnings. The tool writes nothing.',
    inputSchema: { type: 'object', properties: { node: { type: 'string', description: 'The node as YAML or JSON text.' }, graph: graphProp }, required: ['node'], additionalProperties: false },
    run: (loaded, graphs, args) => {
      const g = graphById(graphs, text(args, 'graph', false));
      const source = loaded.graphs.find((x) => x.id === g.id)!;
      const node = parseNode(text(args, 'node', true)!);
      const found = validateNode(source.graph, source.profile, node, graphs);
      const errors = [...schemaProblems(source.profile, node), ...found.errors];
      return { graph: g.id, valid: errors.length === 0, errors, warnings: found.warnings };
    },
  },
  {
    name: 'decide',
    description:
      'Ask for a decision and go on with other work. The tool records an open decision with the question, the options, your recommendation and the nodes it concerns. The rules of the profile route it: a decision that a rule routes to the agent is answered at once with your recommendation, and every other decision waits for a person. The answer has the id, the status (open or answered), the route and "joined". A request with the same question about the same nodes joins the open decision. A request for an answered decision returns the answer and records nothing. Read the answer later with the tool decisions. The profile needs the key "decisions".',
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'The name of the agent that asks.' },
        question: { type: 'string', description: 'The question.' },
        options: {
          type: 'array',
          minItems: 2,
          items: { type: 'object', properties: { id: { type: 'string', description: 'The id of the option. Each option has its own id.' }, label: { type: 'string' }, description: { type: 'string' } }, required: ['id', 'label'], additionalProperties: false },
          description: 'The options. A decision needs 2 or more.',
        },
        recommended: { type: 'object', properties: { option: { type: 'string', description: 'The id of the recommended option.' }, reason: { type: 'string' } }, required: ['option', 'reason'], additionalProperties: false, description: 'The option that you recommend, with the reason.' },
        concerns: { type: 'array', items: { type: 'string' }, description: 'The ids of the nodes that the decision concerns. The default is none.' },
        kind: { type: 'string', description: 'The kind of the decision. The routing rules can match it.' },
        blocking: { type: 'boolean', description: 'True when the decision blocks your work.' },
        meanwhile: { type: 'string', description: 'What you do while the decision is open. It is required when "blocking" is true.' },
        graph: graphProp,
      },
      required: ['agent', 'question', 'options', 'recommended', 'blocking'],
      additionalProperties: false,
    },
    run: (loaded, graphs, args, store) => {
      const log = decisionStoreOf(store);
      const { g, source, spec } = decisionGraph(loaded, graphs, text(args, 'graph', false));
      const request = requestOf(args);
      return log.locked(source, () => {
        const time = log.now();
        const plan = planDecisionRequest(source.profile, spec, g.index, log.read(source), request, time);
        const taken = plan.created && plan.decision.status === 'answered';
        let node: { id: string; data: Record<string, unknown> } | undefined;
        if (taken) {
          const data = decisionNode(source.profile, spec, plan.decision, g.index);
          const problems = decisionNodeProblems(source.graph, source.profile, spec, data, time.slice(0, 10));
          if (problems.length) throw new QueryError(`The decision node of "${plan.id}" is not valid, so the tool records nothing. ${problems.join(' ')}`);
          node = { id: plan.id, data };
        }
        if (plan.events.length) log.append(source, plan.events, node);
        return { graph: g.id, id: plan.id, status: plan.decision.status, route: plan.decision.route, joined: plan.joined, ...(plan.decision.answer ? { answer: plan.decision.answer } : {}) };
      });
    },
  },
  {
    name: 'decisions',
    description:
      'Read decisions. With "id", return 1 decision with its options, its route, its answer and the answers that it replaced. Without "id", list the decisions, newest first. The list shows who took each answered decision: the agent or a person. Filter the list by "agent" (an agent that asked), "status" (open or answered) and "graph". The list covers all graphs that have the key "decisions" unless "graph" is set.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of 1 decision. The answer is then that decision.' },
        agent: { type: 'string', description: 'Return only the decisions that this agent asked.' },
        status: { type: 'string', enum: DECISION_STATUSES, description: 'Return only the decisions with this status.' },
        graph: { type: 'string', description: 'The id of 1 graph. The default is all graphs that have the key "decisions".' },
        limit: limitProp,
      },
      additionalProperties: false,
    },
    run: (loaded, graphs, args, store) => {
      const log = decisionStoreOf(store);
      const graphId = text(args, 'graph', false);
      const status = text(args, 'status', false) as DecisionStatus | undefined;
      if (status !== undefined && !DECISION_STATUSES.includes(status)) throw new QueryError(`The input "status" must be one of: ${DECISION_STATUSES.join(', ')}.`);
      const wanted = graphId === undefined ? loaded.graphs.filter((x) => x.profile.decisions) : [decisionGraph(loaded, graphs, graphId).source];
      if (!wanted.length) throw new QueryError(`No graph has the key "decisions" in its profile, so the decision tools are off. Add the key to a profile. See docs/guide/decisions.md.`);
      // Newest first by the time of the request. A decision with the same time keeps the order of its graph and then the order of the log, the later one first.
      const all = wanted.flatMap((x) => foldDecisions(log.read(x)).map((d) => ({ graph: x.id, d })).reverse()).sort((a, b) => Date.parse(b.d.askedAt) - Date.parse(a.d.askedAt));
      const id = text(args, 'id', false);
      if (id !== undefined) {
        const found = all.filter((x) => x.d.id === id);
        if (!found.length) throw new QueryError(`Unknown decision "${id}"${graphId === undefined ? '' : ` in the graph "${graphId}"`}.`);
        if (found.length > 1) throw new QueryError(`The decision "${id}" exists in the graphs ${wanted.filter((w) => found.some((x) => x.graph === w.id)).map((w) => `"${w.id}"`).join(', ')}. Give the input "graph" to pick one.`);
        return decisionView(found[0].graph, found[0].d, true);
      }
      const agent = text(args, 'agent', false);
      const picked = all.filter((x) => (status === undefined || x.d.status === status) && (agent === undefined || x.d.askedBy.includes(agent)));
      const limit = whole(args, 'limit', DEFAULT_LIMIT, MAX_LIMIT);
      return { total: picked.length, decisions: picked.slice(0, limit).map((x) => decisionView(x.graph, x.d, false)), ...(picked.length > limit ? { truncated: { decisions: picked.length - limit } } : {}) };
    },
  },
];

// Runs a tool on freshly loaded inputs. It throws a QueryError, or the error of the loader, with a message for the caller.
// `store` serves the decision tools. A server with no store answers them with an error.
export function callTool(loader: Loader, name: string, args: Record<string, unknown> = {}, store?: DecisionStore): unknown {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new QueryError(`Unknown tool "${name}". The tools are: ${TOOLS.map((t) => t.name).join(', ')}.`);
  const loaded = loader();
  return tool.run(loaded, indexGraphs(loaded.graphs), args, store);
}
