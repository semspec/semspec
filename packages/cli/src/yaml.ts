// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Reads YAML input. A folder of YAML files is the graph: 1 node for each file, or a list of nodes.
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { Graph, Profile } from '@semspec/core';

export const isYamlPath = (path: string) => /\.ya?ml$/i.test(path);

// Parses a YAML file. The error names the file.
export function readYaml(path: string, what: string): unknown {
  try {
    return parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`Cannot read the ${what} "${path}": ${(e as Error).message}`);
  }
}

// Parses the text of a YAML file or a JSON file by the extension of its name. The error names the file.
export function parseInputText(text: string, name: string, what: string): unknown {
  try {
    return isYamlPath(name) ? parse(text) : JSON.parse(text);
  } catch (e) {
    throw new Error(`Cannot read the ${what} "${name}": ${(e as Error).message}`);
  }
}

const escapeChar = (c: string) => c.replace(/[.+^${}()|[\]\\]/g, '\\$&');

// Turns an exclude pattern into a test for a path relative to the graph folder, with `/` separators.
// `*` matches any characters except `/`, `**` matches any characters, `?` matches 1 character except `/`.
// A pattern with no `/` and no wildcard matches a folder or a file of that name at any depth.
export function excludeMatcher(pattern: string): (rel: string) => boolean {
  const text = pattern.replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  if (!/[/*?]/.test(text)) return (rel) => rel.split('/').includes(text);
  let source = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '*' && text[i + 1] === '*') {
      if (text[i + 2] === '/') {
        source += '(?:.*/)?';
        i += 2;
      } else if (i > 0 && text[i - 1] === '/' && i + 2 === text.length) {
        // A trailing `/**` also matches the folder itself, so the walk skips it.
        source = `${source.slice(0, -1)}(?:/.*)?`;
        i += 1;
      } else {
        source += '.*';
        i += 1;
      }
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += escapeChar(c);
  }
  const regex = new RegExp(`^${source}$`);
  return (rel) => regex.test(rel);
}

export const isMarkdownPath = (path: string) => /\.md$/i.test(path);

// True when a path relative to the graph folder is skipped: a test matches the path or a folder above it.
export function isExcluded(rel: string, skip: ((rel: string) => boolean)[]): boolean {
  const parts = rel.split('/');
  return parts.some((_, i) => skip.some((test) => test(parts.slice(0, i + 1).join('/'))));
}

// True when a file of a graph folder is a graph file: a YAML file, or a Markdown file when `markdown` is set.
export const isGraphFile = (name: string, markdown: boolean): boolean => isYamlPath(name) || (markdown && isMarkdownPath(name));

export const comparePaths = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// Lists the YAML files below a folder, and the Markdown files when `markdown` is set, in sorted order.
// A folder or a file that a test matches is skipped.
function yamlFiles(dir: string, skip: ((rel: string) => boolean)[], markdown: boolean, sub = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(dir, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${entry.name}` : entry.name;
    if (skip.some((test) => test(rel))) continue;
    if (entry.isDirectory()) found.push(...yamlFiles(dir, skip, markdown, rel));
    else if (entry.isFile() && isGraphFile(entry.name, markdown)) found.push(rel);
  }
  return found.sort(comparePaths);
}

const isMapping = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const FRONT_MATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

// Reads a Markdown page. The front matter is the fields of the node and the text after it is the body.
// It returns undefined for a file with no front matter. It throws for a front matter that is not valid.
export function readMarkdownNode(path: string, profile: Profile): Record<string, unknown> | undefined {
  return parseMarkdownNode(readFileSync(path, 'utf8'), path, profile);
}

// The same as readMarkdownNode, for the text of the page. `path` names the file in messages.
// `name` is the file name that gives the default id. It is the base name of `path` unless the caller gives another.
export function parseMarkdownNode(source: string, path: string, profile: Profile, name: string = basename(path)): Record<string, unknown> | undefined {
  const bodyField = profile.source.markdown!.body;
  const text = source.replace(/^\uFEFF/, '');
  const match = FRONT_MATTER.exec(text);
  if (!match) return undefined;
  let data: unknown;
  try {
    data = parse(match[1] ?? '');
  } catch (e) {
    throw new Error(`Cannot read the front matter of the graph file "${path}": ${(e as Error).message}`);
  }
  if (!isMapping(data)) throw new Error(`The front matter of the graph file "${path}" must be a mapping.`);
  if (bodyField in data) throw new Error(`The front matter of the graph file "${path}" has the key "${bodyField}", which is the body field. Remove the key.`);
  const node: Record<string, unknown> = { ...data };
  if (node[profile.source.id] === undefined || node[profile.source.id] === null || node[profile.source.id] === '') node[profile.source.id] = basename(name).replace(/\.md$/i, '');
  const body = text.slice(match[0].length).trim();
  if (body) node[bodyField] = body;
  return node;
}

// A file of a graph folder: its path relative to the folder, the path for messages, and a function that reads its text.
export interface GraphFile {
  rel: string;
  path: string;
  text: () => string;
}

// Builds the graph from the files of a folder, in the order of `entries`.
// `labels` holds the file of each node, for the error messages. `files` holds the absolute path of the file of each node.
// `warnings` names the Markdown files that are no node.
export function graphFromFiles(entries: GraphFile[], profile: Profile): { graph: Graph; labels: string[]; files: string[]; warnings: string[] } {
  const nodes: Record<string, unknown>[] = [];
  const labels: string[] = [];
  const files: string[] = [];
  const warnings: string[] = [];
  for (const { rel, path, text } of entries) {
    if (isMarkdownPath(rel)) {
      const node = parseMarkdownNode(text(), path, profile, rel);
      if (node) {
        nodes.push(node);
        labels.push(`File "${path}"`);
        files.push(resolve(path));
      } else warnings.push(`The Markdown file "${path}" has no front matter, so Semspec skips it.`);
      continue;
    }
    const data = parseInputText(text(), path, 'graph file');
    if (isMapping(data)) {
      nodes.push(data);
      labels.push(`File "${path}"`);
      files.push(resolve(path));
    } else if (Array.isArray(data) && data.length && data.every(isMapping)) {
      data.forEach((n, i) => {
        nodes.push(n);
        labels.push(`File "${path}", node ${i}`);
        files.push(resolve(path));
      });
    } else {
      throw new Error(`The graph file "${path}" must hold a mapping or a list of mappings.`);
    }
  }
  return { graph: { [profile.source.nodes]: nodes }, labels, files, warnings };
}

// Builds the graph from a folder. `exclude` holds the patterns of the paths to skip.
export function readGraphFolder(dir: string, profile: Profile, exclude: string[] = []): { graph: Graph; labels: string[]; files: string[]; warnings: string[] } {
  const entries = yamlFiles(dir, exclude.map(excludeMatcher), profile.source.markdown !== undefined).map((rel) => ({ rel, path: join(dir, rel), text: () => readFileSync(join(dir, rel), 'utf8') }));
  return graphFromFiles(entries, profile);
}
