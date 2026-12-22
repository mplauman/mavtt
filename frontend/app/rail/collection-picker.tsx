"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";

export const MAX_COLLECTION_LENGTH = 64;

type Props = {
  value: string[];
  suggestions: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  label?: string;
};

const hasTag = (tags: readonly string[], candidate: string) => {
  const lower = candidate.toLowerCase();
  return tags.some((tag) => tag.toLowerCase() === lower);
};

export function CollectionPicker({
  value,
  suggestions,
  onChange,
  placeholder = "Add collection…",
  label = "Collections",
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const trimmed = query.trim();
  const tooLong = trimmed.length > MAX_COLLECTION_LENGTH;
  const lower = trimmed.toLowerCase();

  const matchingSuggestions = suggestions.filter(
    (s) => !hasTag(value, s) && (!lower || s.toLowerCase().includes(lower)),
  );
  const exactSuggestion = suggestions.find((s) => s.toLowerCase() === lower);
  const canCreate = trimmed.length > 0 && !tooLong && !hasTag(value, trimmed) && !exactSuggestion;

  const addTag = (raw: string) => {
    const clean = raw.trim();
    if (!clean || clean.length > MAX_COLLECTION_LENGTH) return;
    const canonical = suggestions.find((s) => s.toLowerCase() === clean.toLowerCase()) ?? clean;
    if (hasTag(value, canonical)) return;
    onChange([...value, canonical]);
    setQuery("");
  };

  const removeTag = (target: string) => {
    const targetLower = target.toLowerCase();
    onChange(value.filter((tag) => tag.toLowerCase() !== targetLower));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (trimmed && !tooLong) {
        addTag(exactSuggestion ?? trimmed);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  const showPopover = open && (matchingSuggestions.length > 0 || canCreate || tooLong);

  return (
    <div className="flex flex-col gap-1.5">
      {value.length > 0 && (
        <ul aria-label={label} className="flex flex-wrap gap-1">
          {value.map((tag) => (
            <li
              key={tag}
              className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-xs text-secondary-foreground"
            >
              <span>{tag}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${tag}`}
                className="size-4 hover:bg-transparent"
                onClick={() => removeTag(tag)}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Popover open={showPopover} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <Input
            aria-label={label}
            placeholder={placeholder}
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
            className="h-7 text-xs"
          />
        </PopoverAnchor>
        <PopoverContent
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="w-56 gap-1 p-1.5"
        >
          {tooLong && (
            <p className="px-2 py-1 text-xs text-destructive">
              Collection names can be at most {MAX_COLLECTION_LENGTH} characters.
            </p>
          )}
          {matchingSuggestions.map((suggestion) => (
            <Button
              key={suggestion}
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start px-2 text-xs font-normal"
              onClick={() => addTag(suggestion)}
            >
              {suggestion}
            </Button>
          ))}
          {canCreate && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-1.5 px-2 text-xs font-normal"
              onClick={() => addTag(trimmed)}
            >
              <PlusIcon className="size-3.5" />
              <span>Create &ldquo;{trimmed}&rdquo;</span>
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
