// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The command line tool.
//   semspec serve --graph <file> --profile <file> [--port 4173] [--host 127.0.0.1] [--exclude <pattern>]... [--base <revision>]
//   semspec build --graph <file> --profile <file> --out <file.html> [--exclude <pattern>]... [--base <revision>] [--sources]
//   semspec serve --workspace <file> [--port 4173] [--host 127.0.0.1] [--base <revision>]
//   semspec build --workspace <file> --out <file.html> [--base <revision>] [--sources]
//   semspec mcp --graph <file> --profile <file> [--exclude <pattern>]...
//   semspec mcp --workspace <file>
//   semspec search --graph <file> --profile <file> "<query>" [--kind <kind>]... [--scope <id>] [--limit <n>] [--mode keyword|hybrid|vector] [--json]
//   semspec search --workspace <file> "<query>" [--in <graph>] [--kind <kind>]... [--scope <id>] [--limit <n>] [--mode keyword|hybrid|vector] [--json]
//   semspec index --graph <file> --profile <file> [--exclude <pattern>]...
//   semspec index --workspace <file>
//   semspec eval-search [--set <file>] [--workspace <file> | --graph <file> --profile <file>] [--mode keyword|hybrid|vector]
//   semspec slice --graph <file> --profile <file> <id> [--depth <n>] [--budget <n>] [--json]
//   semspec slice --workspace <file> <id> [--in <graph>] [--depth <n>] [--budget <n>] [--json]
//   semspec deliverables --graph <file> --profile <file> [--scope <id>] [--kind <kind>]... [--json]
//   semspec deliverables --workspace <file> [--in <graph>] [--scope <id>] [--kind <kind>]... [--json]
//   semspec coverage --graph <file> --profile <file> [--scope <id>] [--kind <kind>]... [--lifecycle <state>]... [--delivery <value>]... [--status <value>]... [--marker <value>]... [--field <name>=<value>]... [--group <kind|field>] [--list <status|no-status|no-check|differ|stale>]... [--status-source authored|derived] [--limit <n>] [--gate <tone>]... [--json]
//   semspec coverage --workspace <file> [--in <graph>] [same options]
//   semspec diff --graph <file> --profile <file> (--base <revision> | --base-graph <path>) [--exclude <pattern>]... [--json]
//   semspec diff --workspace <file> [--in <graph>] (--base <revision> | --base-graph <path>) [--json]
//   semspec spec --graph <file> --profile <file> <template.md>... [--check] [--json]
//   semspec spec --workspace <file> --out <dir> [--roots <kind,...>] [--glossary <graph>] [--check] [--json]
//   semspec check --graph <file> --profile <file> [--exclude <pattern>]... [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
//   semspec check --workspace <file> [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
//   semspec signoff --graph <file> --profile <file> (--commit | --patch [--out <file>] | --list) [--exclude <pattern>]...
//   semspec signoff --workspace <file> (--commit | --patch [--out <file>] | --list)
//   semspec plugins --profile <file> [--json]
//   semspec --version | -v
//   semspec version --json
//   semspec schema --profile <file> --out <dir>
//   semspec init [--dir <folder>] [--starter requirements|domain-model]
//   semspec export --graph <file> --profile <file> --format turtle|jsonld|shacl|cypher --out <file> [--annotations annotation|reified]
//   semspec export --workspace <file> --format turtle|jsonld|shacl|cypher --out <file> [--annotations annotation|reified]
// A graph is a JSON file, a YAML file, or a folder of YAML files. A profile is a JSON or YAML file.
// --exclude skips the paths of a graph folder that match a pattern. It can repeat.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXPORT_FORMATS, countText, sliceMarkdown, buildModel, exportModel, exportWorkspace, isExportFormat, kindSchemas, type ExportOptions, type PageDiff, type Profile, type WorkspaceData } from '@semspec/core';
import { serveStdio } from '@semspec/mcp';
import { UsageError, checkRun, exitCode, formatFindings, formatJson, parseCheckArgs, sortFindings, type BaselineInfo } from './check';
import { applyBaseline, readBaseline, writeBaseline } from './check-baseline';
import { setPermissions } from './embeddings';
import { evalSearch, parseEvalArgs } from './eval';
import { indexInputs, parseIndexArgs } from './indexcmd';
import { formatInit, initProject, parseInitArgs } from './init';
import { coverageInputs, formatCoverage, parseCoverageArgs } from './coverage';
import { diffInputs, formatDiff, parseDiffArgs } from './diff';
import { listRefs } from './git-base';
import { pageDiff, type DiffOptions, type DiffView } from './page-diff';
import { deliverablesInputs, formatDeliverables, parseDeliverablesArgs } from './deliverables';
import { loadInputs, loadProfile } from './inputs';
import { readInput } from './input';
import { Channel, watchFiles } from './live';
import { decisionStore } from './decisions';
import { handleSignoff } from './signoff-api';
import { parseSignoffArgs, runSignoff } from './signoff-command';
import { apiOriginProblem, decisionLogPaths, handleDecisions, personName, type DecisionGraphRef, type DecisionsOptions } from './decisions-api';
import { mcpLoader } from './mcp';
import { beginTestRecord, collectTestRecord } from './test-record';
import { renderPage } from './page';
import { nodeFiles, relativeFiles, sourceText, sourceTexts, type SourceIndex } from './sources';
import { parseSliceArgs, sliceInputs } from './slice';
import { formatSpec, parseSpecArgs, specInputs } from './spec';
import { formatHits, parseSearchArgs, searchInputs } from './search';
import { buildInfo, versionLine } from './version';
import { formatPlugins, pluginsOf } from './plugins';
import { loadWorkspace } from './workspace';
import { vocabularyPaths } from './vocabulary';

