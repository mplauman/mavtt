"use client";

import { cn } from "cn";
import Image from "next/image";
import { type DragEvent, type ReactNode, useMemo, useState } from "react";

import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { mapThumbUrl, tokenThumbUrl } from "../api";
import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE } from "./assets";
import { type AssetKind, type SearchItem, assetTypeLabel, collectSearchItems, searchAssets } from "./search";

const DRAG_TYPE: Partial<Record<AssetKind, string>> = {
  token: TOKEN_DRAG_TYPE,
  scene: SCENE_DRAG_TYPE,
  map: MAP_DRAG_TYPE,
};

const DRAG_EFFECT: Partial<Record<AssetKind, DataTransfer["effectAllowed"]>> = {
  token: "copy",
  scene: "move",
  map: "copy",
};

function startAssetDrag(event: DragEvent<HTMLElement>, item: SearchItem) {
  const type = DRAG_TYPE[item.kind];
  const effect = DRAG_EFFECT[item.kind];
  if (!type || !effect) return;
  event.dataTransfer.setData(type, item.id);
  event.dataTransfer.effectAllowed = effect;
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scenes?: readonly SceneSummary[];
  maps?: readonly MapSummary[];
  tokens?: readonly TokenSummary[];
  currentSceneId?: string | null;
  tooltip?: ReactNode;
  children: ReactNode;
};

export function AssetSearch({
  open,
  onOpenChange,
  scenes = [],
  maps = [],
  tokens = [],
  currentSceneId = null,
  tooltip,
  children,
}: Props) {
  const [query, setQuery] = useState("");
  const items = useMemo(() => collectSearchItems({ tokens, scenes, maps }), [tokens, scenes, maps]);
  const results = useMemo(() => searchAssets(items, query), [items, query]);

  const handleOpenChange = (next: boolean) => {
    if (!next) setQuery("");
    onOpenChange(next);
  };

  const trigger = tooltip ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <PopoverTrigger asChild>{children}</PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="right">{tooltip}</TooltipContent>
    </Tooltip>
  ) : (
    <PopoverTrigger asChild>{children}</PopoverTrigger>
  );

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {trigger}
      <PopoverContent side="right" align="start" className="w-72 gap-2 p-2">
        <Input
          aria-label="Search assets"
          placeholder="Search tokens, scenes, maps…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-8 text-sm"
        />
        {items.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">No assets yet.</p>
        ) : results.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">No matching assets.</p>
        ) : (
          <ul aria-label="Search results" className="flex max-h-80 flex-col gap-1 overflow-y-auto">
            {results.map((item) => {
              const metadata =
                item.collections.length > 0
                  ? `${assetTypeLabel(item.kind)} · ${item.collections.join(", ")}`
                  : assetTypeLabel(item.kind);
              return (
                <li
                  key={`${item.kind}:${item.id}`}
                  draggable
                  aria-current={item.kind === "scene" && item.id === currentSceneId ? "true" : undefined}
                  onDragStart={(event) => startAssetDrag(event, item)}
                  className="flex cursor-grab items-center gap-2 rounded-md p-1.5 hover:bg-accent active:cursor-grabbing"
                >
                  <Image
                    src={item.kind === "token" ? tokenThumbUrl(item.thumbId) : mapThumbUrl(item.thumbId)}
                    alt=""
                    width={32}
                    height={32}
                    unoptimized
                    draggable={false}
                    className={cn(
                      "size-8 shrink-0 rounded ring-1 ring-foreground/10",
                      item.kind === "token" ? "object-contain" : "object-cover",
                      item.kind === "scene" && item.id === currentSceneId && "ring-2 ring-primary",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{metadata}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
