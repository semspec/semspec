// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The base of the Changes mode. A served page picks the base from the branches and the tags, or types a revision.
// A built page shows its base and has no choice.
import { useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';
import { baseProblem } from '@semspec/core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { fetchRefs, type Refs } from '@/lib/base-source';
import { chooseBase, useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';

export function BaseControl({ className }: { className?: string }) {
  const diff = useAppStore((s) => s.diff);
  const wanted = useAppStore((s) => s.base);
  const [open, setOpen] = useState(false);
  const [refs, setRefs] = useState<Refs | null>(null);
  const [refsError, setRefsError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);

  // The list of the refs is read when the choice opens.
  useEffect(() => {
    if (!open || !diff.choose) return;
    let alive = true;
    fetchRefs().then(
      (r) => alive && (setRefs(r), setRefsError(null)),
      (e: Error) => alive && setRefsError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [open, diff.choose]);

  useEffect(() => {
    if (closing !== null && !diff.busy && diff.base === closing) {
      setClosing(null);
      setOpen(false);
    } else if (closing !== null && !diff.busy && diff.error) setClosing(null);
  }, [closing, diff.busy, diff.base, diff.error]);

  if (!diff.choose) {
    return diff.base ? (
      <Badge variant="outline" className={cn('max-w-56 min-w-0', className)} data-testid="base-label" title={`The page compares with ${diff.base}`}>
        <GitBranch /> <span className="truncate" data-testid="base-name">Base {diff.base}</span>
      </Badge>
    ) : null;
  }

  // The choice stays open while the page reads the diff, so an error shows in it. It closes when the diff of the new base is there.
  const pick = (rev: string | null) => {
    const found = chooseBase(rev);
    setProblem(found);
    if (!found) {
      setText('');
      if (rev !== null && rev !== diff.base) setClosing(rev);
    }
  };
  const submit = () => {
    const found = baseProblem(text);
    if (found) setProblem(found);
    else pick(text.trim());
  };
  const known = [...(refs?.branches ?? []), ...(refs?.tags ?? [])];
  const shown = diff.error ?? problem ?? refsError;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" className={cn('max-w-56 min-w-0', className)} title={`The page compares with ${wanted ?? 'no base'}`} aria-label="Choose the base of the Changes mode" data-testid="base-trigger" />}>
        <GitBranch /> <span className="truncate" data-testid="base-name">Base: {wanted ?? 'none'}{diff.busy ? ' (reading)' : ''}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80" data-testid="base-popover">
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Base of the Changes mode</div>
          <Select value={wanted !== null && known.includes(wanted) ? wanted : null} onValueChange={(v) => v && pick(String(v))}>
            <SelectTrigger className="w-full" aria-label="Branch or tag" data-testid="base-select">
              <SelectValue placeholder={refs ? 'Pick a branch or a tag' : 'Reading the branches and tags'} />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {!!refs?.branches.length && (
                <SelectGroup>
                  <SelectLabel>Branches</SelectLabel>
                  {refs.branches.map((r) => (
                    <SelectItem key={`b:${r}`} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              {!!refs?.tags.length && (
                <SelectGroup>
                  <SelectLabel>Tags</SelectLabel>
                  {refs.tags.map((r) => (
                    <SelectItem key={`t:${r}`} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Input
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setProblem(null);
              }}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder="A revision, for example HEAD~3"
              aria-label="Revision"
              data-testid="base-input"
              className="h-8"
            />
            <Button size="sm" onClick={submit} disabled={!text.trim() || diff.busy}>
              Use
            </Button>
          </div>
          {shown && (
            <p className="text-xs text-destructive" role="alert" data-testid="base-error">
              {shown}
            </p>
          )}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{diff.busy ? 'Reading the change' : diff.base ? `Compared with ${diff.base}` : 'No base'}</span>
            {wanted !== null && (
              <Button variant="ghost" size="xs" onClick={() => pick(null)}>
                Clear the base
              </Button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