export { loadInputs, loadProfile };

// The graph id of a page of 1 graph. The app uses the same id.
const SINGLE_GRAPH = 'main';

const USAGE = `Semspec

Usage:
  semspec serve --graph <file> --profile <file> [--port 4173] [--host 127.0.0.1] [--exclude <pattern>]... [--base <revision>]
  semspec build --graph <file> --profile <file> --out <file.html> [--exclude <pattern>]... [--base <revision>] [--sources]
  semspec serve --workspace <file> [--port 4173] [--host 127.0.0.1] [--base <revision>]
  semspec build --workspace <file> --out <file.html> [--base <revision>] [--sources]
  semspec mcp --graph <file> --profile <file> [--exclude <pattern>]...
  semspec mcp --workspace <file>
  semspec search --graph <file> --profile <file> "<query>" [--kind <kind>]... [--scope <id>] [--limit <n>] [--mode keyword|hybrid|vector] [--json]
  semspec search --workspace <file> "<query>" [--in <graph>] [--kind <kind>]... [--scope <id>] [--limit <n>] [--mode keyword|hybrid|vector] [--json]
  semspec index --graph <file> --profile <file> [--exclude <pattern>]...
  semspec index --workspace <file>
  semspec eval-search [--set <file>] [--workspace <file> | --graph <file> --profile <file>] [--mode keyword|hybrid|vector]
  semspec slice --graph <file> --profile <file> <id> [--depth <n>] [--budget <n>] [--json]
  semspec slice --workspace <file> <id> [--in <graph>] [--depth <n>] [--budget <n>] [--json]
  semspec deliverables --graph <file> --profile <file> [--scope <id>] [--kind <kind>]... [--json]
  semspec deliverables --workspace <file> [--in <graph>] [--scope <id>] [--kind <kind>]... [--json]
  semspec coverage --graph <file> --profile <file> [--scope <id>] [--kind <kind>]... [--lifecycle <state>]... [--delivery <value>]... [--status <value>]... [--marker <value>]... [--field <name>=<value>]... [--group <kind|field>] [--list <status|no-status|no-check|differ|stale>]... [--status-source authored|derived] [--limit <n>] [--gate <tone>]... [--json]
  semspec coverage --workspace <file> [--in <graph>] [same options]
  semspec diff --graph <file> --profile <file> (--base <revision> | --base-graph <path>) [--exclude <pattern>]... [--json]
  semspec diff --workspace <file> [--in <graph>] (--base <revision> | --base-graph <path>) [--json]
  semspec spec --graph <file> --profile <file> <template.md>... [--check] [--json]
  semspec spec --workspace <file> --out <dir> [--roots <kind,...>] [--glossary <graph>] [--check] [--json]
  semspec check --graph <file> --profile <file> [--exclude <pattern>]... [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
  semspec check --workspace <file> [--changed <file>...] [--json] [--strict] [--baseline <file> | --write-baseline <file>]
  semspec signoff --graph <file> --profile <file> (--commit | --patch [--out <file>] | --list) [--exclude <pattern>]...
  semspec signoff --workspace <file> (--commit | --patch [--out <file>] | --list)
  semspec plugins --profile <file> [--json]
  semspec test-record --profile <file> --phase begin [--junit <report-path>]...
  semspec test-record --profile <file> --phase collect
  semspec schema --profile <file> --out <dir>
  semspec init [--dir <folder>] [--starter requirements|domain-model]
  semspec --version | -v
  semspec version --json
  semspec export --graph <file> --profile <file> --format turtle|jsonld|shacl|cypher --out <file> [--annotations annotation|reified]
  semspec export --workspace <file> --format turtle|jsonld|shacl|cypher --out <file> [--annotations annotation|reified]

The graph is a JSON file, a YAML file or a folder of YAML files. The profile is a JSON or YAML file.
--exclude skips the folders and files of a graph folder that match a pattern. The option can repeat.
--base sets the git revision that the Changes mode of the page compares with. The serve page can pick another base. See docs/reference/cli.md.
The test-record command snapshots source inputs before tests and collects fresh JUnit reports after tests. See docs/guide/test-records.md.
A pattern matches a path relative to the graph folder. It supports *, ** and ?.
--sources puts the text of the source files of the nodes into the built page. Without it, the built page shows the paths only.
serve watches the files and reloads the open pages when a file changes. See docs/reference/cli.md.
--workspace reads a workspace file that lists several graphs. It cannot combine with --graph, --profile or --exclude.
The mcp command serves the graph or the workspace to an AI agent over the Model Context Protocol on stdio. See docs/reference/mcp.md.
The check command exits with 0 for a clean graph, 1 for an error and 2 for a wrong use. See docs/reference/cli.md.
--baseline makes the check fail only on gate findings that the baseline file does not hold. --write-baseline writes the baseline file. See docs/guide/gates.md.
The search command ranks the nodes for a query. See docs/reference/cli.md.
--allow-command and --allow-remote opt in to a command provider and to a remote endpoint of search.embeddings. See docs/guide/meaning-search.md.
The index command embeds the nodes with the model of search.embeddings and writes the index files. See docs/guide/meaning-search.md.
The eval-search command prints recall at 5 and MRR of the keyword and the hybrid search. See docs/guide/meaning-search.md.
The slice command prints the brief for a task on 1 node. See docs/reference/cli.md.
The deliverables command lists the nodes that miss a deliverable of the profile. See docs/reference/cli.md.
The coverage command reports the status of the conditions in a selection. It exits with 0, with 1 when --gate finds a condition, and with 2 for a wrong use. See docs/reference/cli.md.
The diff command reports the nodes and conditions that the graph adds, changes or removes against a git revision or a second graph, with a Mermaid diagram. See docs/reference/cli.md.
The spec command fills the marked sections of Markdown templates from the graph. See docs/guide/specs.md.
The signoff command commits the pending decisions of a review as 1 signed git commit, writes them as a patch, or lists them. It makes no decision. See docs/guide/signoff.md.
The schema command writes 1 JSON Schema for each kind of the profile. See docs/reference/schemas.md.
The init command writes a starter profile, a graph folder with 1 example node of each kind and the JSON Schema of each kind. With --starter domain-model it writes a workspace with a requirements graph and a domain model. It writes no file that exists already. See docs/guide/getting-started.md.
The export command writes the graph as RDF (turtle, jsonld), as SHACL shapes (shacl) or as a Cypher script (cypher).
With --workspace, it writes all graphs into 1 file. See docs/reference/export.md.`;

