// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// A small strict XML reader for test reports. Plugins import it as `@semspec/plugin-api/xml`. It reads elements and attributes and calls a visitor.
// DTDs and custom entities are forbidden. The tags must balance. The document has 1 root.
// A default `xmlns` attribute is a normal attribute. The reader does no namespace work.

export interface XmlVisitor {
  // `parents` holds the names of the open elements above this element.
  open(name: string, attrs: Record<string, string>, parents: string[]): void;
  // A self-closing element calls open and then close. `parents` holds the open elements above it.
  close(name: string, parents: string[]): void;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const UNKNOWN_ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i;
const TOKENS = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?[A-Za-z_][\w:.-]*(?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>|[^<]+/g;

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
    if (entity in NAMED) return NAMED[entity];
    const code = entity.startsWith('#x') ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (code < 1 || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) throw new Error('Invalid XML character.');
    return String.fromCodePoint(code);
  });
}

// `label` names the report format in the error messages. `roots` lists the names that the root element can have.
export function scanXml(xml: string, label: string, roots: string[], visitor: XmlVisitor): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error(`${label} entity declarations are forbidden.`);
  const stack: string[] = [];
  let rootCount = 0;
  let end = 0;
  for (const match of xml.matchAll(TOKENS)) {
    if (match.index !== end) throw new Error(`Malformed ${label} XML.`);
    end = match.index + match[0].length;
    const token = match[0];
    if (token.startsWith('<!--') || token.startsWith('<?')) continue;
    if (!token.startsWith('<') || token.startsWith('<![CDATA[')) {
      if (!stack.length && token.trim()) throw new Error('Text outside the XML root.');
      if (!token.startsWith('<![CDATA[') && UNKNOWN_ENTITY.test(token)) throw new Error('Unknown XML entity.');
      continue;
    }
    const name = /^<\/?([\w:.-]+)/.exec(token)![1];
    if (token.startsWith('</')) {
      if (!/^<\/[\w:.-]+\s*>$/.test(token) || stack.pop() !== name) throw new Error(`Unbalanced ${label} XML.`);
      visitor.close(name, [...stack]);
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of token.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/g)) {
      if (a[1] in attrs) throw new Error('Duplicate XML attribute.');
      const raw = a[2] ?? a[3];
      if (UNKNOWN_ENTITY.test(raw)) throw new Error('Unknown XML entity.');
      attrs[a[1]] = decode(raw);
    }
    if (!stack.length) {
      rootCount++;
      if (rootCount !== 1 || !roots.includes(name)) throw new Error(`Invalid ${label} root.`);
    }
    visitor.open(name, attrs, [...stack]);
    if (token.endsWith('/>')) visitor.close(name, [...stack]);
    else stack.push(name);
  }
  if (end !== xml.length || stack.length || rootCount !== 1) throw new Error(`Incomplete ${label} XML.`);
}
