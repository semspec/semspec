// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the fixtures of the first-party adapter packages: each package has fixtures, says which of them are real, and holds no path of a machine.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const repo = new URL('..', import.meta.url).pathname;
const dir = (name: string) => join(repo, 'packages', 'adapters', name);
const NATIVE = ['jest-json', 'playwright-json', 'node-test', 'go-test-json'];
const ALL = ['junit', 'vitest-json', 'trx', ...NATIVE];

describe('the fixtures of the adapter packages', () => {
  it('has a section Fixtures in the README of each adapter package that says which fixtures are real', () => {
    for (const name of ALL) {
      const readme = readFileSync(join(dir(name), 'README.md'), 'utf8');
      expect(readme, name).toMatch(/\n## Fixtures\n/);
      expect(readme, name).toMatch(/\breal\b/);
      expect(readme, name).toMatch(/written by hand/);
    }
  });

  it('has fixtures of a real run in the folder test/fixtures of each native adapter package', () => {
    for (const name of NATIVE) {
      const files = readdirSync(join(dir(name), 'test', 'fixtures'));
      expect(files.length, name).toBeGreaterThan(0);
      const readme = readFileSync(join(dir(name), 'README.md'), 'utf8');
      for (const file of files) expect(readme, `${name} README names ${file}`).toContain(file);
    }
  });

  it('holds no home folder, no temporary folder and no machine name in the fixtures', () => {
    for (const name of NATIVE) {
      for (const file of readdirSync(join(dir(name), 'test', 'fixtures'))) {
        const text = readFileSync(join(dir(name), 'test', 'fixtures', file), 'utf8');
        expect(text, `${name}/${file}`).not.toMatch(/\/Users\/|\/home\/|\/private\/|\/tmp\/|\/var\/folders|C:\\\\Users/);
      }
    }
  });

  it('has a fixtures folder of the 2 older adapter packages at the root of the repository', () => {
    for (const file of ['node-test.xml', 'nextest.xml', 'playwright.xml', 'vitest-cart.json', 'vitest-semspec-cut.json']) expect(existsSync(join(repo, 'fixtures', 'evidence', file)), file).toBe(true);
  });
});