// Writes 1 JSON Schema for each kind of the profile. It returns the paths.
export function writeSchemas(profilePath: string, outDir: string): string[] {
  mkdirSync(resolve(outDir), { recursive: true });
  return Object.entries(kindSchemas(loadProfile(profilePath))).map(([kind, schema]) => {
    const file = join(outDir, `${kind}.schema.json`);
    writeFileSync(file, `${JSON.stringify(schema, null, 2)}\n`);
    return file;
  });
}

// Exports a graph, or all graphs of a workspace, as text. It throws on an error and returns the warnings.
export function exportText(flags: Record<string, string>, exclude: string[] = []): { text: string; warnings: string[] } {
  const format = flags.format ?? '';
  if (!isExportFormat(format)) throw new Error(`The option --format must be one of ${EXPORT_FORMATS.join(', ')}.`);
  const annotations = flags.annotations ?? 'annotation';
  if (annotations !== 'annotation' && annotations !== 'reified') throw new Error('The option --annotations must be annotation or reified.');
  const options: ExportOptions = { annotations };
  if (flags.workspace !== undefined) {
    const { data, warnings } = loadWorkspace(flags.workspace);
    return { text: exportWorkspace(data, format, options), warnings };
  }
  const { graph, profile, warnings } = loadInputs(flags.graph, flags.profile, exclude);
  return { text: exportModel(buildModel(graph, profile), format, options), warnings };
}

// What the page needs from the command: the base of the Changes mode and whether the page can pick another base (`DiffOptions`),
// whether serve runs it (`live`) and whether the built page holds the source texts (`sources`).
export type PageOptions = DiffOptions & PageChoice;

