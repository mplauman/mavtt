"use client";

import { EyeIcon, EyeOffIcon, LocateFixedIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent } from "@/components/ui/tooltip";

import { MAX_FOG_RADIUS, MIN_FOG_RADIUS } from "../map/fog";

type ToolPopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  hotkey: string;
  trigger: ReactNode;
  contentClassName: string;
  children: ReactNode;
};

function ToolPopover({
  open,
  onOpenChange,
  name,
  hotkey,
  trigger,
  contentClassName,
  children,
}: ToolPopoverProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <PopoverAnchor asChild>{trigger}</PopoverAnchor>
        <TooltipContent side="right">
          {name} · {hotkey}
        </TooltipContent>
      </Tooltip>
      <PopoverContent side="right" align="start" className={contentClassName}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

type PingPopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  hotkey: string;
  trigger: ReactNode;
  pullHere: boolean;
  onPullHere?: () => void;
};

export function PingPopover({
  open,
  onOpenChange,
  name,
  hotkey,
  trigger,
  pullHere,
  onPullHere,
}: PingPopoverProps) {
  return (
    <ToolPopover
      open={open}
      onOpenChange={onOpenChange}
      name={name}
      hotkey={hotkey}
      trigger={trigger}
      contentClassName="w-56 p-3"
    >
      <div className="grid gap-2">
        <p className="text-xs text-muted-foreground">
          Click to ping, or double-click anytime.
        </p>
        <Button
          variant={pullHere ? "default" : "secondary"}
          size="sm"
          className="justify-start"
          onClick={() => {
            onOpenChange(false);
            onPullHere?.();
          }}
        >
          <LocateFixedIcon />
          Pull here
        </Button>
      </div>
    </ToolPopover>
  );
}

type FogPopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  hotkey: string;
  trigger: ReactNode;
  fogReveal: boolean;
  onFogRevealChange?: (reveal: boolean) => void;
  fogRadius: number;
  onFogRadiusChange?: (radius: number) => void;
  onFogCoverAll?: () => void;
  onFogRevealAll?: () => void;
};

export function FogPopover({
  open,
  onOpenChange,
  name,
  hotkey,
  trigger,
  fogReveal,
  onFogRevealChange,
  fogRadius,
  onFogRadiusChange,
  onFogCoverAll,
  onFogRevealAll,
}: FogPopoverProps) {
  return (
    <ToolPopover
      open={open}
      onOpenChange={onOpenChange}
      name={name}
      hotkey={hotkey}
      trigger={trigger}
      contentClassName="w-60 p-3"
    >
      <div className="grid gap-2.5">
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant={!fogReveal ? "default" : "secondary"}
            size="sm"
            onClick={() => onFogRevealChange?.(false)}
          >
            <EyeOffIcon />
            Cover
          </Button>
          <Button
            variant={fogReveal ? "default" : "secondary"}
            size="sm"
            onClick={() => onFogRevealChange?.(true)}
          >
            <EyeIcon />
            Reveal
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
        <p className="text-xs text-muted-foreground">
          Drag to paint · Shift+drag to invert · [ ] size
        </p>
      </div>
    </ToolPopover>
  );
}
