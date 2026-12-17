"use client";

import { cn } from "cn";
import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import Image from "next/image";
import { type ComponentProps, type DragEvent, type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { useFileDrag } from "../drop/file-drag";
import { Notice } from "../map/notice";
import type { UploadError } from "../map/upload";
import type { NewToken, SceneSummary, TokenSummary } from "../room/room";
import { SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, assetName } from "./assets";
import { TokenDialog } from "./token-dialog";
import { type Sizing, sizeLabel } from "./token-size";
import { type FreshImage, uploadTokens } from "./tokens";

type Props = {
  /** Every scene, in the order they were made. */
  scenes: SceneSummary[];
  /** The current scene's id, or `null` if there is none. */
  current: string | null;
  /** Every token, in the order they were made. */
  tokens?: TokenSummary[];
  /** Makes a token for an image dropped on the rail, once uploaded and sized. */
  onCreateToken?: (token: NewToken) => void;
};

const uploadMessages: Record<UploadError, string> = {
  "too-large": "That image is larger than 10 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as tokens.",
  error: "Could not upload the token.",
};

const dragsFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/** One asset: its thumbnail, its name (and `detail`) once expanded, and on hover. */
function Asset({
  name,
  detail,
  expanded,
  children,
  className,
  ...item
}: {
  name: string;
  detail?: string;
  expanded: boolean;
  children: ReactNode;
} & ComponentProps<"li">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <li
          aria-label={name}
          className={cn("flex flex-row-reverse items-center gap-2 rounded-md p-1 hover:bg-muted", className)}
          {...item}
        >
          {children}
          {expanded && <span className="min-w-0 flex-1 truncate text-right text-sm">{name}</span>}
          {expanded && detail && <span className="text-xs text-muted-foreground tabular-nums">{detail}</span>}
        </li>
      </TooltipTrigger>
      <TooltipContent side="left">{detail ? `${name} · ${detail}` : name}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The asset library along the right edge, over the map: the room's scenes,
 * each shown by its map, and its tokens. Drag a scene onto the canvas to make
 * it current for everyone, or a token onto it to place it there; drop images
 * from the desktop on the rail to add them as tokens, sized in the token
 * dialog first. Rests collapsed as a strip of thumbnails; expanding it shows
 * their names without moving them or the map, and it expands by itself while
 * files are dragged in. See docs/decisions/2026-12-13-asset-library.md.
 */
export function AssetRail({ scenes, current, tokens = [], onCreateToken }: Props) {
  const [expanded, setExpanded] = useState(false);
  const importing = useFileDrag();
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // New images being sized, before they become tokens.
  const [sizing, setSizing] = useState<FreshImage[] | null>(null);
  const open = expanded || importing;

  const onDragOver = (event: DragEvent) => {
    if (!dragsFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setOver(true);
  };

  const onDragLeave = (event: DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
  };

  const onDrop = async (event: DragEvent) => {
    if (!dragsFiles(event)) return;
    // Claims the drop, so the map doesn't take these images too.
    event.preventDefault();
    setOver(false);
    if (uploading || sizing) return;
    const files = Array.from(event.dataTransfer.files);
    setUploadError(null);
    setUploading(true);
    const result = await uploadTokens(files);
    setUploading(false);
    if (!result.ok) {
      setUploadError(uploadMessages[result.error]);
    } else if (result.fresh.length > 0) {
      // Images that already have tokens stay as they are; only new ones are sized.
      setSizing(result.fresh);
    }
  };

  const confirmSizing = (sized: Sizing<Blob>[]) => {
    const fresh = sizing ?? [];
    setSizing(null);
    for (const { image, squares, transform } of sized) {
      const match = fresh.find((f) => f.image === image);
      if (match) {
        onCreateToken?.({
          imageId: match.id,
          name: assetName(match.image.name),
          width: squares,
          height: squares,
          transform,
        });
      }
    }
  };

  return (
    <TooltipProvider>
      <aside
        aria-label="Asset Rail"
        className={cn(
          "pointer-events-auto absolute top-0 right-0 bottom-0 flex flex-col items-end gap-2 bg-background/80 p-2 shadow-md ring-1 ring-foreground/10 backdrop-blur-sm",
          open ? "w-64" : "w-16",
          over && "ring-2 ring-primary",
        )}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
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
        {importing && (
          <p
            className={cn(
              "w-full rounded-md border border-dashed p-3 text-center text-sm text-muted-foreground",
              over && "border-primary text-foreground",
            )}
          >
            Drop images here to add tokens
          </p>
        )}
        <div className="flex min-h-0 w-full flex-col gap-2 overflow-y-auto">
          <ul aria-label="Scenes" className="flex flex-col gap-2">
            {scenes.map((scene) => (
              <Asset
                key={scene.id}
                name={scene.name || "Untitled scene"}
                expanded={open}
                draggable
                aria-current={scene.id === current ? "true" : undefined}
                className="cursor-grab active:cursor-grabbing"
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
              </Asset>
            ))}
          </ul>
          {scenes.length > 0 && tokens.length > 0 && <hr className="border-foreground/10" />}
          <ul aria-label="Tokens" className="flex flex-col gap-2">
            {tokens.map((token) => (
              <Asset
                key={token.id}
                name={token.name || "Untitled token"}
                detail={sizeLabel(token.width, token.height)}
                expanded={open}
                draggable
                className="cursor-grab active:cursor-grabbing"
                onDragStart={(event) => {
                  event.dataTransfer.setData(TOKEN_DRAG_TYPE, token.id);
                  // The token stays in the rail; a copy lands on the map.
                  event.dataTransfer.effectAllowed = "copy";
                }}
                onDragEnd={() => setExpanded(false)}
              >
                <Image
                  src={`/api/token/${token.imageId}`}
                  alt=""
                  width={40}
                  height={40}
                  unoptimized
                  draggable={false}
                  className="size-10 shrink-0 object-contain"
                />
              </Asset>
            ))}
          </ul>
        </div>
      </aside>
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
      {sizing && (
        <TokenDialog
          images={sizing.map((f) => f.image)}
          onConfirm={confirmSizing}
          onCancel={() => setSizing(null)}
        />
      )}
    </TooltipProvider>
  );
}