export interface PageChoice {
  // serve sets it. The page opens the event channel and asks serve for the source texts.
  live?: boolean;
  // build --sources puts the texts of the source files into the page.
  sources?: boolean;
  // serve sets the secret token of the run. The page needs it to answer a decision. build never sets it.
  token?: string;
}

interface Rendered {
  html: string;
  warnings: string[];
  // The source file of each node. serve reads the texts from it.
  files: SourceIndex;
}

export async function pageFor(graphPath: string, profilePath: string, exclude: string[] = [], options: PageOptions = {}): Promise<Rendered> {
  const { graph, profile, files, warnings } = loadInputs(graphPath, profilePath, exclude);
  // The paths are relative to the profile. The source root is the folder of the profile.
  const base = dirname(resolve(profilePath));
  const found = nodeFiles(graph, profile, files, base);
  const index: SourceIndex = { root: base, base, graphs: new Map([[SINGLE_GRAPH, found]]) };
  const model = { ...buildModel(graph, profile), files: relativeFiles(found, base) };
  const diff = pageDiff([{ id: 'main', graph, profile, graphPath, exclude }], options);
  return { html: await renderPage(model, { live: options.live, sources: options.sources ? sourceTexts(index) : undefined, diff, token: options.token }), warnings: [...warnings, ...(diff.warnings ?? [])], files: index };
}

// The views with their own model, for the diff part of the page.
const diffViews = (data: WorkspaceData, profiles: Map<string, Profile>): DiffView[] =>
  (data.views ?? []).flatMap((v) => (profiles.has(v.id) ? [{ id: v.id, graph: v.graph, profile: profiles.get(v.id)! }] : []));

export async function workspacePageFor(workspacePath: string, options: PageOptions = {}): Promise<Rendered> {
  const { data, warnings, files, sources, viewProfiles } = loadWorkspace(workspacePath);
  const diff = pageDiff(data.graphs.map((g) => ({ id: g.id, ...sources.get(g.id)! })), options, diffViews(data, viewProfiles));
  return { html: await renderPage(data, { live: options.live, sources: options.sources ? sourceTexts(files) : undefined, diff, token: options.token }), warnings: [...warnings, ...(diff.warnings ?? [])], files };
}

// The paths that serve watches for a graph and a profile: the graph, the profile and its vocabulary files.
const inputPaths = (graph: string, profile: string) => [resolve(graph), resolve(profile), ...vocabularyPaths(profile)];

// The paths that serve watches for a workspace: the file, and for each graph and each view profile the same as for 1 graph.
// The function reads the workspace file itself, so it works while the file is not valid.
function workspacePaths(workspacePath: string): string[] {
  const out = [resolve(workspacePath)];
  try {
    const file = readInput(workspacePath, 'workspace') as { graphs?: { graph?: string; profile?: string }[]; views?: { profile?: string }[] };
    const base = dirname(resolve(workspacePath));
    for (const g of file.graphs ?? []) {
      if (typeof g.graph === 'string') out.push(resolve(base, g.graph));
      if (typeof g.profile === 'string') out.push(resolve(base, g.profile), ...vocabularyPaths(resolve(base, g.profile)));
    }
    for (const v of file.views ?? []) if (typeof v.profile === 'string') out.push(resolve(base, v.profile), ...vocabularyPaths(resolve(base, v.profile)));
  } catch {
    // The workspace file is not valid. serve reports it.
  }
  return out;
}

// What the server asks of a graph or a workspace.
interface Source {
  // The page for a base. The base of the request wins over the base of the command.
  render: (options: PageOptions) => Promise<Rendered>;
  // The diff part for a base, as the page endpoint returns it.
  diff: (base: string) => PageDiff;
  // The path that holds the repository of the graph.
  repoPath: () => string;
  // The paths that serve watches: the inputs, not the files of the nodes.
  paths: () => string[];
  // The graphs for the decision endpoints. A source that cannot read them gives none.
  decisionGraphs: () => DecisionGraphRef[];
}

// The graph of a single-graph page for the decision endpoints. Its label is the project of the profile.
function graphRefs(graphPath: string, profilePath: string, exclude: string[]): DecisionGraphRef[] {
  let label = SINGLE_GRAPH;
  try {
    label = loadProfile(profilePath).project;
  } catch {
    // The profile is not valid. The list of decisions reports it.
  }
  return [{ id: SINGLE_GRAPH, label, graphPath: resolve(graphPath), profilePath: resolve(profilePath), exclude }];
}

