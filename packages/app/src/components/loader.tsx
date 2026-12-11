// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// A loader for a view that takes time. It shows after a delay, so a fast change shows no flash.
import { useEffect, useState } from 'react';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

// The time that a view takes before the loader shows, in ms.
export const LOADER_DELAY = 150;

// A status with a spinner and a text that names the work, for example "Laying out 523 nodes".
// It renders nothing in the first `delay` ms of its life.
export function Loader({ text, delay = LOADER_DELAY, className }: { text: string; delay?: number; className?: string }) {
  const [late, setLate] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) {
      setLate(true);
      return;
    }
    const t = setTimeout(() => setLate(true), delay);
    return () => clearTimeout(t);
  }, [delay]);
  if (!late) return null;
  return (
    <div role="status" aria-label={text} className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}>
      <Spinner role="presentation" aria-label={undefined} aria-hidden />
      <span>{text}</span>
    </div>
  );
}
