"use client";

import { HandIcon, LocateFixedIcon, RadioIcon, Redo2Icon, RulerIcon, SearchIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { AssetSearch } from "../rail/asset-search";
import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";
import { type Tool } from "./tools";

const TOOLS: { tool: Tool; name: string; hotkey: string; Icon: typeof HandIcon }[] = [
  { tool: "move", name: "Move", hotkey: "Esc", Icon: HandIcon },
  { tool: "ruler", name: "Ruler", hotkey: "Hold R", Icon: RulerIcon },
  { tool: "ping", name: "Ping", hotkey: "P", Icon: RadioIcon },
];

const undoKeys = () =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? { undo: "⌘Z", redo: "⇧⌘Z" }
    : { undo: "Ctrl+Z", redo: "Shift+Ctrl+Z" };

type Props = {
  active: Tool;
  onChoose: (tool: Tool) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  scenes?: readonly SceneSummary[];
  maps?: readonly MapSummary[];
  tokens?: readonly TokenSummary[];
  currentSceneId?: string | null;
  searchOpen?: boolean;
  onSearchOpenChange?: (open: boolean) => void;
  pullHere?: boolean;
  onPullHere?: () => void;
};

export function ToolDock({
  active,
  onChoose,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  scenes = [],
  maps = [],
  tokens = [],
  currentSceneId = null,
  searchOpen,
  onSearchOpenChange,
  pullHere = false,
  onPullHere,
}: Props) {
  const [localSearchOpen, setLocalSearchOpen] = useState(false);
  const isSearchOpen = searchOpen ?? localSearchOpen;
  const setSearchOpen = onSearchOpenChange ?? setLocalSearchOpen;
  const [pingOpen, setPingOpen] = useState(false);
  const [prevActive, setPrevActive] = useState(active);
  if (prevActive !== active) {
    setPrevActive(active);
    setPingOpen(active === "ping");
  }
  const keys = undoKeys();
  return (
    <TooltipProvider>
      <div className="flex flex-col gap-1 rounded-xl bg-secondary p-1 shadow-md ring-1 ring-foreground/10">
        <ToggleGroup
          type="single"
          orientation="vertical"
          spacing={1}
          aria-label="Tools"
          value={active}
          onValueChange={(value) => value && onChoose(value as Tool)}
        >
          {TOOLS.map(({ tool, name, hotkey, Icon }) => {
            const trigger = (
              <TooltipTrigger asChild>
                <ToggleGroupItem
                  value={tool}
                  aria-label={name}
                  onClick={() => {
                    if (tool === "ping" && active === "ping") setPingOpen((open) => !open);
                  }}
                >
                  <Icon />
                </ToggleGroupItem>
              </TooltipTrigger>
            );
            if (tool !== "ping") {
              return (
                <Tooltip key={tool}>
                  {trigger}
                  <TooltipContent side="right">
                    {name} · {hotkey}
                  </TooltipContent>
                </Tooltip>
              );
            }
            return (
              <Popover key={tool} open={pingOpen} onOpenChange={setPingOpen}>
                <Tooltip>
                  <PopoverAnchor asChild>{trigger}</PopoverAnchor>
                  <TooltipContent side="right">
                    {name} · {hotkey}
                  </TooltipContent>
                </Tooltip>
                <PopoverContent side="right" align="start" className="w-56 p-3">
                  <div className="grid gap-2">
                    <p className="text-xs text-muted-foreground">
                      Click to ping, or double-click anytime.
                    </p>
                    <Button
                      variant={pullHere ? "default" : "secondary"}
                      size="sm"
                      className="justify-start"
                      onClick={() => {
                        setPingOpen(false);
                        onPullHere?.();
                      }}
                    >
                      <LocateFixedIcon />
                      Pull here
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            );
          })}
        </ToggleGroup>
        <div role="separator" className="mx-1 h-px bg-foreground/10" />
        <HoverCard openDelay={150} closeDelay={200}>
          <HoverCardTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Undo"
              aria-disabled={!canUndo}
              className="aria-disabled:opacity-50"
              onClick={() => canUndo && onUndo?.()}
            >
              <Undo2Icon />
            </Button>
          </HoverCardTrigger>
          <HoverCardContent side="right" align="start" className="flex w-auto flex-col gap-1 p-1">
            <p className="px-2 pt-1 text-xs text-muted-foreground">Undo · {keys.undo}</p>
            <Button variant="ghost" size="sm" className="justify-start" disabled={!canRedo} onClick={onRedo}>
              <Redo2Icon />
              Redo
              <kbd className="ml-auto pl-3 text-xs text-muted-foreground">{keys.redo}</kbd>
            </Button>
          </HoverCardContent>
        </HoverCard>
        <div role="separator" className="mx-1 h-px bg-foreground/10" />
        <AssetSearch
          open={isSearchOpen}
          onOpenChange={setSearchOpen}
          scenes={scenes}
          maps={maps}
          tokens={tokens}
          currentSceneId={currentSceneId}
          tooltip="Search · /"
        >
          <Button variant={isSearchOpen ? "default" : "ghost"} size="icon" aria-label="Search assets">
            <SearchIcon />
          </Button>
        </AssetSearch>
      </div>
    </TooltipProvider>
  );
}
