"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { MAX_FOG_RADIUS, MIN_FOG_RADIUS } from "../map/fog";

type FogPopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fogRadius: number;
  onFogRadiusChange?: (radius: number) => void;
  onFogCoverAll?: () => void;
  onFogRevealAll?: () => void;
  children: ReactNode;
};

export function FogPopover({
  open,
  onOpenChange,
  fogRadius,
  onFogRadiusChange,
  onFogCoverAll,
  onFogRevealAll,
  children,
}: FogPopoverProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>{children}</PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">Fog · Hold F / ⇧F</TooltipContent>
      </Tooltip>
      <PopoverContent side="right" align="start" className="w-60 p-3">
        <div className="grid gap-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                onFogCoverAll?.();
              }}
            >
              Cover all
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                onFogRevealAll?.();
              }}
            >
              Reveal all
            </Button>
          </div>
          <label className="grid gap-1 text-xs text-muted-foreground">
            <span className="flex items-center justify-between">
              <span>Brush size</span>
              <span className="tabular-nums text-foreground">{fogRadius} px</span>
            </span>
            <input
              type="range"
              aria-label="Fog brush size"
              min={MIN_FOG_RADIUS}
              max={MAX_FOG_RADIUS}
              value={fogRadius}
              onChange={(event) => onFogRadiusChange?.(Number(event.target.value))}
              className="accent-primary"
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Hold F to reveal · ⇧F to cover · Q/A size
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
