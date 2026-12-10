// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Unit tests of the sign-off in the core: the fingerprint, the entries and their state, the entry builder,
// the profile and graph validation, the gates, the read side and the RDF export. No test reads a file.
import { describe, expect, it } from 'vitest';
import { GATE_KINDS, buildIndex, buildModel, buildSignoffEntry, datasetOf, gateFindings, indexGraphs, nodeDetail, normalise, nodeSignoff, profileSignoffProblems, readSignoffRecords, signoffFingerprint, signoffTestFiles, slice, sliceMarkdown, toJsonLd, toTurtle, validateGraph, type Profile } from '@semspec/core';
import { ALICE, BOB, graphOf, modelOf, ownerNode, signoffVariants, type SignoffVariant } from './helpers/signoff';

const fingerprintOf = (v: SignoffVariant, node: Record<string, unknown>, hashes?: Record<string, string>) => signoffFingerprint(normalise(v.input as any), node, hashes);

// A copy of the variant with a changed `signoff` key.
const withSignoff = (v: SignoffVariant, signoff: Record<string, unknown>): SignoffVariant => ({ ...v, input: { ...v.input, signoff }, profile: { ...v.profile, signoff } as unknown as Profile });

describe('the fingerprint of a node', () => {
  it('fields: covers the statement and the text of each part by default, and the fields that the profile names', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const print = fingerprintOf(v, base);
      expect(print).toMatch(/^[0-9a-f]{14}$/);
      expect(fingerprintOf(v, { ...base, [n.statement]: 'The system keeps a different record.' })).not.toBe(print);
      const parts = base[n.parts] as Record<string, unknown>[];
      expect(fingerprintOf(v, { ...base, [n.parts]: [{ ...parts[0], [n.partText]: 'Another text.' }, parts[1]] })).not.toBe(print);
      expect(fingerprintOf(v, { ...base, [n.parts]: [parts[0]] })).not.toBe(print);
      // A field that is not in the list does not count, and a field that the profile names does.
      const other = { ...base, title: 'A new title', [n.extra]: 'Another remark.' };
      const named = withSignoff(v, { ...v.profile.signoff!, fingerprint: { fields: [n.statement, n.extra] } });
      expect(fingerprintOf(named, other)).not.toBe(fingerprintOf(named, base));
      const narrow = withSignoff(v, { ...v.profile.signoff!, fingerprint: { fields: [n.statement] } });
      expect(fingerprintOf(narrow, other)).toBe(fingerprintOf(narrow, base));
      // The default list is the statement field of the profile. A field outside of it changes nothing.
      const plain = withSignoff(v, { kinds: v.profile.signoff!.kinds, field: v.profile.signoff!.field });
      expect(fingerprintOf(plain, { ...base, [n.extra]: 'Never read.', title: 'Never read.' })).toBe(fingerprintOf(plain, base));
      // The sign-off field itself is no part of the fingerprint.
      expect(fingerprintOf(v, { ...base, [n.sign]: [{ [n.email]: 'x@example.org' }] })).toBe(print);
    }
  });

  it('evidence: covers the file and the title of each linked check, and a hash of the test file when the profile asks', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const print = fingerprintOf(v, base);
      const parts = base[n.parts] as Record<string, any>[];
      const withCheck = (check: Record<string, unknown>) => ({ ...base, [n.parts]: [parts[0], { ...parts[1], [n.checks]: [check] }] });
      const check = { [n.typeField]: n.checkType, [n.fileField]: 'tests/record.test.ts', [n.titleField]: 'keeps the lines' };
      expect(fingerprintOf(v, withCheck(check))).toBe(print);
      expect(fingerprintOf(v, withCheck({ ...check, [n.titleField]: 'drops the lines' }))).not.toBe(print);
      expect(fingerprintOf(v, withCheck({ ...check, [n.fileField]: 'tests/other.test.ts' }))).not.toBe(print);
      expect(fingerprintOf(v, withCheck({ ...check, [n.titleField]: 'keeps the lines', extraNote: 'not in the key' }))).toBe(print);
      expect(fingerprintOf(v, { ...base, [n.parts]: [parts[0], { ...parts[1], [n.checks]: [...parts[1][n.checks], { [n.typeField]: n.checkType, [n.fileField]: 'tests/b.test.ts', [n.titleField]: 'second' }] }] })).not.toBe(print);
      // A hash of the test file counts only when the profile asks for it.
      const hashed = withSignoff(v, { ...v.profile.signoff!, fingerprint: { ...v.profile.signoff!.fingerprint, testFiles: true } });
      const one = fingerprintOf(hashed, base, { 'tests/record.test.ts': 'aaa' });
      expect(one).not.toBe(fingerprintOf(hashed, base, { 'tests/record.test.ts': 'bbb' }));
      expect(fingerprintOf(v, base, { 'tests/record.test.ts': 'aaa' })).toBe(fingerprintOf(v, base, { 'tests/record.test.ts': 'bbb' }));
      expect(signoffTestFiles(normalise(hashed.input as any), base)).toEqual(['tests/record.test.ts']);
      // The file field comes from the evidence key rule when the profile has evidence.
      const evidence = { record: 'r.json', root: '.', inputs: ['.'], adapters: [{ adapter: 'vitest-json', key: { rule: 'file-name', file: 'artifact', name: n.titleField } }] };
      const viaRule = normalise({ ...hashed.input, evidence } as any);
      const moved = { ...base, [n.parts]: [{ ...parts[1], [n.checks]: [{ [n.typeField]: n.checkType, artifact: 'tests/rule.test.ts', [n.fileField]: 'tests/detail.test.ts', [n.titleField]: 'x' }] }] };
      expect(signoffTestFiles(viaRule, moved)).toEqual(['tests/rule.test.ts']);
    }
  });

  it('normalised: ignores a change of white space and of line breaks only', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const print = fingerprintOf(v, base);
      const parts = base[n.parts] as Record<string, unknown>[];
      const spaced = { ...base, [n.statement]: '  The system   keeps a record\n of each\tchange.\n', [n.parts]: [{ ...parts[0], [n.partText]: 'A change adds\n  a line to the record. ' }, parts[1]] };
      expect(fingerprintOf(v, spaced)).toBe(print);
      // A change of a word is a change.
      expect(fingerprintOf(v, { ...base, [n.statement]: 'The system keeps a record of each  changes.' })).not.toBe(print);
      // Words that run together are a change, not white space only.
      expect(fingerprintOf(v, { ...base, [n.statement]: 'The system keeps a recordof each change.' })).not.toBe(print);
      // A list is not 1 text: ["a b"] and ["a", "b"] differ.
      const listed = withSignoff(v, { ...v.profile.signoff!, fingerprint: { fields: [n.extra] } });
      expect(fingerprintOf(listed, { ...base, [n.extra]: ['a b'] })).not.toBe(fingerprintOf(listed, { ...base, [n.extra]: ['a', 'b'] }));
    }
  });

  it('stable: does not depend on the order of the keys of a node or on the order of the nodes in the graph', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const reversed = Object.fromEntries(Object.entries(base).reverse());
      const parts = (base[n.parts] as Record<string, unknown>[]).map((p) => Object.fromEntries(Object.entries(p).reverse()));
      expect(fingerprintOf(v, { ...reversed, [n.parts]: parts })).toBe(fingerprintOf(v, base));
      // The check list order and the key order of a check do not matter.
      const two = [{ [n.typeField]: n.checkType, [n.fileField]: 'a.test.ts', [n.titleField]: 'one' }, { [n.typeField]: n.checkType, [n.fileField]: 'b.test.ts', [n.titleField]: 'two' }];
      const flipped = [{ [n.titleField]: 'two', [n.fileField]: 'b.test.ts', [n.typeField]: n.checkType }, two[0]];
      const first = (list: unknown[]) => ({ ...base, [n.parts]: [{ [n.partId]: 'x', [n.partText]: 'T', [n.checks]: list }] });
      expect(fingerprintOf(v, first(flipped))).toBe(fingerprintOf(v, first(two)));
      // The model gives the same fingerprint for each node, whatever the order of the nodes in the graph.
      const other = ownerNode(v, 'node-2', { [n.statement]: 'A second node.' });
      const a = modelOf(v, [base, other]);
      const b = modelOf(v, [other, base]);
      for (const id of ['node-1', 'node-2']) expect(a.nodes.find((x) => x.id === id)!.signoff!.fingerprint).toBe(b.nodes.find((x) => x.id === id)!.signoff!.fingerprint);
    }
  });
});

