// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The command `semspec init`: writes a starter profile, a graph folder with 1 example node of each kind and the JSON Schema of each kind.
// The starter files are plain files in the folder `starter` of the cli package. The command copies them and adds the schemas.
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kindSchemas } from '@semspec/core';
import { UsageError } from './check';
import { loadProfile } from './inputs';

// The folder of the starter files. It is the same relative path from the source and from the built file.
const STARTER = fileURLToPath(new URL('../starter/', import.meta.url));
// The profile of the starter, relative to the folder `--dir`. The schemas go next to it.
const PROFILE = 'requirements/profile.yaml';
const SCHEMAS = 'requirements/schemas';

export interface InitArgs {
  dir: string;
}

// Reads the arguments after `init`.
export function parseInitArgs(argv: string[]): InitArgs {
  const out: InitArgs = { dir: '.' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new UsageError('The option --dir needs a value.');
      out.dir = value;
    } else throw new UsageError(a.startsWith('--') ? `Unknown option "${a}".` : `Unexpected argument "${a}".`);
  }
  return out;
}

// The paths of all files under a folder, relative to it, sorted.
function filesUnder(folder: string, prefix = ''): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((e) => (e.isDirectory() ? filesUnder(join(folder, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]));
}

// What the command writes: a path relative to `--dir` and the text of the file.
export function starterFiles(): { path: string; text: string }[] {
  const copied = filesUnder(STARTER).map((path) => ({ path, text: readFileSync(join(STARTER, path), 'utf8') }));
  const schemas = Object.entries(kindSchemas(loadProfile(join(STARTER, PROFILE)))).map(([kind, schema]) => ({
    path: `${SCHEMAS}/${kind}.schema.json`,
    text: `${JSON.stringify(schema, null, 2)}\n`,
  }));
  return [...copied, ...schemas];
}

// The first path on the way to `file` that blocks it: the file itself, or a parent that is not a folder. It returns undefined when nothing blocks.
function blocker(root: string, file: string): string | undefined {
  const parts = relative(root, file).split(/[\\/]/);
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    let stat;
    try {
      stat = lstatSync(current);
    } catch {
      return undefined;
    }
    if (current === file || !stat.isDirectory()) return current;
  }
  return undefined;
}

// Writes the starter files under `args.dir`. It writes nothing when a file exists already, and it throws an error that names each such file.
// It returns the paths that it wrote.
export function initProject(args: InitArgs): string[] {
  const root = resolve(args.dir);
  const files = starterFiles().map((f) => ({ ...f, target: join(root, f.path) }));
  const blocked = files.flatMap((f) => blocker(root, f.target) ?? []);
  if (blocked.length) {
    const names = [...new Set(blocked)].map((p) => join(args.dir, relative(root, p)));
    throw new Error(`Nothing was written. ${names.length === 1 ? 'This file exists already' : 'These files exist already'}:\n${names.map((n) => `  ${n}`).join('\n')}\nMove ${names.length === 1 ? 'it' : 'them'} away or use another folder with --dir.`);
  }
  for (const f of files) {
    mkdirSync(dirname(f.target), { recursive: true });
    // The flag wx fails when the file exists, so a file that appears after the check stays as it is.
    writeFileSync(f.target, f.text, { flag: 'wx' });
  }
  return files.map((f) => join(args.dir, f.path));
}

// The text of the result: 1 line for each file and the commands to try.
export function formatInit(written: string[], args: InitArgs): string {
  const profile = join(args.dir, PROFILE);
  const graph = join(args.dir, 'requirements/graph');
  return [
    ...written.map((p) => `wrote ${p}`),
    `${written.length} files written. Check them with:`,
    `  semspec check --graph ${graph} --profile ${profile}`,
  ].join('\n');
}
