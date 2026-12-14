// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// DOM tests of the loader: it shows after 150 ms, names the work and has the role status.
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Loader } from '@/components/loader';
import { wait } from './harness';

describe('req-large-graph, loader', () => {
  it('shows after 150 ms with the role status and the name of the work', async () => {
    render(<Loader text="Laying out 523 nodes" />);
    await wait(149);
    expect(screen.queryByRole('status')).toBeNull();
    await wait(1);
    const status = screen.getByRole('status', { name: 'Laying out 523 nodes' });
    expect(status.textContent).toBe('Laying out 523 nodes');
    // The spinner is decoration. The status is 1 element for a screen reader.
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('shows no loader when the work is done before the delay', async () => {
    const { unmount } = render(<Loader text="Laying out 12 nodes" />);
    await wait(100);
    unmount();
    await wait(200);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
