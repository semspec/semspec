// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// Hooks that follow the layout of the viewport.
import { useEffect, useState } from 'react';
import { MEDIUM_QUERY, PHONE_QUERY, type Layout } from '@/lib/breakpoint';

function current(): Layout {
  if (typeof window === 'undefined') return 'wide';
  if (window.matchMedia(PHONE_QUERY).matches) return 'phone';
  if (window.matchMedia(MEDIUM_QUERY).matches) return 'medium';
  return 'wide';
}

// The layout of the viewport. It changes when the viewport crosses a breakpoint.
export function useLayout(): Layout {
  const [layout, setLayout] = useState<Layout>(current);
  useEffect(() => {
    const queries = [window.matchMedia(PHONE_QUERY), window.matchMedia(MEDIUM_QUERY)];
    const on = () => setLayout(current());
    on();
    queries.forEach((mq) => mq.addEventListener('change', on));
    return () => queries.forEach((mq) => mq.removeEventListener('change', on));
  }, []);
  return layout;
}

// True while the viewport uses the phone layout.
export function usePhone(): boolean {
  return useLayout() === 'phone';
}
