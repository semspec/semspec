// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Writes THIRD-PARTY-NOTICES.txt in the repository root. `npm run build` runs it after the CLI and the app.
//
// The file has 1 entry for each third-party package that the build inlines into the CLI bundle or the page.
// An entry holds the name, the version, the licence, the text of each licence file and the text of each NOTICE file.
// The set comes from `collect` in scripts/check-licences.mjs. It can be wider than the real set, never narrower.
// The script fails when an inlined package has no licence file. It never makes up a licence text.
//
// Usage: node scripts/write-third-party-notices.mjs [--root <dir>]
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, licenceOf } from './check-licences.mjs';
import { CLI_EXTERNALS } from '../packages/cli/scripts/externals.mjs';

const LICENCE_FILE = /^(licen[cs]e|licen[cs]ing|copying|unlicense)([-_. ].*)?$/i;
const NOTICE_FILE = /^notice([-_. ].*)?$/i;
const RULE = '='.repeat(78);

// The text files of a package folder whose name matches the pattern, sorted by name.
function textFiles(dir, pattern) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && pattern.test(e.name))
    .map((e) => ({ file: e.name, text: readFileSync(join(dir, e.name), 'utf8').trim() }))
    .filter((f) => f.text.length > 0)
    .sort((a, b) => a.file.localeCompare(b.file));
}

// The folder of the licence texts that the repository holds for packages that ship no licence file.
const LICENCE_TEXTS = fileURLToPath(new URL('./licence-texts', import.meta.url));

// Reads the entries of the package folders. `packages` is an iterable of { dir, pkg }.
// `texts` is { index, dir }: the content of index.json and the folder of its text files.
// Returns { entries, missing, problems }. `missing` names each package without a licence file text.
// `problems` names each fault of the index: a package that is not inlined, a package that ships its own licence file,
// a licence that differs from the package.json and a text file that is missing.
export function readEntries(packages, texts = { index: {}, dir: LICENCE_TEXTS }) {
  const entries = [];
  const missing = [];
  const problems = [];
  const seen = new Set();
  const withOwnFile = new Set();
  for (const { dir, pkg } of packages) {
    const name = pkg.name ?? dir;
    const version = pkg.version ?? '?';
    seen.add(name);
    let licences = textFiles(dir, LICENCE_FILE);
    const licence = licenceOf(pkg) ?? '(none)';
    let source;
    if (licences.length > 0) withOwnFile.add(name);
    else if (Object.hasOwn(texts.index, name)) {
      const given = texts.index[name];
      const file = join(texts.dir, given.file ?? '');
      if (given.licence !== licence) problems.push(`${name}@${version}: the licence ${given.licence} in the index differs from the licence ${licence} in its package.json`);
      else if (!given.file || !existsSync(file)) problems.push(`${name}@${version}: the text file ${given.file} of the index is missing`);
      else {
        licences = [{ file: given.file, text: readFileSync(file, 'utf8').trim() }];
        source = given.source;
      }
    }
    if (licences.length === 0) {
      if (!Object.hasOwn(texts.index, name)) missing.push(`${name}@${version}`);
      continue;
    }
    entries.push({ name, version, licence, licences, source, notices: textFiles(dir, NOTICE_FILE) });
  }
  for (const name of Object.keys(texts.index)) {
    if (!seen.has(name)) problems.push(`${name}: the index names a package that the build does not inline`);
    else if (withOwnFile.has(name)) problems.push(`${name}: the index names a package that ships its own licence file`);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return { entries, missing, problems };
}

// Renders the entries as the text of THIRD-PARTY-NOTICES.txt.
export function render(entries) {
  const lines = [
    'Third-party notices',
    '',
    'The command line tool and the page of Semspec hold the packages below.',
    'Each entry gives the name, the version, the licence and the text of the licence file of the package.',
    'An entry also gives the text of the NOTICE file of the package when it has one.',
  ];
  for (const e of entries) {
    lines.push('', RULE, `${e.name} ${e.version}`, `Licence: ${e.licence}`, RULE);
    if (e.source) lines.push('', `The licence text comes from ${e.source}, because the npm package ships no licence file.`);
    for (const l of e.licences) lines.push('', `--- ${l.file} ---`, '', l.text);
    for (const n of e.notices) lines.push('', `--- ${n.file} ---`, '', n.text);
  }
  return `${lines.join('\n')}\n`;
}

// Finds the inlined packages of a repository root and writes the file. Throws an Error that names each package without a licence file.
// `licenceTexts` is the folder with index.json and the text files for packages that ship no licence file.
export async function writeThirdPartyNotices(root, licenceTexts = LICENCE_TEXTS) {
  const { inlined } = await collect(root, { external: CLI_EXTERNALS });
  const indexFile = join(licenceTexts, 'index.json');
  const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : {};
  const { entries, missing, problems } = readEntries([...inlined].map(([dir, info]) => ({ dir, pkg: info.pkg })), { index, dir: licenceTexts });
  if (missing.length > 0) {
    throw new Error(`THIRD-PARTY-NOTICES.txt cannot be written. These inlined packages have no licence file: ${missing.sort().join(', ')}.`);
  }
  if (problems.length > 0) {
    throw new Error(`THIRD-PARTY-NOTICES.txt cannot be written. The licence texts of the repository have faults: ${problems.join('; ')}.`);
  }
  writeFileSync(join(root, 'THIRD-PARTY-NOTICES.txt'), render(entries));
  return entries;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const rootArg = args.indexOf('--root');
  const root = realpathSync(resolve(rootArg >= 0 ? args[rootArg + 1] : fileURLToPath(new URL('..', import.meta.url))));
  try {
    const entries = await writeThirdPartyNotices(root);
    console.log(`wrote THIRD-PARTY-NOTICES.txt with ${entries.length} entries`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
