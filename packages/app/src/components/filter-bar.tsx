// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The filter bar: search with a result count, multi-select filters with counts, the depth,
// and the active filters as removable chips with "Clear all". Only 1 popover is open at a time.
import { useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, ListFilter, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CHANGE_LABEL, CHANGE_VALUES, SIGNOFF_STATES, SIGNOFF_STATE_LABEL, type ChangeValue } from '@semspec/core';
import { ChangeDot, KindDot, StatusDot } from '@/components/kind';
import { Core, type Filters, type Kind, type StatusTone, type Vocabulary } from '@/lib/core';
import { EMPTY_FILTERS, type Viewer } from '@/lib/use-viewer';
import { useLayout } from '@/lib/use-phone';
import { cn } from '@/lib/utils';

// A built-in facet, or "field:" and the field of a field filter of the profile.
type FacetKey = 'kinds' | 'lifecycles' | 'deliveries' | 'modules' | 'statuses' | 'markers' | 'changes' | 'signoffs' | `field:${string}`;
interface Option {
  value: string;
  label: string;
  hint?: string;
  count: number;
  kind?: Kind;
  tone?: StatusTone | null;
  change?: ChangeValue;
  group?: string;
}

const fieldOf = (key: FacetKey) => (key.startsWith('field:') ? key.slice(6) : null);

// The selected values of a facet.
function selectedOf(filters: Filters, key: FacetKey): string[] {
  const field = fieldOf(key);
  return field ? filters.fields?.[field] ?? [] : filters[key as Exclude<FacetKey, `field:${string}`>] ?? [];
}

function withSelected(filters: Filters, key: FacetKey, list: string[]): Filters {
  const field = fieldOf(key);
  return field ? { ...filters, fields: { ...filters.fields, [field]: list } } : { ...filters, [key]: list };
}

// The options of a field with a vocabulary: the order and the labels of the vocabulary, and a group for each broader concept.
// `labels` and `groupOf` come from the field filter. They win over the vocabulary.
function codedList(scheme: Vocabulary, values: string[], counts: Map<string, number>, labels?: Record<string, string>, groupOf?: (val: string) => string | undefined): Option[] {
  return Core.codedOptions(scheme, values).map((o) => ({
    value: o.value,
    label: o.value === '' ? 'None' : labels?.[o.value] ?? o.label,
    hint: o.value !== '' && o.value !== o.label ? o.value : undefined,
    count: counts.get(o.value) ?? 0,
    group: groupOf ? groupOf(o.value) : o.group,
  }));
}

// Options in groups, in the order of their first option. An option with no group is in the group ''.
function grouped(list: Option[]): [string, Option[]][] {
  const out = new Map<string, Option[]>();
  list.forEach((o) => out.set(o.group ?? '', [...(out.get(o.group ?? '') ?? []), o]));
  return Array.from(out.entries());
}

const BASE_FACETS: { key: FacetKey; label: string }[] = [
  { key: 'kinds', label: 'Kind' },
  { key: 'lifecycles', label: 'Lifecycle' },
  { key: 'deliveries', label: 'Delivery' },
  { key: 'modules', label: 'Group' },
  { key: 'statuses', label: 'Status' },
  { key: 'markers', label: 'Provenance' },
  { key: 'changes', label: 'Change' },
  { key: 'signoffs', label: 'Sign-off' },
];

