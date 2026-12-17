"use client";

import { HandIcon, Redo2Icon, RulerIcon, Undo2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { type Tool } from "./tools";

const TOOLS: { tool: Tool; name: string; hotkey: string; Icon: typeof HandIcon }[] = [
  { tool: "move", name: "Move", hotkey: "Esc", Icon: HandIcon },
  { tool: "ruler", name: "Ruler", hotkey: "Hold R", Icon: RulerIcon },
];

/** How the undo shortcut is written here: `⌘Z` on Apple devices, else `Ctrl+Z`. */
const undoKeys = () =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? { undo: "⌘Z", redo: "⇧⌘Z" }
    : { undo: "Ctrl+Z", redo: "Shift+Ctrl+Z" };

type Props = {
  /** The tool in use, shown as active. */
  active: Tool;
  /** Called with the tool picked. */
  onChoose: (tool: Tool) => void;
  /** Whether there is a move to undo, and one to redo. */
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
};

/**
 * A vertical column of tools, one active at a time, each naming its hotkey
 * in a tooltip, and below them undo. Redo, needed less often, peeks out
 * beside undo while it is hovered. See docs/design-language.md.
 */
export function ToolDock({ active, onChoose, canUndo = false, canRedo = false, onUndo, onRedo }: Props) {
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
          // Clicking the active tool again keeps it, so one is always active.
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
        <div role="separator" className="mx-1 h-px bg-foreground/10" />
        {/* Undo is dimmed rather than disabled when there's nothing to undo, so it still opens redo on hover. */}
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
      </div>
    </TooltipProvider>
  );
}