describe('the sign-off entries of a node', () => {
  it('field: the profile names the field and the kinds, and the entry holds the person, the date and the fingerprint', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const entry = buildSignoffEntry(v.profile, base, ALICE, '2026-01-31');
      expect(entry).toEqual({ [n.name]: ALICE.name, [n.email]: ALICE.email, [n.date]: '2026-01-31', [n.print]: fingerprintOf(v, base) });
      expect(Object.keys(entry).sort()).toEqual([n.name, n.email, n.date, n.print].sort());
      const signed = { ...base, [n.sign]: [entry] };
      expect(readSignoffRecords(v.profile, signed)).toEqual([{ name: ALICE.name, email: ALICE.email, date: '2026-01-31', fingerprint: fingerprintOf(v, base) }]);
      // A node of another kind has no sign-off, whatever its field holds.
      expect(nodeSignoff(v.profile, { ...signed, [n.kind]: 'test' })).toBeUndefined();
      expect(() => buildSignoffEntry(v.profile, { ...base, [n.kind]: 'test' }, ALICE, '2026-01-31')).toThrow(/takes no sign-off/);
      expect(() => buildSignoffEntry(v.profile, base, { name: '', email: 'a@b.c' }, '2026-01-31')).toThrow(/name and the email/);
      // A Date becomes a UTC timestamp.
      expect(buildSignoffEntry(v.profile, base, ALICE, new Date('2026-01-31T09:30:00.123Z'))[n.date]).toBe('2026-01-31T09:30:00Z');
    }
  });

  it('many: a node holds the sign-offs of several people, and a new entry of a person replaces the earlier one', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const e = (who: { name: string; email: string }, date: string, print = fingerprintOf(v, base)) => ({ [n.name]: who.name, [n.email]: who.email, [n.date]: date, [n.print]: print });
      const list = [e(ALICE, '2026-01-01', 'old'), e(BOB, '2026-01-02'), e({ name: 'Alice E.', email: 'ALICE@example.org' }, '2026-01-03')];
      const records = readSignoffRecords(v.profile, { ...base, [n.sign]: list });
      expect(records.map((r) => `${r.email}|${r.date}`)).toEqual(['bob@example.org|2026-01-02', 'ALICE@example.org|2026-01-03']);
      const state = nodeSignoff(v.profile, { ...base, [n.sign]: list })!;
      expect(state.entries.map((x) => x.state)).toEqual(['current', 'current']);
    }
  });

  it('state: an entry is current when its fingerprint equals the one of the node, and outdated when not, in the model of each node', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const entry = buildSignoffEntry(v.profile, base, ALICE, '2026-01-31');
      const model = modelOf(v, [{ ...base, [n.sign]: [entry] }]);
      const node = model.nodes.find((x) => x.id === 'node-1')!;
      expect(node.signoff).toMatchObject({ signed: true, fingerprint: entry[n.print], entries: [{ email: ALICE.email, state: 'current' }] });
      // The node changes after the sign-off.
      const changed = modelOf(v, [{ ...base, [n.statement]: 'A new statement.', [n.sign]: [entry] }]).nodes.find((x) => x.id === 'node-1')!;
      expect(changed.signoff).toMatchObject({ signed: false, entries: [{ email: ALICE.email, state: 'outdated' }] });
      expect(changed.signoff!.fingerprint).not.toBe(entry[n.print]);
      // The parts and the checks of the model get no sign-off.
      expect(model.nodes.filter((x) => x.signoff).map((x) => x.id)).toEqual(['node-1']);
      // The index keeps the state on the node.
      expect(buildIndex(model).byId.get('node-1')!.signoff!.signed).toBe(true);
    }
  });

  it('no-policy: 1 current sign-off of any person makes a node signed off, and the model states no number of sign-offs', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const stale = { ...buildSignoffEntry(v.profile, base, BOB, '2026-01-01'), [n.print]: 'stale' };
      const mixed = nodeSignoff(v.profile, { ...base, [n.sign]: [stale] })!;
      expect(mixed.signed).toBe(false);
      const one = nodeSignoff(v.profile, { ...base, [n.sign]: [stale, buildSignoffEntry(v.profile, base, ALICE, '2026-01-31')] })!;
      expect(one.signed).toBe(true);
      expect(one.entries.map((x) => x.state)).toEqual(['outdated', 'current']);
      expect(Object.keys(v.profile.signoff!).sort()).not.toContain('policy');
    }
  });
});

