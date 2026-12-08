// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Writes THIRD-PARTY-NOTICES.txt in the repository root. `npm run build` runs it after the CLI and the app.
//
// The file has 1 entry for each third-party package that the build inlines into the CLI bundle or the page.
// An entry holds the name, the version, the licence, the text of each licence file and the text of each NOTICE file.
// The set comes from `collect` in scripts/check-licences.mjs. It can be wider than the real set, never narrower.
// The script fails when an inlined package has no licence file. It never makes up a licence text.
//
// Usage: node scripts/write-third-party-notices.mjs [--root <dir>] [--licence-texts <dir>]
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, licenceOf, resolvePackage } from './check-licences.mjs';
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
// a licence that differs from the package.json, a text file that is missing or empty and a source that is missing.
export function readEntries(packages, texts = { index: {}, dir: LICENCE_TEXTS }) {
  const entries = [];
  const missing = [];
  const problems = [];
  const seen = new Set();
  const withOwnFile = new Set();
  for (const { dir, pkg, embeddedIn } of packages) {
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
      if (!given.source || !String(given.source).trim()) problems.push(`${name}@${version}: the index gives no source of the text`);
      else if (given.licence !== licence) problems.push(`${name}@${version}: the licence ${given.licence} in the index differs from the licence ${licence} in its package.json`);
      else if (!given.file || !existsSync(file)) problems.push(`${name}@${version}: the text file ${given.file} of the index is missing`);
      else if (readFileSync(file, 'utf8').trim() === '') problems.push(`${name}@${version}: the text file ${given.file} of the index is empty`);
      else {
        licences = [{ file: given.file, text: readFileSync(file, 'utf8').trim() }];
        source = given.source;
      }
    }
    if (licences.length === 0) {
      if (!Object.hasOwn(texts.index, name)) missing.push(`${name}@${version}`);
      continue;
    }
    entries.push({ name, version, licence, licences, source, embeddedIn, notices: textFiles(dir, NOTICE_FILE) });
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
    if (e.embeddedIn) lines.push('', `The code of this package is inside the files of ${e.embeddedIn}.`);
    if (e.source) lines.push('', `The licence text comes from ${e.source}, because the npm package ships no licence file.`);
    for (const l of e.licences) lines.push('', `--- ${l.file} ---`, '', l.text);
    for (const n of e.notices) lines.push('', `--- ${n.file} ---`, '', n.text);
  }
  return `${lines.join('\n')}\n`;
}

// Checks the dependencies of the packages that have a module in the page. A dependency without a module in the page
// needs an item in `deps`, which maps a host name to { dependency name: { status, reason } }. The status is `embedded`
// (the code is inside the files of the host) or `absent` (the code is not in the page).
// Returns { problems, embedded } where `embedded` is a Map<dir, host name> of the embedded dependencies.
export function checkDependencies(pageDirs, deps) {
  const problems = [];
  const embedded = new Map();
  const hosts = new Map(); // host name -> dependency names
  for (const dir of pageDirs) {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const names = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies });
    hosts.set(pkg.name, [...new Set([...(hosts.get(pkg.name) ?? []), ...names])]);
    for (const name of names) {
      const target = resolvePackage(name, dir);
      if (!target || pageDirs.has(target)) continue;
      const item = deps[pkg.name]?.[name];
      if (!item) problems.push(`${pkg.name} -> ${name}: the dependency has no module in the page and the file dependencies.json does not name it`);
      else if (item.status === 'embedded') embedded.set(target, pkg.name);
    }
  }
  const pageNames = new Set([...pageDirs].map((dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name));
  for (const [host, items] of Object.entries(deps)) {
    if (!hosts.has(host)) {
      problems.push(`${host}: the file dependencies.json names a host that the page does not hold`);
      continue;
    }
    for (const [name, item] of Object.entries(items)) {
      if (!hosts.get(host).includes(name)) problems.push(`${host} -> ${name}: the file dependencies.json names a dependency that the host does not have`);
      else if (pageNames.has(name)) problems.push(`${host} -> ${name}: the file dependencies.json names a dependency that has a module in the page`);
      if (item?.status !== 'embedded' && item?.status !== 'absent') problems.push(`${host} -> ${name}: the item has no status embedded or absent`);
      if (typeof item?.reason !== 'string' || item.reason.trim() === '') problems.push(`${host} -> ${name}: the item has no reason`);
    }
  }
  return { problems, embedded };
}

// Finds the inlined packages of a repository root and writes the file. Throws an Error that names each package without a licence file.
// `licenceTexts` is the folder with index.json and the text files for packages that ship no licence file.
export async function writeThirdPartyNotices(root, licenceTexts = LICENCE_TEXTS) {
  const { inlined, pageModuleDirs } = await collect(root, { external: CLI_EXTERNALS, appModules: join(root, 'packages', 'app', 'build-info', 'modules.json') });
  const indexFile = join(licenceTexts, 'index.json');
  const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : {};
  const depsFile = join(licenceTexts, 'dependencies.json');
  const deps = existsSync(depsFile) ? JSON.parse(readFileSync(depsFile, 'utf8')) : {};
  const checked = checkDependencies(pageModuleDirs, deps);
  const packages = [...inlined].map(([dir, info]) => ({ dir, pkg: info.pkg }));
  for (const [dir, host] of checked.embedded) {
    const known = packages.find((p) => p.dir === dir);
    if (known) known.embeddedIn = host;
    else packages.push({ dir, pkg: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')), embeddedIn: host });
  }
  const { entries, missing, problems } = readEntries(packages, { index, dir: licenceTexts });
  problems.push(...checked.problems);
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
    const textsArg = args.indexOf('--licence-texts');
    const entries = await writeThirdPartyNotices(root, textsArg >= 0 ? resolve(args[textsArg + 1]) : LICENCE_TEXTS);
    console.log(`wrote THIRD-PARTY-NOTICES.txt with ${entries.length} entries`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
