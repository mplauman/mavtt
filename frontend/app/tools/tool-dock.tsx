"use client";

import { HandIcon, RulerIcon } from "lucide-react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { type Tool } from "./tools";

const TOOLS: { tool: Tool; name: string; hotkey: string; Icon: typeof HandIcon }[] = [
  { tool: "move", name: "Move", hotkey: "Esc", Icon: HandIcon },
  { tool: "ruler", name: "Ruler", hotkey: "Hold R", Icon: RulerIcon },
];

type Props = {
  /** The tool in use, shown as active. */
  active: Tool;
  /** Called with the tool picked. */
  onChoose: (tool: Tool) => void;
};

/**
 * A vertical column of tools, one active at a time, each naming its hotkey
 * in a tooltip. See docs/design-language.md.
 */
export function ToolDock({ active, onChoose }: Props) {
  return (
    <TooltipProvider>
      <ToggleGroup
        type="single"
        orientation="vertical"
        spacing={1}
        aria-label="Tools"
        value={active}
        // Clicking the active tool again keeps it, so one is always active.
        onValueChange={(value) => value && onChoose(value as Tool)}
        className="rounded-xl bg-secondary p-1 shadow-md ring-1 ring-foreground/10"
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
    </TooltipProvider>
  );
}
