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

  it('gives a media query that ends at 767 px', () => {
    expect(PHONE_QUERY).toBe('(max-width: 767px)');
  });

  it('picks the phone, the medium and the wide layout by the width', () => {
    expect(WIDE_BREAKPOINT).toBe(1280);
    expect([375, 767, 768, 1024, 1279, 1280, 1440].map(layoutFor)).toEqual(['phone', 'phone', 'medium', 'medium', 'medium', 'wide', 'wide']);
  });

  it('gives a media query that ends at 1279 px for the medium layout', () => {
    expect(MEDIUM_QUERY).toBe('(max-width: 1279px)');
  });

  it('gives the tree panel a size in px in the medium layout', () => {
    expect(TREE_PANEL.medium).toMatchObject({ defaultSize: '280px', minSize: '220px' });
    expect(TREE_PANEL.wide).toMatchObject({ defaultSize: '21%', minSize: '14%', maxSize: '40%' });
  });
});