// The graphs of a workspace for the decision endpoints. The function reads the workspace file itself, so it works while a graph is not valid.
function workspaceRefs(workspacePath: string): DecisionGraphRef[] {
  try {
    const file = readInput(workspacePath, 'workspace') as { graphs?: { id?: string; label?: string; graph?: string; profile?: string; exclude?: string[] }[] };
    const base = dirname(resolve(workspacePath));
    return (file.graphs ?? []).flatMap((g) => (typeof g.id === 'string' && typeof g.graph === 'string' && typeof g.profile === 'string' ? [{ id: g.id, label: typeof g.label === 'string' ? g.label : g.id, graphPath: resolve(base, g.graph), profilePath: resolve(base, g.profile), exclude: g.exclude ?? [] }] : []));
  } catch {
    // The workspace file is not valid. serve reports it.
    return [];
  }
}

const graphSource = (graphPath: string, profilePath: string, exclude: string[]): Source => ({
  render: (options) => pageFor(graphPath, profilePath, exclude, options),
  diff: (base) => {
    const { graph, profile } = loadInputs(graphPath, profilePath, exclude);
    return pageDiff([{ id: 'main', graph, profile, graphPath, exclude }], { base, choose: true });
  },
  repoPath: () => graphPath,
  paths: () => [...inputPaths(graphPath, profilePath), ...decisionLogPaths(graphRefs(graphPath, profilePath, exclude))],
  decisionGraphs: () => graphRefs(graphPath, profilePath, exclude),
});

const workspaceSource = (workspacePath: string): Source => ({
  render: (options) => workspacePageFor(workspacePath, options),
  diff: (base) => {
    const { data, sources, viewProfiles } = loadWorkspace(workspacePath);
    return pageDiff(data.graphs.map((g) => ({ id: g.id, ...sources.get(g.id)! })), { base, choose: true }, diffViews(data, viewProfiles));
  },
  // The branches and the tags come from the repository of the first graph.
  repoPath: () => {
    const { data, sources } = loadWorkspace(workspacePath);
    return sources.get(data.graphs[0].id)!.graphPath;
  },
  paths: () => [...workspacePaths(workspacePath), ...decisionLogPaths(workspaceRefs(workspacePath))],
  decisionGraphs: () => workspaceRefs(workspacePath),
});

// Serves the page. serve reads the files again on each request and pushes a reload to each open page when a file changes.
// With `base`, the Changes mode of the page compares with that revision. The page can pick another base.
export async function startServer(graphPath: string, profilePath: string, port: number, host: string, exclude: string[] = [], base?: string, options: DecisionsOptions = {}): Promise<{ url: string; close: () => Promise<void> }> {
  return serve(graphSource(graphPath, profilePath, exclude), port, host, base, options);
}

// Serves a workspace page. It reads all inputs again on each request and on each change.
export async function startWorkspaceServer(workspacePath: string, port: number, host: string, base?: string, options: DecisionsOptions = {}): Promise<{ url: string; close: () => Promise<void> }> {
  return serve(workspaceSource(workspacePath), port, host, base, options);
}

const json = (res: import('node:http').ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));