// The value list of 1 facet. The facet button and the Filters popover show this same content.
function FacetValues({ label, list, selected, onToggle }: { label: string; list: Option[]; selected: string[]; onToggle: (value: string) => void }) {
  return (
    <Command>
      {list.length > 8 && <CommandInput placeholder={`Find a ${label.toLowerCase()}`} />}
      <CommandList>
        <CommandEmpty>Nothing found.</CommandEmpty>
        {grouped(list).map(([g, opts]) => (
          <CommandGroup key={g} heading={g || undefined}>
            {opts.map((o) => (
              <CommandItem key={o.value} value={`${o.label} ${o.hint ?? ''} ${o.value}`} onSelect={() => onToggle(o.value)} className="gap-2 whitespace-nowrap data-[checked=true]:opacity-100">
                <Checkbox checked={selected.includes(o.value)} tabIndex={-1} aria-hidden className="pointer-events-none" />
                {o.kind && <KindDot kind={o.kind} />}
                {o.tone !== undefined && <StatusDot tone={o.tone} />}
                {o.change && <ChangeDot change={o.change} />}
                <span>{o.label}</span>
                {o.hint && <span className="font-mono text-[10px] text-muted-foreground">{o.hint}</span>}
                {/* The shortcut slot hides the check icon of CommandItem, so the count is the only right-aligned element. */}
                <CommandShortcut className="min-w-8 pl-3 text-right tracking-normal tabular-nums">{o.count}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

export function FilterBar({ v }: { v: Viewer }) {
  const { index, filters } = v;
  // The group facet is named by the profile. A profile with no group kind has no group facet.
  const group = v.model.profile.facets;
  // A built-in facet shows only when the profile defines its field: the lifecycle field for Lifecycle, `fields.delivery` for Delivery.
  // The status facet is named by the profile too.
  const status = v.model.profile.status;
  // The marker facet exists when the profile names a marker.
  const provenance = v.model.profile.provenance;
  // The profile can add a filter for any list field or text field.
  const fieldFilters = v.model.profile.fieldFilters ?? [];
  const FACETS: { key: FacetKey; label: string }[] = [
    ...BASE_FACETS.filter((f) => (f.key !== 'lifecycles' || v.model.profile.lifecycle?.field) && (f.key !== 'deliveries' || v.model.profile.fields.delivery) && (f.key !== 'modules' || group) && (f.key !== 'statuses' || status) && (f.key !== 'changes' || v.changes) && (f.key !== 'markers' || provenance?.marker) && (f.key !== 'signoffs' || v.model.profile.signoff)).map((f) =>
      f.key === 'modules' && group ? { ...f, label: group.groupLabel } : f.key === 'statuses' && status ? { ...f, label: status.label } : f.key === 'markers' ? { ...f, label: Core.provenanceLabel() } : f,
    ),
    ...fieldFilters.map((f) => ({ key: `field:${f.field}` as FacetKey, label: f.label })),
  ];
  const [openFacet, setOpenFacet] = useState<FacetKey | null>(null);
  // Below 1280 px 1 Filters button replaces the facet buttons. `pick` is the facet whose values the popover shows.
  const compact = useLayout() !== 'wide';
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pick, setPick] = useState<FacetKey | null>(null);
  const activeFacets = FACETS.filter(({ key }) => selectedOf(filters, key).length > 0).length;
  const picked = FACETS.find((f) => f.key === pick);
  const enabled = v.baseIds.length > 0;

  // The options of each facet. A closed menu has no counts, so a change of the search or of another filter counts nothing for it.
  // The selected values still have a label, for the chips and the badges. The menu that is open gets the count of each value.
  const groupKind = v.model.profile.facets?.groupKind;
  const titleCount = useMemo(() => {
    const count = new Map<string, number>();
    v.model.nodes.filter((n) => n.kind === groupKind).forEach((m) => count.set(m.title, (count.get(m.title) ?? 0) + 1));
    return count;
  }, [v.model, groupKind]);
  const optionsOf = (key: FacetKey, counts: Map<string, number>): Option[] => {
    const selected = selectedOf(filters, key);
    const values = new Set<string>([...counts.keys(), ...selected]);
    let list: Option[];
    if (key === 'kinds') {
      list = Core.ALL_KINDS.filter((k) => values.has(k)).map((k) => ({ value: k, label: Core.KIND_LABEL[k], count: counts.get(k) ?? 0, kind: k }));
    } else if (key === 'modules') {
      list = Array.from(values)
        .filter((id) => index.byId.has(id))
        .map((id) => {
          const m = index.byId.get(id)!;
          return { value: id, label: m.title, hint: (titleCount.get(m.title) ?? 0) > 1 ? id : undefined, count: counts.get(id) ?? 0 };
        })
        .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
    } else if (key === 'statuses') {
      // The values in the order of the profile, then the nodes with no status.
      list = [...status!.values.map((x) => ({ value: x.value, label: x.label, tone: x.tone })), { value: '', label: 'None', tone: null }]
        .filter((x) => values.has(x.value))
        .map((x) => ({ ...x, count: counts.get(x.value) ?? 0 }));
    } else if (key === 'changes') {
      // All 4 values show, in the order of the legend, so the counts line up from one scope to the next.
      list = CHANGE_VALUES.map((x) => ({ value: x, label: CHANGE_LABEL[x], change: x, count: counts.get(x) ?? 0 }));
    } else if (key === 'signoffs') {
      // All 3 states show, so the counts line up from one scope to the next.
      list = SIGNOFF_STATES.map((x) => ({ value: x, label: SIGNOFF_STATE_LABEL[x], count: counts.get(x) ?? 0 }));
    } else if (key === 'markers' && Core.markerScheme()) {
      list = codedList(Core.markerScheme()!, Array.from(values), counts);
    } else if (key === 'lifecycles' && Core.schemeOf(v.model.profile.lifecycle.field)) {
      list = codedList(Core.schemeOf(v.model.profile.lifecycle.field)!.scheme, Array.from(values), counts);
    } else if (fieldOf(key)) {
      // The values in alphabetical order, in groups when the profile names a separator. "None" comes last.
      // A field with a vocabulary has the order and the groups of the vocabulary.
      const spec = fieldFilters.find((f) => f.field === fieldOf(key))!;
      const coded = Core.schemeOf(spec.field);
      const label = (val: string) => (val ? spec.values?.[val] ?? val : 'None');
      const groupOf = (val: string) => (spec.groupBy && val ? val.split(spec.groupBy)[0] : undefined);
      if (coded) list = codedList(coded.scheme, Array.from(values), counts, spec.values, spec.groupBy ? groupOf : undefined);
      else list = Array.from(values)
        .sort((a, b) => (!a ? 1 : !b ? -1 : (groupOf(a) ?? '').localeCompare(groupOf(b) ?? '') || label(a).localeCompare(label(b))))
        .map((val) => ({ value: val, label: label(val), hint: spec.values?.[val] ? val : undefined, count: counts.get(val) ?? 0, group: groupOf(val) }));
    } else {
      list = Array.from(values)
        .sort()
        .map((val) => ({ value: val, label: val ? val.charAt(0).toUpperCase() + val.slice(1) : 'None', count: counts.get(val) ?? 0 }));
    }
    return list;
  };

  // The counts of the open menu, with every other filter applied. The views and the counts use the deferred search text.
  // Below 1280 px the open menu is the facet that the Filters popover shows.
  const counted = openFacet ?? pick;
  const openCounts = useMemo(
    () => (counted ? Core.facetCounts(index, v.baseIds, v.viewFilters, counted) : new Map<string, number>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [counted, index, v.baseIds, v.viewFilters],
  );
  const options = {} as Record<FacetKey, Option[]>;
  FACETS.forEach(({ key }) => {
    options[key] = optionsOf(key, key === counted ? openCounts : new Map());
  });

  const toggle = (key: FacetKey, value: string) => {
    const list = selectedOf(filters, key);
    v.setFilters(withSelected(filters, key, list.includes(value) ? list.filter((x) => x !== value) : [...list, value]));
  };

  const chips: { key: FacetKey | 'q'; value: string; label: string }[] = [];
  FACETS.forEach(({ key, label }) =>
    selectedOf(filters, key).forEach((val) => {
      const o = options[key].find((x) => x.value === val);
      chips.push({ key, value: val, label: `${label}: ${o?.label ?? val}` });
    }),
  );
  if (filters.q.trim()) chips.push({ key: 'q', value: filters.q, label: `Search: ${filters.q}` });
  const removeChip = (c: (typeof chips)[number]) =>
    c.key === 'q' ? v.setFilters({ ...filters, q: '' }) : v.setFilters(withSelected(filters, c.key, selectedOf(filters, c.key).filter((x) => x !== c.value)));

  const searching = filters.q.trim().length > 0;
  const rootScope = v.scope && v.scope.type === 'node' && Core.HIERARCHY_KINDS.includes(index.byId.get(v.scope.id)!.kind);

  // The depth control of a hierarchy node. A wide page shows it in the row of the facets. A compact page gives it its own row.
  const depthControl =
    rootScope && !v.walk ? (
      <div className={cn('flex shrink-0 items-center gap-2 text-xs text-muted-foreground', !compact && 'ml-1')} data-testid="depth-control">
        Depth
        <ToggleGroup
          value={[v.depth === null ? 'all' : String(v.depth)]}
          onValueChange={(val: string[]) => val[0] && v.setDepth(val[0] === 'all' ? null : Number(val[0]))}
          variant="outline"
          size="sm"
          spacing={0}
          aria-label="Depth below the scope node"
        >
          {['all', '1', '2', '3', '4'].map((d) => (
            <ToggleGroupItem key={d} value={d} className="h-7 min-w-7 px-2 text-xs pointer-coarse:h-10 pointer-coarse:min-w-10">
              {d === 'all' ? 'All' : d}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    ) : null;

  return (
    <div className="flex flex-col gap-2 border-b bg-card px-3 py-2" data-testid="filter-bar">
      {/* Below 1280 px the row holds the search and the Filters button. From 1280 px it holds the facet buttons. */}
      <div className="flex flex-wrap items-center gap-2" data-testid="filter-row">
        <InputGroup className="h-8 w-64 max-w-full pointer-coarse:h-10 max-md:min-w-0 max-md:flex-1 max-md:basis-0">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Search id, title, statement"
            aria-label="Search id, title and statement"
            disabled={!enabled}
            value={filters.q}
            onChange={(e) => v.setFilters({ ...filters, q: e.target.value })}
          />
          {searching && (
            <InputGroupAddon align="inline-end" className="text-xs tabular-nums">
              {v.filteredCount} of {v.baseIds.length}
            </InputGroupAddon>
          )}
        </InputGroup>
        {compact && (
          <Popover open={filtersOpen} onOpenChange={(o) => { setFiltersOpen(o); if (!o) setPick(null); }}>
            <PopoverTrigger render={<Button variant="outline" size="default" className="shrink-0 pointer-coarse:h-10" disabled={!enabled} aria-label="Open the filters" />}>
              <ListFilter />
              Filters
              {activeFacets > 0 && <Badge variant="secondary" className="h-4 px-1.5">{activeFacets}</Badge>}
            </PopoverTrigger>
            <PopoverContent align="start" className="max-h-(--available-height) w-auto max-w-[min(28rem,calc(100vw-1rem))] min-w-60 gap-0 overflow-y-auto p-0" data-testid="filters-popover">
              {picked ? (
                <>
                  <Button variant="ghost" size="sm" className="m-1 justify-start pointer-coarse:h-10" aria-label="Back to the facets" onClick={() => setPick(null)}>
                    <ArrowLeft /> {picked.label}
                  </Button>
                  <FacetValues label={picked.label} list={options[picked.key]} selected={selectedOf(filters, picked.key)} onToggle={(val) => toggle(picked.key, val)} />
                </>
              ) : (
                <div className="flex flex-col p-1">
                  {FACETS.map(({ key, label }) => {
                    const n = selectedOf(filters, key).length;
                    return (
                      <Button key={key} variant="ghost" className="justify-start pointer-coarse:h-10" disabled={!enabled} aria-label={`Show the values of ${label.toLowerCase()}`} onClick={() => setPick(key)}>
                        <span className="flex-1 text-left">{label}</span>
                        {n > 0 && <Badge variant="secondary" className="h-4 px-1.5">{n}</Badge>}
                        <ChevronRight className="opacity-60" />
                      </Button>
                    );
                  })}
                </div>
              )}
            </PopoverContent>
          </Popover>
        )}
        {!compact && FACETS.map(({ key, label }) => {
          const list = options[key];
          const selected = selectedOf(filters, key);
          const n = selected.length;
          return (
            <Popover key={key} open={openFacet === key} onOpenChange={(o) => setOpenFacet(o ? key : null)}>
              <PopoverTrigger render={<Button variant="outline" size="default" className="pointer-coarse:h-10" disabled={!enabled} aria-label={`Filter by ${label.toLowerCase()}`} />}>
                {label}
                {n > 0 && <Badge variant="secondary" className="h-4 px-1.5">{n}</Badge>}
                <ChevronDown className="opacity-60" />
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto max-w-[28rem] min-w-60 gap-0 p-0">
                <FacetValues label={label} list={list} selected={selected} onToggle={(val) => toggle(key, val)} />
              </PopoverContent>
            </Popover>
          );
        })}
        {!compact && depthControl}
      </div>
      {/* Below 1280 px the depth control has its own row, so it does not crowd the search and the Filters button. */}
      {compact && depthControl}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <span key={`${c.key}:${c.value}`} className="inline-flex h-6 items-center gap-1 rounded-md border bg-secondary pr-0.5 pl-2 text-xs pointer-coarse:h-9">
              {c.label}
              <Button variant="ghost" size="icon-xs" className="pointer-coarse:size-8" aria-label={`Remove the filter ${c.label}`} onClick={() => removeChip(c)}>
                <X />
              </Button>
            </span>
          ))}
          <Button variant="ghost" size="xs" className="pointer-coarse:h-9" onClick={() => v.setFilters(EMPTY_FILTERS as Filters)}>
            Clear all
          </Button>
        </div>
      )}
    </div>
  );
}
