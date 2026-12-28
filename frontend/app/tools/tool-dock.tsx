"use client";

import {
  BugIcon,
  CircleHelpIcon,
  CloudFogIcon,
  HandIcon,
  Redo2Icon,
  RulerIcon,
  SearchIcon,
  Undo2Icon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { DEFAULT_FOG_RADIUS } from "../map/fog";
import { AssetSearch } from "../rail/asset-search";
import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";
import { ControlsDialog } from "./controls-dialog";
import { ReportIssueForm } from "./report-issue";
import { FogPopover } from "./tool-popovers";
import { type Tool } from "./tools";

const TOOLS: { tool: Tool; name: string; hotkey: string; Icon: typeof HandIcon }[] = [
  { tool: "move", name: "Move", hotkey: "Esc", Icon: HandIcon },
  { tool: "ruler", name: "Ruler", hotkey: "Hold R", Icon: RulerIcon },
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
  controlsOpen?: boolean;
  onControlsOpenChange?: (open: boolean) => void;
  fogEnabled?: boolean;
  fogRadius?: number;
  onFogRadiusChange?: (radius: number) => void;
  onFogCoverAll?: () => void;
  onFogRevealAll?: () => void;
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
  controlsOpen,
  onControlsOpenChange,
  fogEnabled = false,
  fogRadius = DEFAULT_FOG_RADIUS,
  onFogRadiusChange,
  onFogCoverAll,
  onFogRevealAll,
}: Props) {
  const [localSearchOpen, setLocalSearchOpen] = useState(false);
  const [localControlsOpen, setLocalControlsOpen] = useState(false);
  const [controlsMenuOpen, setControlsMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [fogOpen, setFogOpen] = useState(false);
  const isSearchOpen = searchOpen ?? localSearchOpen;
  const setSearchOpen = onSearchOpenChange ?? setLocalSearchOpen;
  const isControlsOpen = controlsOpen ?? localControlsOpen;
  const setControlsOpen = onControlsOpenChange ?? setLocalControlsOpen;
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
          {TOOLS.map(({ tool, name, hotkey, Icon }) => (
            <Tooltip key={tool}>
              <TooltipTrigger asChild>
                <ToggleGroupItem value={tool} aria-label={name}>
                  <Icon />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent side="right">
                {name} · {hotkey}
              </TooltipContent>
            </Tooltip>
          ))}
        </ToggleGroup>
        {fogEnabled && (
          <FogPopover
            open={fogOpen}
            onOpenChange={setFogOpen}
            fogRadius={fogRadius}
            onFogRadiusChange={onFogRadiusChange}
            onFogCoverAll={onFogCoverAll}
            onFogRevealAll={onFogRevealAll}
          >
            <Button
              variant={fogOpen || active === "fog" ? "default" : "ghost"}
              size="icon"
              aria-label="Fog"
            >
              <CloudFogIcon />
            </Button>
          </FogPopover>
        )}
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
        <Popover open={reportOpen} onOpenChange={setReportOpen}>
          <HoverCard
            openDelay={150}
            closeDelay={150}
            open={controlsMenuOpen && !reportOpen && !isControlsOpen}
            onOpenChange={setControlsMenuOpen}
          >
            <PopoverAnchor asChild>
              <HoverCardTrigger asChild>
                <Button
                  variant={isControlsOpen || reportOpen ? "default" : "ghost"}
                  size="icon"
                  aria-label="Controls"
                  onClick={() => {
                    setControlsMenuOpen(false);
                    setReportOpen(false);
                    setControlsOpen(!isControlsOpen);
                  }}
                >
                  <CircleHelpIcon />
                </Button>
              </HoverCardTrigger>
            </PopoverAnchor>
            <HoverCardContent side="right" align="start" className="flex w-auto flex-col gap-1 p-1">
              <p className="px-2 pt-1 text-xs text-muted-foreground">Controls · ?</p>
              <Button
                variant="ghost"
                size="sm"
                className="justify-start"
                onClick={() => {
                  setControlsMenuOpen(false);
                  setReportOpen(true);
                }}
              >
                <BugIcon />
                Report an issue
              </Button>
            </HoverCardContent>
          </HoverCard>
          <PopoverContent side="right" align="start" className="w-72 p-3">
            <ReportIssueForm autoFocus onCancel={() => setReportOpen(false)} />
          </PopoverContent>
        </Popover>
        <ControlsDialog open={isControlsOpen} onOpenChange={setControlsOpen} />
      </div>
    </TooltipProvider>
  );
}