async function serve(source: Source, port: number, host: string, base?: string, options: DecisionsOptions = {}): Promise<{ url: string; close: () => Promise<void> }> {
  // The secret of this run. The served page holds it, and a request to answer a decision must send it back.
  const token = randomBytes(32).toString('hex');
  // The port is known after the server listens.
  const address = { bind: host, port };
  // The person is read once, at the first request that needs the name, so a server that no one asks for decisions never runs git.
  let person: string | undefined;
  const personOf = () => (person ??= personName(dirname(source.decisionGraphs()[0]?.profilePath ?? '.'), options.person));
  // The base of the command must read, or the server does not start.
  const render = (requested: { base: string | null; lenient?: boolean }) => source.render({ ...requested, choose: true, live: true, token });
  let last = await render({ base: base ?? null });
  last.warnings.forEach((w) => console.warn(`warning: ${w}`));
  const channel = new Channel();
  // The files that a change event reads again run 1 at a time.
  let queue: Promise<void> = Promise.resolve();
  const refresh = () => {
    queue = queue.then(async () => {
      try {
        last = await render({ base: base ?? null });
        // The origin files of the nodes can differ in the new data.
        watcher.rewatch();
        channel.reload();
      } catch (e) {
        // The page keeps the last valid data and shows the error.
        channel.invalid((e as Error).message);
      }
    });
  };
  // The files of the nodes are watched too, because an origin file can lie outside the graph folder.
  // A file inside a watched folder gets no watcher of its own. A change of the set of directory watchers can lose events on some platforms, so serve keeps that set stable.
  const watcher = watchFiles(() => [...source.paths(), ...[...last.files.graphs.values()].flatMap((m) => [...m.values()])], refresh);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const query = url.searchParams.get('base');
    if (req.method === 'GET' && url.pathname === '/events') {
      channel.add(res);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/source') {
      const text = sourceText(last.files, url.searchParams.get('graph') ?? '', url.searchParams.get('node') ?? '');
      if (text === undefined) res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      else res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(text);
      return;
    }
    // The endpoints of the decisions check the Host and the Origin header, and the answer checks the token.
    if (url.pathname.startsWith('/api/decisions') && (await handleDecisions(req, res, url.pathname, { graphs: source.decisionGraphs }, options, token, address, personOf))) return;
    // The sign-off endpoints exist only for a graph with the key `signoff` in a git repository, on a loopback address.
    if (url.pathname.startsWith('/api/signoff') && (await handleSignoff(req, res, url.pathname, source.decisionGraphs, options, token, address))) return;
    // The other endpoints of the API read only. They get the same check of the Host and the Origin.
    const refused = url.pathname.startsWith('/api/') ? apiOriginProblem(req, address.bind, address.port) : undefined;
    if (refused) return void json(res, 403, { error: refused });
    try {
      if (url.pathname === '/' || url.pathname === '/index.html') {
        // A base of the request that cannot be read shows as an error in the page, and the page still loads.
        const requested = query === null ? { base: base ?? null, lenient: false } : { base: query === '' ? null : query, lenient: true };
        let page: Rendered;
        try {
          page = await render(requested);
          last = page;
          watcher.rewatch();
        } catch (e) {
          // The last valid page is the answer. The open pages show the error.
          channel.invalid((e as Error).message);
          page = last;
        }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page.html);
      } else if (url.pathname === '/api/diff') {
        if (!query) json(res, 400, { error: 'The query "base" is required.' });
        else json(res, 200, source.diff(query));
      } else if (url.pathname === '/api/refs') {
        json(res, 200, listRefs(source.repoPath()));
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      }
    } catch (e) {
      if (url.pathname.startsWith('/api/')) json(res, 500, { error: (e as Error).message });
      else res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end((e as Error).message);
    }
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, ok);
  });
  const bound = server.address();
  const actual = typeof bound === 'object' && bound ? bound.port : port;
  address.port = actual;
  return {
    url: `http://${host}:${actual}/`,
    close: () => {
      watcher.close();
      channel.close();
      return new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      });
    },
  };
}

// `flags` keeps the last value of each flag. `lists` keeps all values of each flag, in order.
export function parseArgs(argv: string[]): { command?: string; flags: Record<string, string>; lists: Record<string, string[]> } {
  const [command, ...rest] = argv;
  const flags: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) {
      const name = rest[i].slice(2);
      const value = rest[i + 1] ?? '';
      flags[name] = value;
      (lists[name] ??= []).push(value);
    }
    i++;
  }
  return { command, flags, lists };
}

