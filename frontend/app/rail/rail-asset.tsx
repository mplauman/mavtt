"use client";

import { cn } from "cn";
import { ChevronDownIcon, ChevronLeftIcon, LayersIcon, PencilIcon, TagIcon, Trash2Icon } from "lucide-react";
import Image from "next/image";
import { type ComponentProps, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { tokenThumbUrl } from "../api";
import type { TokenSummary } from "../room/room";
import { CollectionPicker } from "./collection-picker";

export const TOKEN_ID_ATTRIBUTE = "data-token-id";

export function Variants({
  token,
  onRemove,
}: {
  token: TokenSummary;
  onRemove?: (variantId: string) => void;
}) {
  const name = token.name || "Untitled token";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          size="xs"
          aria-label={`Variants of ${name}`}
          className="absolute bottom-0 left-0 h-5 gap-0.5 px-1 text-[10px] tabular-nums"
        >
          <LayersIcon />
          {token.variants.length}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="w-auto">
        <ul aria-label={`Variants of ${name}`} className="grid grid-cols-3 gap-2">
          {token.variants.map((variant, i) => (
            <li key={variant.id} aria-label={`Variant ${i + 1}`} className="group relative">
              <Image
                src={tokenThumbUrl(variant.imageId)}
                alt=""
                width={56}
                height={56}
                unoptimized
                draggable={false}
                className="size-14 object-contain"
              />
              {onRemove && token.variants.length > 1 && (
                <Button
                  variant="destructive"
                  size="icon-xs"
                  aria-label={`Remove variant ${i + 1}`}
                  className="absolute top-0 right-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                  onClick={() => onRemove(variant.id)}
                >
                  <Trash2Icon />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function AssetCollections({
  name,
  collections,
  suggestions,
  onChange,
}: {
  name: string;
  collections: string[];
  suggestions: string[];
  onChange: (collections: string[]) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          size="icon-xs"
          aria-label={`Collections for ${name}`}
          className="absolute top-0 left-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
          onClick={(event) => event.stopPropagation()}
        >
          <TagIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="w-60 p-2">
        <CollectionPicker value={collections} suggestions={suggestions} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

export function RailSection({
  name,
  open,
  onToggle,
  children,
}: {
  name: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <Button
        variant="ghost"
        size="xs"
        aria-expanded={open}
        className="flex-row-reverse justify-between gap-1 self-stretch px-1 text-muted-foreground"
        onClick={onToggle}
      >
        {open ? <ChevronDownIcon /> : <ChevronLeftIcon />}
        <span>{name}</span>
      </Button>
      {open && children}
    </section>
  );
}

export function Asset({
  name,
  onEdit,
  onDelete,
  extra,
  children,
  className,
  ...item
}: {
  name: string;
  onEdit?: () => void;
  onDelete?: () => void;
  extra?: ReactNode;
  children: ReactNode;
} & ComponentProps<"li">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <li
          aria-label={name}
          className={cn("group relative w-fit rounded-md p-1 hover:bg-muted", className)}
          {...item}
        >
          {children}
          {extra}
          {onDelete && (
            <Button
              variant="destructive"
              size="icon-xs"
              aria-label={`Delete ${name}`}
              className="absolute top-0 right-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
              onClick={onDelete}
            >
              <Trash2Icon />
            </Button>
          )}
          {onEdit && (
            <Button
              variant="secondary"
              size="icon-xs"
              aria-label={`Edit ${name}`}
              className="absolute right-0 bottom-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
              onClick={onEdit}
            >
              <PencilIcon />
            </Button>
          )}
        </li>
      </TooltipTrigger>
      <TooltipContent side="left">{name}</TooltipContent>
    </Tooltip>
  );
}
