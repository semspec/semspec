// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// A test of the theme listeners. This file has 1 test only: the theme store installs its listeners once for each file,
// so a test that runs after another test of a theme switch could not fail.
import { describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import { THEME_KEY } from '@/lib/theme';
import { renderApp, settle } from './harness';

describe('the theme in the compact layouts', () => {
  it('follows a theme change of another tab while the start page shows and the menu stays closed', async () => {
    renderApp('product', { layout: 'medium' });
    await settle();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: 'dark' }));
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
