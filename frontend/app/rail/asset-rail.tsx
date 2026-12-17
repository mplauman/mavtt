"use client";

import { cn } from "cn";
import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import type { SceneSummary } from "../room/room";
import { SCENE_DRAG_TYPE } from "./scenes";

type Props = {
  /** Every scene, in the order they were made. */
  scenes: SceneSummary[];
  /** The current scene's id, or `null` if there is none. */
  current: string | null;
};

const label = (scene: SceneSummary) => scene.name || "Untitled scene";

/**
 * The asset library along the right edge, over the map: for now, the room's
 * scenes, each shown by its map. Drag one onto the canvas to make it current
 * for everyone. Rests collapsed as a strip of thumbnails; expanding it shows
 * their names without moving them or the map. See
 * docs/decisions/2026-12-13-asset-library.md.
 */
export function AssetRail({ scenes, current }: Props) {
  const [expanded, setExpanded] = useState(false);
  return (
    <TooltipProvider>
      <aside
        aria-label="Asset Rail"
        className={cn(
          "pointer-events-auto absolute top-0 right-0 bottom-0 flex flex-col items-end gap-2 bg-background/80 p-2 shadow-md ring-1 ring-foreground/10 backdrop-blur-sm",
          expanded ? "w-64" : "w-16",
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label={expanded ? "Collapse Asset Rail" : "Expand Asset Rail"}
          aria-expanded={expanded}
          className="mr-2"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
        </Button>
        <ul aria-label="Scenes" className="flex min-h-0 w-full flex-col gap-2 overflow-y-auto">
          {scenes.map((scene) => (
            <Tooltip key={scene.id}>
              <TooltipTrigger asChild>
                <li
                  draggable
                  aria-label={label(scene)}
                  aria-current={scene.id === current ? "true" : undefined}
                  className="flex cursor-grab flex-row-reverse items-center gap-2 rounded-md p-1 hover:bg-muted active:cursor-grabbing"
                  onDragStart={(event) => {
                    event.dataTransfer.setData(SCENE_DRAG_TYPE, scene.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  // The drag was the interaction; collapse once it ends.
                  onDragEnd={() => setExpanded(false)}
                >
                  <Image
                    src={`/api/map/${scene.mapId}`}
                    alt=""
                    width={40}
                    height={40}
                    unoptimized
                    draggable={false}
                    className={cn(
                      "size-10 shrink-0 rounded object-cover ring-1 ring-foreground/10",
                      scene.id === current && "ring-2 ring-primary",
                    )}
                  />
                  {expanded && <span className="min-w-0 flex-1 truncate text-right text-sm">{label(scene)}</span>}
                </li>
              </TooltipTrigger>
              <TooltipContent side="left">{label(scene)}</TooltipContent>
            </Tooltip>
          ))}
        </ul>
      </aside>
    </TooltipProvider>
  );
}