describe('the profile key signoff', () => {
  it('accepts a full key and gives no problem for a profile with no key', () => {
    for (const v of signoffVariants()) {
      expect(profileSignoffProblems(normalise(v.input as any))).toEqual([]);
      const { signoff: _gone, ...without } = v.input;
      expect(profileSignoffProblems(normalise(without as any))).toEqual([]);
    }
  });

  it('names an unknown kind, a check kind and a field that another part of the profile uses', () => {
    const [v] = signoffVariants();
    const problems = (signoff: Record<string, unknown>) => profileSignoffProblems(normalise({ ...v.input, signoff } as any));
    expect(problems({ kinds: ['wizard'], field: 'signoffs' })).toEqual(['profile signoff kinds names the unknown kind "wizard"']);
    expect(problems({ kinds: ['test'], field: 'signoffs' })[0]).toMatch(/kind "test", which has the role "check"/);
    expect(problems({ kinds: ['requirement'], field: 'acceptance' })[0]).toMatch(/field "acceptance" is also a part field/);
    expect(problems({ kinds: ['requirement'], field: 'state' })[0]).toMatch(/is also the lifecycle field/);
    expect(problems({ kinds: ['requirement'], field: 'statement' })[0]).toMatch(/is also a statement field/);
    expect(problems({ kinds: ['requirement'], field: 'tests' })[0]).toMatch(/is also the check field/);
    expect(problems({ kinds: ['requirement'], field: 'id' })[0]).toMatch(/is also the id key/);
    const [, b] = signoffVariants();
    expect(profileSignoffProblems(normalise({ ...b.input, signoff: { kinds: ['story'], field: 'scenarios' } } as any))[0]).toMatch(/is also a part field/);
    expect(profileSignoffProblems(normalise({ ...b.input, signoff: { kinds: ['story'], field: 'phase' } } as any))[0]).toMatch(/is also the lifecycle field/);
  });

  it('names an entry field that is used twice and a fingerprint field that is not a text or a list', () => {
    const [v] = signoffVariants();
    const problems = (signoff: Record<string, unknown>) => profileSignoffProblems(normalise({ ...v.input, signoff } as any));
    expect(problems({ kinds: ['requirement'], field: 'signoffs', entry: { email: 'name' } })[0]).toMatch(/uses the field "name" for "name" and for "email"/);
    expect(problems({ kinds: ['requirement'], field: 'signoffs', fingerprint: { fields: ['acceptance'] } })[0]).toMatch(/names "acceptance", which is a part field. A fingerprint field holds a text or a list of texts/);
    expect(problems({ kinds: ['requirement'], field: 'signoffs', fingerprint: { fields: ['tests'] } })[0]).toMatch(/which is the check field/);
    expect(problems({ kinds: ['requirement'], field: 'signoffs', fingerprint: { fields: ['signoffs'] } })[0]).toMatch(/which is the sign-off field/);
    expect(problems({ kinds: ['requirement'], field: 'signoffs', fingerprint: { fields: ['statement', 'statement'] } })[0]).toMatch(/names "statement" twice/);
    expect(problems({ kinds: ['requirement'], field: 'signoffs', fingerprint: { testFiles: true } })).toEqual([]);
    const noFile = normalise({ ...v.input, checks: { ...v.input.checks, detail: undefined }, signoff: { kinds: ['requirement'], field: 'signoffs', fingerprint: { testFiles: true } } } as any);
    expect(profileSignoffProblems(noFile)[0]).toMatch(/testFiles needs evidence with a file key rule/);
  });

  it('reports a value that is not a text or a list, and an entry with no email, in the graph', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const ok = validateGraph(graphOf(v, [base]), normalise(v.input as any));
      expect(ok.errors).toEqual([]);
      const bad = validateGraph(graphOf(v, [{ ...base, [n.statement]: { a: 1 }, [n.sign]: [{ [n.name]: 'A', [n.date]: '2026-01-01', [n.print]: 'x' }, 'text'] }]), normalise(v.input as any));
      expect(bad.errors.some((m) => m.includes(`has the fingerprint field "${n.statement}" with a value that is not a text or a list of texts`))).toBe(true);
      expect(bad.errors.some((m) => m.includes(`has the sign-off 1 in "${n.sign}" with no text in "${n.email}"`))).toBe(true);
      expect(bad.errors.some((m) => m.includes(`has the sign-off 2 in "${n.sign}", which is not an object`))).toBe(true);
      expect(validateGraph(graphOf(v, [{ ...base, [n.sign]: 'yes' }]), normalise(v.input as any)).errors.some((m) => m.includes(`has the sign-off field "${n.sign}", which is not a list`))).toBe(true);
    }
  });
});

