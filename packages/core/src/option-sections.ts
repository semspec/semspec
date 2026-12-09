// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// An option section shows a list field of a node as cards. A card shows 1 object of the list.
// The pure part of the section lives here. The details panel draws the result.

import { getPath } from './profile.js';
import type { DetailsSpec } from './types.js';
import type { TaggedNode } from './tagged.js';

export type OptionSectionSpec = NonNullable<DetailsSpec['optionSections']>[number];

// 1 row of a card. `value` is the text of the row value. `node` is the node that has the row value as its id.
// When `node` is set, the line shows the title of the node and links to it.
export interface OptionLine {
  label: string;
  value: string;
  node?: TaggedNode;
}

export interface OptionCard {
  heading: string;
  // The text below the heading. It is missing when the object has no secondary value.
  text?: string;
  lines: OptionLine[];
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

const compact = (v: unknown): string => {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};

// The text of a value. A text or a number shows as it is. A boolean shows Yes or No.
// A list of texts shows its items, separated by ", ". Any other value shows as compact JSON.
// An empty value (nothing, null, an empty text, an empty list) gives an empty text.
export function optionValue(v: unknown): string {
  if (isEmpty(v)) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.join(', ');
  return compact(v);
}

// The card of 1 object. A row with no value gives no line.
// A row value that is a text or a number gives a node link when `resolve` finds a node with that id.
export function optionCard(object: unknown, spec: OptionSectionSpec, resolve?: (id: string) => TaggedNode | undefined): OptionCard {
  const key = (k: string) => (object && typeof object === 'object' ? (object as Record<string, unknown>)[k] : undefined);
  const secondary = optionValue(key(spec.secondary));
  const lines: OptionLine[] = [];
  for (const row of spec.rows ?? []) {
    const raw = getPath(object, row.path);
    const value = optionValue(raw);
    if (value === '') continue;
    const node = typeof raw === 'string' || typeof raw === 'number' ? resolve?.(String(raw)) : undefined;
    lines.push(node ? { label: row.label, value: node.title, node } : { label: row.label, value });
  }
  const card: OptionCard = { heading: optionValue(key(spec.primary)), lines };
  if (secondary !== '') card.text = `${spec.secondaryPrefix ?? ''}${secondary}`;
  return card;
}

// The list of a node at a literal key. The key can hold a dot.
const list = (data: unknown, field: string): unknown => (data && typeof data === 'object' ? (data as Record<string, unknown>)[field] : undefined);

// The option sections that show for a node: its kind is in `kinds` (or the section has no `kinds`), and its list field has an item.
export function optionSectionsFor(sections: OptionSectionSpec[] | undefined, kind: string, data: unknown): OptionSectionSpec[] {
  return (sections ?? []).filter((s) => (!s.kinds || s.kinds.includes(kind)) && Array.isArray(list(data, s.field)) && (list(data, s.field) as unknown[]).length > 0);
}
