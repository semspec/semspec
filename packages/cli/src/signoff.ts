// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The I/O of the sign-off: the hash of the test files that the fingerprint needs.
// The core computes the fingerprint and takes the hashes as input. See packages/core/src/signoff.ts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { SIGNOFF_FILE_HASHES_KEY, evidenceOf, graphTestFiles, type Graph, type Profile } from '@semspec/core';

// The hash of the content of 1 file, as 32 hex digits.
const fileHash = (content: Buffer): string => createHash('sha256').update(content).digest('hex').slice(0, 32);

// The graph with the hash of each test file that its sign-off kinds name. The profile asks for the hashes with
// `signoff.fingerprint.testFiles`. Without that, the graph stays as it is. A file is relative to the evidence root,
// or to the folder of the profile when the profile has no evidence. A file outside that folder or one that cannot be read has no hash.
export function withSignoffHashes(graph: Graph, profile: Profile, profilePath: string): Graph {
  const files = graphTestFiles(profile, graph);
  if (!profile.signoff?.fingerprint?.testFiles) return graph;
  const root = resolve(dirname(profilePath), evidenceOf(profile)?.root ?? '.');
  const hashes: Record<string, string> = {};
  for (const file of files) {
    const path = resolve(root, file.replace(/^(\.\/)+/, ''));
    const inside = relative(root, path);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) continue;
    try {
      hashes[file] = fileHash(readFileSync(path));
    } catch {
      // A file that is missing has no hash. The fingerprint then holds an empty hash for it.
    }
  }
  return { ...graph, [SIGNOFF_FILE_HASHES_KEY]: hashes };
}