describe('the gates of the sign-off', () => {
  const findings = (v: SignoffVariant, nodes: Record<string, unknown>[], fail: string[]) => {
    const profile = { ...v.input, gates: { fail } } as any;
    const model = buildModel(graphOf(v, nodes), profile);
    return gateFindings(indexGraphs([{ id: 'g', label: 'g', model }]));
  };

  it('outdated: a sign-off whose fingerprint differs from the node is a finding of the gate kind outdated-signoff with the person and the date', () => {
    expect(GATE_KINDS).toContain('outdated-signoff');
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const entry = buildSignoffEntry(v.profile, base, ALICE, '2026-01-31');
      expect(findings(v, [{ ...base, [n.sign]: [entry] }], ['outdated-signoff', 'no-signoff'])).toEqual([]);
      const found = findings(v, [{ ...base, [n.statement]: 'Changed.', [n.sign]: [entry, { ...buildSignoffEntry(v.profile, base, BOB, '2026-02-01') }] }], ['outdated-signoff']);
      expect(found.map((f) => `${f.gate}:${f.node}`)).toEqual(['outdated-signoff:node-1', 'outdated-signoff:node-1']);
      expect(found[0].message).toContain('Alice Example <alice@example.org> on 2026-01-31');
      expect(found[1].message).toContain('Bob Example <bob@example.org> on 2026-02-01');
      // The gate is off when the profile does not list it.
      expect(findings(v, [{ ...base, [n.statement]: 'Changed.', [n.sign]: [entry] }], ['no-signoff'])).toEqual([]);
    }
  });

  it('no-signoff: a node of a kind that takes a sign-off and has none is a finding of the gate kind no-signoff', () => {
    expect(GATE_KINDS).toContain('no-signoff');
    for (const v of signoffVariants()) {
      const n = v.names;
      const base = ownerNode(v);
      const other = { [n.id]: 'plain', [n.kind]: v.profile.kinds.find((k) => k.role === 'linked' || k.id === 'epic')!.id };
      const found = findings(v, [base, other], ['no-signoff']);
      expect(found.map((f) => `${f.gate}:${f.node}`)).toEqual(['no-signoff:node-1']);
      expect(found[0].message).toContain(`The ${n.owner} `);
      // A node with an outdated entry has a sign-off, so it is no finding of this kind.
      const stale = { ...buildSignoffEntry(v.profile, base, ALICE, '2026-01-31'), [n.print]: 'old' };
      expect(findings(v, [{ ...base, [n.sign]: [stale] }], ['no-signoff'])).toEqual([]);
    }
  });

  it('gives no finding for a profile with no key signoff, even when all gate kinds are listed', () => {
    for (const v of signoffVariants()) {
      const { signoff: _gone, ...without } = v.input;
      const model = buildModel(graphOf(v, [ownerNode(v)]), { ...without, gates: { fail: [...GATE_KINDS] } } as any);
      expect(model.nodes.every((x) => x.signoff === undefined)).toBe(true);
      expect(gateFindings(indexGraphs([{ id: 'g', label: 'g', model }])).filter((f) => f.gate.endsWith('signoff'))).toEqual([]);
    }
  });
});

