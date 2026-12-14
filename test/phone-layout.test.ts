// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Tests of the phone breakpoint. The layout itself is checked in a browser.
import { describe, expect, it } from 'vitest';
import { MEDIUM_QUERY, PHONE_BREAKPOINT, PHONE_QUERY, TREE_PANEL, WIDE_BREAKPOINT, isPhoneWidth, layoutFor } from '../packages/app/src/lib/breakpoint';

describe('the phone breakpoint', () => {
  it('equals the Tailwind md breakpoint of 768 px', () => {
    expect(PHONE_BREAKPOINT).toBe(768);
  });

  it('uses the phone layout below 768 px only', () => {
    expect(isPhoneWidth(375)).toBe(true);
    expect(isPhoneWidth(390)).toBe(true);
    expect(isPhoneWidth(767)).toBe(true);
    expect(isPhoneWidth(768)).toBe(false);
    expect(isPhoneWidth(1280)).toBe(false);
  });

  it('gives a media query that ends below 768 px', () => {
    expect(PHONE_QUERY).toBe('(width < 768px)');
  });

  it('picks the phone, the medium and the wide layout by the width', () => {
    expect(WIDE_BREAKPOINT).toBe(1280);
    expect([375, 767, 768, 1024, 1279, 1280, 1440].map(layoutFor)).toEqual(['phone', 'phone', 'medium', 'medium', 'medium', 'wide', 'wide']);
  });

  it('gives a media query that ends below 1280 px for the medium layout', () => {
    expect(MEDIUM_QUERY).toBe('(width < 1280px)');
  });

  it('uses range queries with a strict bound, so a fractional width matches the CSS breakpoint', () => {
    // The Tailwind variants max-md and max-xl compile to `(width < 48rem)` and `(width < 80rem)`.
    // A query `(max-width: 1279px)` is false at 1279.5 px, while the CSS still applies. A strict range is true.
    expect(PHONE_QUERY).toBe(`(width < ${PHONE_BREAKPOINT}px)`);
    expect(MEDIUM_QUERY).toBe(`(width < ${WIDE_BREAKPOINT}px)`);
    expect(PHONE_QUERY).not.toMatch(/max-width/);
    expect(MEDIUM_QUERY).not.toMatch(/max-width/);
    expect(layoutFor(1279.5)).toBe('medium');
    expect(layoutFor(767.5)).toBe('phone');
  });

  it('gives the tree panel a size in px in the medium layout', () => {
    expect(TREE_PANEL.medium).toMatchObject({ defaultSize: '280px', minSize: '220px' });
    expect(TREE_PANEL.wide).toMatchObject({ defaultSize: '21%', minSize: '14%', maxSize: '40%' });
  });
});
