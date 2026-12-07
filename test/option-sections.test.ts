// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the pure logic of the option sections. Each test runs on 2 fixture profiles with different keys.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { optionCard, optionSectionsFor, optionValue, type Graph, type OptionSectionSpec, type Profile } from '@semspec/core';
import { validateProfile } from '../packages/cli/src/validate';

const load = (name: string) => ({
  graph: JSON.parse(readFileSync(new URL(`../fixtures/${name}/graph.json`, import.meta.url), 'utf8')) as Graph,
  profile: JSON.parse(readFileSync(new URL(`../fixtures/${name}/profile.json`, import.meta.url), 'utf8')) as Profile,
});

const product = load('product');
const glossary = load('glossary');
const nodeOf = (g: { graph: Graph }, id: string) => ((g.graph as any).nodes ?? (g.graph as any).entries).find((n: any) => n.id === id) as any;
const specOf = (g: { profile: Profile }) => g.profile.details!.optionSections![0];

describe('the card of an option section', () => {
  it('shows the primary value as the heading and the secondary value as the text', () => {
    const [a, b] = nodeOf(product, 'story-pay-by-card').rules;
    expect(optionCard(a, specOf(product))).toMatchObject({ heading: 'Charge once', text: 'A card pays a basket one time.' });
    const [c] = nodeOf(glossary, 'scale').uses;
    expect(optionCard(c, specOf(glossary))).toMatchObject({ heading: 'Warm up', text: 'Tip: Play it slowly.' });
    expect(b.name).toBe('Keep the basket');
  });

  it('gives no text line when the object has no secondary value', () => {
    const [, b] = nodeOf(product, 'story-pay-by-card').rules;
    expect(optionCard(b, specOf(product)).text).toBeUndefined();
    const [, d] = nodeOf(glossary, 'scale').uses;
    const card = optionCard(d, specOf(glossary));
    expect(card.text).toBeUndefined();
    expect(card.lines).toEqual([]);
  });

  it('gives 1 line for each row with a value, in the order of the rows', () => {
    const [a] = nodeOf(product, 'story-pay-by-card').rules;
    const lines = optionCard(a, specOf(product)).lines;
    expect(lines.map((l) => l.label)).toEqual(['Team', 'Active', 'Regions', 'Maximum', 'Standard', 'Related', 'Limits']);
    const reversed: OptionSectionSpec = { ...specOf(product), rows: [...specOf(product).rows!].reverse() };
    expect(optionCard(a, reversed).lines.map((l) => l.label)).toEqual(['Limits', 'Related', 'Standard', 'Maximum', 'Regions', 'Active', 'Team']);
  });

  it('reads the value of a row at a dotted path and gives no line for a path with no value', () => {
    const [c] = nodeOf(glossary, 'scale').uses;
    const card = optionCard(c, specOf(glossary));
    expect(card.lines.map((l) => [l.label, l.value])).toEqual([['See also', 'chord'], ['Checked', 'Yes'], ['Scores', '[3,4]']]);
    const none = optionCard({ heading: 'H', link: {}, check: null }, specOf(glossary));
    expect(none.lines).toEqual([]);
    expect(optionCard({ heading: 'H', check: { done: '' } }, specOf(glossary)).lines).toEqual([]);
  });
});

describe('the literal keys of an option section', () => {
  const dotted: OptionSectionSpec = { title: 'T', field: 'a.list', primary: 'name.short', secondary: 'note.text' };
  const object = { 'name.short': 'Head', 'note.text': 'Under it', name: { short: 'Wrong' } };

  it('reads primary and secondary as literal keys that can hold a dot', () => {
    expect(optionCard(object, dotted)).toEqual({ heading: 'Head', text: 'Under it', lines: [] });
  });

  it('keeps a section whose list field is a literal key that holds a dot', () => {
    expect(optionSectionsFor([dotted], 'any', { 'a.list': [object] })).toEqual([dotted]);
    expect(optionSectionsFor([dotted], 'any', { a: { list: [object] } })).toEqual([]);
  });
});