describe('the sign-offs on the read side and in the export', () => {
  const signedGraph = (v: SignoffVariant, over: Record<string, unknown> = {}) => {
    const base = ownerNode(v);
    return [{ ...base, [v.names.sign]: [buildSignoffEntry(v.profile, base, ALICE, '2026-01-31T09:30:00Z'), buildSignoffEntry(v.profile, base, BOB, '2026-02-01')], ...over }];
  };

  it('shows the sign-offs with their state in get and in the slice, and not as a plain field', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const model = modelOf(v, signedGraph(v, { [n.statement]: 'Changed after the sign-off.' }));
      const graphs = indexGraphs([{ id: 'g', label: 'g', model }]);
      const detail = nodeDetail(graphs, 'g', 'node-1') as any;
      expect(detail.signoff.signed).toBe(false);
      expect(detail.signoff.entries.map((e: any) => `${e.email}|${e.state}`)).toEqual(['alice@example.org|outdated', 'bob@example.org|outdated']);
      expect(Object.keys(detail.fields)).not.toContain(n.sign);
      const s = slice(graphs, { graph: 'g', id: 'node-1' });
      expect(s.signoff!.entries).toHaveLength(2);
      expect(Object.keys(s.fields)).not.toContain(n.sign);
      const text = sliceMarkdown(s);
      expect(text).toContain('## Sign-offs');
      expect(text).toContain('Out of date: Alice Example <alice@example.org> on 2026-01-31T09:30:00Z');
      // A node of a profile with no key shows no sign-off.
      const { signoff: _gone, ...without } = v.input;
      const plain = indexGraphs([{ id: 'g', label: 'g', model: buildModel(graphOf(v, signedGraph(v)), without as any) }]);
      expect((nodeDetail(plain, 'g', 'node-1') as any).signoff).toBeUndefined();
      expect(sliceMarkdown(slice(plain, { graph: 'g', id: 'node-1' }))).not.toContain('Sign-offs');
      // A current sign-off reads as signed off.
      const current = indexGraphs([{ id: 'g', label: 'g', model: modelOf(v, signedGraph(v)) }]);
      expect(sliceMarkdown(slice(current, { graph: 'g', id: 'node-1' }))).toContain('Signed off.');
    }
  });

  it('export: writes each sign-off as a PROV attribution with the role signer and the time, in Turtle and in JSON-LD', () => {
    for (const v of signoffVariants()) {
      const n = v.names;
      const model = modelOf(v, signedGraph(v, { [n.statement]: 'Changed after the sign-off.' }));
      const ds = datasetOf([{ id: 'g', model }]);
      const turtle = toTurtle(ds);
      expect(turtle.match(/a prov:Attribution/g)).toHaveLength(2);
      expect(turtle).toContain('prov:qualifiedAttribution [');
      expect(turtle).toContain('prov:hadRole <urn:semspec:g:role/signer>');
      expect(turtle).toContain('"2026-01-31T09:30:00Z"^^xsd:dateTime');
      expect(turtle).toContain('"2026-02-01"^^xsd:date');
      expect(turtle).toContain('<urn:semspec:g:role/signer>\n    a prov:Role');
      expect(turtle).toContain('<urn:semspec:g:agent/alice%40example.org>\n    a prov:Agent');
      // The raw field is no data of the node. An out-of-date sign-off does not attribute the node as it is now.
      expect(turtle).not.toContain(`vocab/field/${n.sign}`);
      expect(turtle).not.toContain('prov:wasAttributedTo');
      const current = toTurtle(datasetOf([{ id: 'g', model: modelOf(v, signedGraph(v)) }]));
      expect(current.match(/prov:wasAttributedTo/g)).toHaveLength(1);
      const json = JSON.parse(toJsonLd(ds));
      const text = JSON.stringify(json);
      expect(text).toContain('qualifiedAttribution');
      expect(text).toContain('role/signer');
      expect(text).toContain('2026-01-31T09:30:00Z');
      expect(text).toContain('Attribution');
    }
  });
});
