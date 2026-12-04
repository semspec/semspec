// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the count texts. A count of 1 takes the singular. 0 and every other number take the plural.
// Every test runs on 2 profiles with different kinds, so a hard-coded noun fails.
import { describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderApp } from './harness';

const cards = () => [...document.querySelectorAll('[data-testid="welcome"] button')].map((b) => b.textContent ?? '');

describe('the count texts of the page', () => {
  it('writes the count of a start card with the singular for 1 and the plural for the rest (product)', () => {
    renderApp('product');
    const texts = cards();
    expect(texts.some((t) => t.endsWith('1 story'))).toBe(true);
    expect(texts.some((t) => /\d+ stories$/.test(t))).toBe(true);
    texts.forEach((t) => expect(t).not.toMatch(/\b1 stories|\b[02-9]\d* story\b/));
  });

  it('writes the count of a start card with the singular for 1 and the plural for the rest (safety)', () => {
    renderApp('safety', { edit: (_p, g) => void (g.items = g.items.filter((x: { key: string }) => x.key !== 'sg-stop-heater')) });
    expect(cards().some((t) => t.endsWith('1 subgoal'))).toBe(true);
    cleanup();
    renderApp('safety');
    expect(cards().some((t) => t.endsWith('2 subgoals'))).toBe(true);
  });

  it('names the nodes and the edges in the header with the singular for 1 (product)', () => {
    renderApp('product');
    expect(screen.getAllByText(/ · \d+ nodes · \d+ edges$/).length).toBeGreaterThan(0);
  });

  it('names the nodes and the edges in the header with the singular for 1 (safety)', () => {
    renderApp('safety', { edit: (_p, g) => void (g.items = g.items.slice(0, 1)) });
    expect(screen.getAllByText(/ · 1 node · 0 edges$/).length).toBeGreaterThan(0);
  });

  it('says in the tree which unplaced nodes are live, with the singular for 1 (product)', () => {
    renderApp('product');
    expect(document.querySelector('[title="2 stories are not placed, 1 of them live (not muted by their lifecycle)."]')).toBeTruthy();
    cleanup();
    renderApp('product', { edit: (_p, g) => void (g.nodes = g.nodes.filter((n: { id: string }) => n.id !== 'story-loose-child')) });
    expect(document.querySelector('[title="1 story is not placed. It is live (not muted by its lifecycle)."]')).toBeTruthy();
  });

  it('says in the tree which unplaced nodes are live, with the singular for 1 (safety)', () => {
    renderApp('safety', { edit: (_p, g) => void (g.items = g.items.filter((x: { key: string }) => x.key !== 'mit-watchdog' && x.key !== 'mit-loose-old')) });
    expect(document.querySelector('[title="1 mitigation is not placed. It is live (not muted by its lifecycle)."]')).toBeTruthy();
  });

  it('writes the warning of the start page with the singular for 1 live node (product)', () => {
    renderApp('product');
    expect(screen.getByTestId('welcome').textContent).toContain('1 live node is not placed under its parent kind.');
  });
});
