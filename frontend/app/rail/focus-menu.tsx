"use client";

import { cn } from "cn";
import { CheckIcon, ListFilterIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { type CollectionCount, type RailFocus, focusLabel } from "./focus";

function FocusOption({
  label,
  count,
  active,
  onSelect,
}: {
  label: string;
  count: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <Button
      variant={active ? "secondary" : "ghost"}
      size="sm"
      aria-pressed={active}
      className="w-full justify-between gap-2 px-2 font-normal"
      onClick={onSelect}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <CheckIcon className={cn("size-3.5 shrink-0", active ? "opacity-100" : "opacity-0")} />
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count}</span>
    </Button>
  );
}

export function FocusMenu({
  focus,
  open,
  popoverOpen,
  onPopoverOpenChange,
  query,
  onQueryChange,
  totalCount,
  inSceneCount,
  collections,
  onSelect,
}: {
  focus: RailFocus;
  open: boolean;
  popoverOpen: boolean;
  onPopoverOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  totalCount: number;
  inSceneCount: number;
  collections: CollectionCount[];
  onSelect: (focus: RailFocus) => void;
}) {
  const normalized = query.trim().toLowerCase();
  const matches = (label: string) => !normalized || label.toLowerCase().includes(normalized);
  const filteredCollections = collections.filter((c) => matches(c.name));
  const label = focusLabel(focus);
  const active = focus.kind !== "all";

  return (
    <Popover open={popoverOpen} onOpenChange={onPopoverOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant={active ? "secondary" : "ghost"}
          size={open ? "sm" : "icon-sm"}
          aria-label={`Focus tokens: ${label}`}
          className={cn("min-w-0", open && "max-w-40 justify-start")}
        >
          <ListFilterIcon />
          {open && <span className="truncate">{label}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="w-56 gap-2 p-2">
        <Input
          aria-label="Filter focus"
          placeholder="Filter…"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          className="h-7 text-xs"
        />
        <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
          {matches("All") && (
            <FocusOption
              label="All"
              count={totalCount}
              active={focus.kind === "all"}
              onSelect={() => onSelect({ kind: "all" })}
            />
          )}
          {matches("In Scene") && (
            <FocusOption
              label="In Scene"
              count={inSceneCount}
              active={focus.kind === "in-scene"}
              onSelect={() => onSelect({ kind: "in-scene" })}
            />
          )}
          {filteredCollections.map((collection) => (
            <FocusOption
              key={collection.name}
              label={collection.name}
              count={collection.count}
              active={focus.kind === "collection" && focus.name.toLowerCase() === collection.name.toLowerCase()}
              onSelect={() => onSelect({ kind: "collection", name: collection.name })}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
