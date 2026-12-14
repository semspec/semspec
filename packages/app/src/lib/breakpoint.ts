// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The width below which the app uses the phone layout. It equals the Tailwind `md:` breakpoint.
export const PHONE_BREAKPOINT = 768;

// The width from which the app uses the wide layout. It equals the Tailwind `xl:` breakpoint.
export const WIDE_BREAKPOINT = 1280;

// The media query that matches the phone layout. The range syntax matches a fractional width the same way as the Tailwind `max-md:` variant.
export const PHONE_QUERY = `(width < ${PHONE_BREAKPOINT}px)`;

// The media query that matches a width below the wide layout. A phone matches it too.
export const MEDIUM_QUERY = `(width < ${WIDE_BREAKPOINT}px)`;

// The 3 layouts of the page.
// - phone: the tree and the details panel open in sheets.
// - medium: the tree is a side panel. The details panel opens in a sheet.
// - wide: the tree and the details panel are side panels.
export type Layout = 'phone' | 'medium' | 'wide';

// The layout for a viewport of this width in px.
export function layoutFor(width: number): Layout {
  if (width < PHONE_BREAKPOINT) return 'phone';
  if (width < WIDE_BREAKPOINT) return 'medium';
  return 'wide';
}

// True when a viewport of this width in px uses the phone layout.
export function isPhoneWidth(width: number): boolean {
  return layoutFor(width) === 'phone';
}

// The sizes of the tree panel for each layout that shows it as a side panel.
// In the medium layout the size is in px, so the labels of the tree fit at 768 px.
export const TREE_PANEL: Record<Exclude<Layout, 'phone'>, { defaultSize: string; minSize: string; maxSize: string }> = {
  medium: { defaultSize: '280px', minSize: '220px', maxSize: '50%' },
  wide: { defaultSize: '21%', minSize: '14%', maxSize: '40%' },
};