export async function run(rawArgv: string[]): Promise<number> {
  const argv = rawArgv.filter((a) => a !== '--allow-command' && a !== '--allow-remote' && a !== '--sources');
  setPermissions({ command: rawArgv.includes('--allow-command'), remote: rawArgv.includes('--allow-remote') });
  const { command, flags, lists } = parseArgs(argv);
  const exclude = lists.exclude ?? [];
  if (command === '--version' || command === '-v') {
    console.log(versionLine());
    return 0;
  }
  if (command === 'version') {
    console.log('json' in flags ? JSON.stringify(buildInfo()) : versionLine());
    return 0;
  }
  if (!command || command === '--help' || command === 'help') {
    console.log(USAGE);
    return command ? 0 : 1;
  }
  if (command === 'plugins') {
    try {
      // --json has no value, so parse the other options without it.
      const profile = parseArgs(['plugins', ...argv.slice(1).filter((a) => a !== '--json')]).flags.profile;
      if (!profile) throw new Error('Use plugins --profile <file> [--json].');
      const plugins = pluginsOf(loadProfile(profile), dirname(resolve(profile)));
      console.log(argv.includes('--json') ? JSON.stringify({ plugins }) : formatPlugins(plugins));
      return plugins.some((p) => p.error) ? 1 : 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command === 'test-record') {
    try {
      if (!flags.profile || !['begin', 'collect'].includes(flags.phase)) throw new Error('Use test-record --profile <file> --phase begin|collect. Begin reads the report paths of the evidence adapters. It also takes --junit <path> (repeatable, relative to the evidence root).');
      const profile = loadProfile(flags.profile);
      if (flags.phase === 'begin') {
        beginTestRecord(profile, flags.profile, lists.junit ?? []);
        console.log('Test source snapshot saved. Run the tests, then collect.');
      } else {
        if (lists.junit?.length) throw new Error('Collect uses the report paths saved by begin.');
        const record = collectTestRecord(profile, flags.profile);
        console.log(JSON.stringify({ results: record.results.flat().length, reports: record.reports.length, fingerprint: record.fingerprint }));
      }
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command === 'check') {
    try {
      const args = parseCheckArgs(argv.slice(1));
      const checked = checkRun(args);
      let findings = checked.findings;
      let baseline: BaselineInfo | undefined;
      // An error that is not a gate finding means the graph is not valid. Then the command writes nothing.
      const invalid = findings.some((f) => f.level === 'error' && f.gate === undefined);
      if (args.writeBaseline !== undefined && !invalid) {
        // The file holds every gate finding of the graph. `--changed` does not limit it.
        const done = writeBaseline(args.writeBaseline, checked.all);
        // A warning is not a baseline finding. The command still reports it, and with --strict it fails.
        const warnings = sortFindings(findings.filter((f) => f.gate === undefined));
        const text = `Baseline written to ${args.writeBaseline}: ${countText(done.written, 'finding', 'findings')}, ${countText(done.removed, 'fixed finding', 'fixed findings')} removed.`;
        console.log(args.json ? JSON.stringify({ ...JSON.parse(formatJson(warnings, args.strict)), baseline: { file: args.writeBaseline, ...done } }) : warnings.length ? `${text}\n${formatFindings(warnings, args.strict)}` : text);
        return exitCode(warnings, args.strict);
      }
      // A graph with an error has no gate findings. Then the baseline says nothing, and no entry is fixed.
      if (args.baseline !== undefined && !invalid) {
        const applied = applyBaseline(findings, checked.all, readBaseline(args.baseline));
        findings = applied.findings;
        baseline = { file: args.baseline, known: applied.known, fixed: applied.fixed };
      }
      findings = sortFindings(findings);
      console.log(args.json ? formatJson(findings, args.strict, baseline) : formatFindings(findings, args.strict, baseline));
      return exitCode(findings, args.strict);
    } catch (e) {
      console.error(e instanceof UsageError ? `${e.message}\n\n${USAGE}` : (e as Error).message);
      return e instanceof UsageError ? 2 : 1;
    }
  }
  if (command === 'signoff') {
    try {
      const args = parseSignoffArgs(argv.slice(1));
      const refs = args.workspace !== undefined ? workspaceRefs(args.workspace) : graphRefs(args.graph!, args.profile!, args.exclude);
      const { lines, patch } = runSignoff(args, refs);
      lines.forEach((l) => console.log(l));
      if (patch !== undefined) console.log(patch.replace(/\n$/, ''));
      return 0;
    } catch (e) {
      console.error(e instanceof UsageError ? `${e.message}\n\n${USAGE}` : (e as Error).message);
      return e instanceof UsageError ? 2 : 1;
    }
  }
  if (command === 'search') {
    try {
      const args = parseSearchArgs(argv.slice(1));
      const { result, warnings } = await searchInputs(args);
      warnings.forEach((w) => console.error(`warning: ${w}`));
      console.log(args.json ? JSON.stringify(result) : formatHits(result, args.flags.workspace !== undefined && args.flags.in === undefined));
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command === 'index' || command === 'eval-search') {
    try {
      const { lines, warnings } = command === 'index' ? await indexInputs(parseIndexArgs(argv.slice(1))) : await evalSearch(parseEvalArgs(argv.slice(1)));
      warnings.forEach((w) => console.error(`warning: ${w}`));
      console.log(lines.join('\n'));
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command === 'slice') {
    try {
      const args = parseSliceArgs(argv.slice(1));
      const { result, warnings } = sliceInputs(args);
      warnings.forEach((w) => console.error(`warning: ${w}`));
      console.log(args.json ? JSON.stringify(result) : sliceMarkdown(result).trimEnd());
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command === 'coverage') {
    try {
      const args = parseCoverageArgs(argv.slice(1));
      const { result, warnings } = coverageInputs(args);
      warnings.forEach((w) => console.error(`warning: ${w}`));
      console.log(formatCoverage(result, args.json));
      return result.gate && !result.gate.pass ? 1 : 0;
    } catch (e) {
      console.error((e as Error).message);
      return 2;
    }
  }
  if (command === 'diff') {
    try {
      const args = parseDiffArgs(argv.slice(1));
      const { reports, base, warnings } = diffInputs(args);
      warnings.forEach((w) => console.error(`warning: ${w}`));
      console.log(formatDiff(reports, base, args.json));
      return 0;
    } catch (e) {
      console.error(e instanceof UsageError ? `${e.message}\n\n${USAGE}` : (e as Error).message);
      return e instanceof UsageError ? 2 : 1;
    }
  }
  if (command === 'spec') {
    try {
      const args = parseSpecArgs(argv.slice(1));
      const outcome = specInputs(args);
      outcome.warnings.forEach((w) => console.error(`warning: ${w}`));
      const ok = outcome.findings.length === 0;
      console.log(args.json ? JSON.stringify({ ok, findings: outcome.findings, written: outcome.written, sections: outcome.sections }) : formatSpec(outcome, args));
      return ok ? 0 : 1;
    } catch (e) {
      console.error(e instanceof UsageError ? `${e.message}\n\n${USAGE}` : (e as Error).message);
      return e instanceof UsageError ? 2 : 1;
    }
  }
  if (command === 'deliverables') {
    try {
      const args = parseDeliverablesArgs(argv.slice(1));
      const { result, withGraph, warnings } = deliverablesInputs(args);
      warnings.forEach((w) => console.error(`warning: ${w}`));
      console.log(args.json ? JSON.stringify(result) : formatDeliverables(result, withGraph));
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command === 'init') {
    try {
      const args = parseInitArgs(argv.slice(1));
      console.log(formatInit(initProject(args), args));
      return 0;
    } catch (e) {
      console.error(e instanceof UsageError ? `${e.message}\n\n${USAGE}` : (e as Error).message);
      return e instanceof UsageError ? 2 : 1;
    }
  }
  if (command === 'schema') {
    if (!flags.profile || !flags.out) {
      console.error(`The options --profile and --out are required.\n\n${USAGE}`);
      return 1;
    }
    try {
      const files = writeSchemas(flags.profile, flags.out);
      console.log(`wrote ${files.length} schemas to ${flags.out}`);
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command === 'export') {
    if (flags.workspace !== undefined ? flags.graph !== undefined || flags.profile !== undefined || exclude.length : !flags.graph || !flags.profile) {
      console.error(`Use --workspace alone, or use --graph and --profile.\n\n${USAGE}`);
      return 1;
    }
    if (!flags.format || !flags.out) {
      console.error(`The options --format and --out are required.\n\n${USAGE}`);
      return 1;
    }
    try {
      const { text, warnings } = exportText(flags, exclude);
      warnings.forEach((w) => console.warn(`warning: ${w}`));
      mkdirSync(dirname(resolve(flags.out)), { recursive: true });
      writeFileSync(flags.out, text);
      console.log(`wrote ${flags.out} (${(Buffer.byteLength(text) / 1024).toFixed(0)} KB)`);
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (command !== 'serve' && command !== 'build' && command !== 'mcp') {
    console.error(`Unknown command "${command}".\n\n${USAGE}`);
    return 1;
  }
  if (flags.workspace !== undefined && (flags.graph !== undefined || flags.profile !== undefined || exclude.length)) {
    console.error(`The option --workspace cannot combine with --graph, --profile or --exclude.\n\n${USAGE}`);
    return 1;
  }
  if (flags.workspace === undefined && (!flags.graph || !flags.profile)) {
    console.error(`The options --graph and --profile are required.\n\n${USAGE}`);
    return 1;
  }
  try {
    if (command === 'mcp') {
      // Stdout carries only protocol messages. The command writes everything else to stderr.
      const loader = mcpLoader(flags, exclude);
      loader().warnings.forEach((w) => console.error(`warning: ${w}`));
      await serveStdio({ version: buildInfo().version, loader, store: decisionStore() });
      return 0;
    }
    if (command === 'build') {
      if (!flags.out) {
        console.error(`The option --out is required.\n\n${USAGE}`);
        return 1;
      }
      const options = { base: flags.base ?? null, sources: rawArgv.includes('--sources') };
      const { html, warnings } = flags.workspace !== undefined ? await workspacePageFor(flags.workspace, options) : await pageFor(flags.graph, flags.profile, exclude, options);
      warnings.forEach((w) => console.warn(`warning: ${w}`));
      mkdirSync(dirname(resolve(flags.out)), { recursive: true });
      writeFileSync(flags.out, html);
      console.log(`wrote ${flags.out} (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`);
      return 0;
    }
    const port = Number(flags.port ?? 4173);
    const host = flags.host || '127.0.0.1';
    const { url } = flags.workspace !== undefined ? await startWorkspaceServer(flags.workspace, port, host, flags.base) : await startServer(flags.graph, flags.profile, port, host, exclude, flags.base);
    console.log(`Semspec is at ${url}`);
    return await new Promise<number>(() => undefined);
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}

// The entry point runs only when this file is the program, not when a test imports it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((code) => process.exit(code));
}