describe('the value of a row', () => {
  it('shows a text or a number as it is', () => {
    expect(optionValue('EU')).toBe('EU');
    expect(optionValue(3)).toBe('3');
    expect(optionValue(0)).toBe('0');
    const card = optionCard({ name: 'N', max: 3, owner: { team: 'web' } }, specOf(product));
    expect(card.lines.map((l) => l.value)).toEqual(['web', '3']);
  });

  it('shows a boolean as Yes or No', () => {
    expect(optionValue(true)).toBe('Yes');
    expect(optionValue(false)).toBe('No');
    const card = optionCard({ name: 'N', active: false }, specOf(product));
    expect(card.lines).toEqual([{ label: 'Active', value: 'No' }]);
  });

  it('joins a list of texts with a comma and a space', () => {
    expect(optionValue(['EU', 'UK'])).toBe('EU, UK');
    expect(optionValue(['EU'])).toBe('EU');
  });

  it('shows any other value as compact JSON', () => {
    expect(optionValue({ perDay: 2, currency: 'EUR' })).toBe('{"perDay":2,"currency":"EUR"}');
    expect(optionValue([1, 2])).toBe('[1,2]');
    expect(optionValue(['a', 1])).toBe('["a",1]');
  });
});

describe('the node that a row value names', () => {
  const found = { graph: 'g2', id: 'std-card-data', title: 'Card Data Standard' };
  const resolve = (id: string) => (id === found.id ? found : undefined);

  it('gives the node with its title when a node has the row value as its id', () => {
    const [a] = nodeOf(product, 'story-pay-by-card').rules;
    const line = optionCard(a, specOf(product), resolve).lines.find((l) => l.label === 'Standard');
    expect(line).toEqual({ label: 'Standard', value: 'Card Data Standard', node: found });
  });

  it('gives the text as it is when no node has the row value as its id', () => {
    const [, b] = nodeOf(product, 'story-pay-by-card').rules;
    const line = optionCard(b, specOf(product), resolve).lines.find((l) => l.label === 'Standard');
    expect(line).toEqual({ label: 'Standard', value: 'no-such-node' });
  });

  it('resolves no id for a value that is not a text or a number', () => {
    const asked: string[] = [];
    optionCard({ name: 'N', active: true, regions: ['EU'], limits: { a: 1 } }, specOf(product), (id) => (asked.push(id), undefined));
    expect(asked).toEqual([]);
  });
});

describe('the option sections of a node', () => {
  const sections: OptionSectionSpec[] = [
    { title: 'A', field: 'items', primary: 'p', secondary: 's', kinds: ['one'] },
    { title: 'B', field: 'items', primary: 'p', secondary: 's' },
    { title: 'C', field: 'other', primary: 'p', secondary: 's' },
  ];
  const data = { items: [{ p: 'x' }], other: [] };

  it('keeps a section with a list of kinds only for a node of these kinds', () => {
    expect(optionSectionsFor(sections, 'one', data).map((s) => s.title)).toEqual(['A', 'B']);
    expect(optionSectionsFor(sections, 'two', data).map((s) => s.title)).toEqual(['B']);
  });

  it('keeps a section with no list of kinds for each node that has the list field', () => {
    expect(optionSectionsFor(sections, 'any-kind', data).map((s) => s.title)).toEqual(['B']);
    expect(optionSectionsFor(sections, 'any-kind', { other: [{ p: 'y' }] }).map((s) => s.title)).toEqual(['C']);
    expect(optionSectionsFor(sections, 'one', {})).toEqual([]);
    expect(optionSectionsFor(undefined, 'one', data)).toEqual([]);
  });
});

describe('the schema of an option section', () => {
  const profile = (entry: unknown) => ({ ...product.profile, details: { optionSections: [entry] } });
  const base = { title: 'T', field: 'f', primary: 'p', secondary: 's' };

  it('accepts the option sections of the fixture profiles', () => {
    expect(validateProfile(product.profile)).toEqual([]);
    expect(validateProfile(glossary.profile)).toEqual([]);
  });

  it('accepts kinds and rows with a label and a path', () => {
    expect(validateProfile(profile({ ...base, kinds: ['story'], rows: [{ label: 'L', path: 'a.b' }] }))).toEqual([]);
  });

  it('rejects an unknown key inside an optionSections entry and inside a row', () => {
    expect(validateProfile(profile({ ...base, extra: 1 })).join('\n')).toMatch(/optionSections\/0 must NOT have additional properties/);
    expect(validateProfile(profile({ ...base, rows: [{ label: 'L', path: 'a', link: true }] })).join('\n')).toMatch(/rows\/0 must NOT have additional properties/);
  });

  it('rejects a row with no path and a kinds value that is not a list of texts', () => {
    expect(validateProfile(profile({ ...base, rows: [{ label: 'L' }] })).join('\n')).toMatch(/path/);
    expect(validateProfile(profile({ ...base, kinds: 'story' })).join('\n')).toMatch(/kinds/);
    expect(validateProfile(profile({ ...base, kinds: [3] })).join('\n')).toMatch(/kinds/);
  });
});
