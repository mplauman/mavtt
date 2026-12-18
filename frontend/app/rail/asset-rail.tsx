"use client";

import { cn } from "cn";
import { PanelRightCloseIcon, PanelRightOpenIcon, PencilIcon, Trash2Icon } from "lucide-react";
import Image from "next/image";
import { type ComponentProps, type DragEvent, type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { mapUrl, tokenImageUrl } from "../api";
import { useFileDrag } from "../drop/file-drag";
import { AlignDialog } from "../map/align-dialog";
import type { Grid, Matrix } from "../map/grid";
import { Notice } from "../map/notice";
import { type UploadError, fetchMap } from "../map/upload";
import type { NewToken, SceneSummary, TokenFit, TokenSummary, TokenUsage } from "../room/room";
import { SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, assetName } from "./assets";
import { TokenDialog } from "./token-dialog";
import { type Sizing, sizeLabel } from "./token-size";
import { type FreshImage, uploadTokens } from "./tokens";

type Props = {
  scenes: SceneSummary[];
  current: string | null;
  tokens?: TokenSummary[];
  onCreateToken?: (token: NewToken) => void;
  sceneGrid?: (sceneId: string) => Grid | null;
  onSetGrid?: (sceneId: string, grid: Grid) => void;
  onSizeToken?: (tokenId: string, fit: TokenFit) => void;
  tokenUsage?: (tokenId: string) => TokenUsage;
  onDeleteScene?: (sceneId: string) => void;
  onDeleteToken?: (tokenId: string) => void;
};

type Editing =
  | { kind: "scene"; id: string; image: Blob; grid: Grid }
  | { kind: "token"; id: string; image: Blob; squares: number; transform: Matrix };

type Deleting = { kind: "scene" | "token"; id: string; name: string; usage: TokenUsage | null };

const times = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function deleteMessage({ kind, usage }: Deleting): string {
  if (kind === "scene") return "This removes the scene and its map for everyone, and can't be undone.";
  if (!usage || usage.placements === 0) return "This removes the token for everyone, and can't be undone.";
  return `It's placed ${times(usage.placements, "time")} on ${times(usage.scenes, "scene")}. Deleting it removes those too, for everyone, and can't be undone.`;
}

async function fetchToken(imageId: string): Promise<Blob> {
  const response = await fetch(tokenImageUrl(imageId));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

const uploadMessages: Record<UploadError, string> = {
  "too-large": "That image is larger than 10 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as tokens.",
  error: "Could not upload the token.",
};

const dragsFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

function Asset({
  name,
  detail,
  expanded,
  onEdit,
  onDelete,
  children,
  className,
  ...item
}: {
  name: string;
  detail?: string;
  expanded: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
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
          {expanded && onDelete && (
            <Button variant="ghost" size="icon-xs" aria-label={`Delete ${name}`} onClick={onDelete}>
              <Trash2Icon />
            </Button>
          )}
          {expanded && onEdit && (
            <Button variant="ghost" size="icon-xs" aria-label={`Edit ${name}`} onClick={onEdit}>
              <PencilIcon />
            </Button>
          )}
        </li>
      </TooltipTrigger>
      <TooltipContent side="left">{detail ? `${name} · ${detail}` : name}</TooltipContent>
    </Tooltip>
  );
}

export function AssetRail({
  scenes,
  current,
  tokens = [],
  onCreateToken,
  sceneGrid,
  onSetGrid,
  onSizeToken,
  tokenUsage,
  onDeleteScene,
  onDeleteToken,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const importing = useFileDrag();
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [sizing, setSizing] = useState<FreshImage[] | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const open = expanded || importing;

  const editScene = async (scene: SceneSummary) => {
    const grid = sceneGrid?.(scene.id);
    if (!grid) return;
    setLoadError(false);
    try {
      setEditing({ kind: "scene", id: scene.id, image: await fetchMap(scene.mapId), grid });
    } catch {
      setLoadError(true);
    }
  };

  const editToken = async (token: TokenSummary) => {
    setLoadError(false);
    try {
      const image = await fetchToken(token.imageId);
      setEditing({ kind: "token", id: token.id, image, squares: token.width, transform: token.transform });
    } catch {
      setLoadError(true);
    }
  };

  const confirmDelete = () => {
    if (deleting?.kind === "scene") onDeleteScene?.(deleting.id);
    if (deleting?.kind === "token") onDeleteToken?.(deleting.id);
    setDeleting(null);
  };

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
                onEdit={onSetGrid && (() => editScene(scene))}
                onDelete={
                  onDeleteScene &&
                  (() => setDeleting({ kind: "scene", id: scene.id, name: scene.name || "Untitled scene", usage: null }))
                }
                draggable
                aria-current={scene.id === current ? "true" : undefined}
                className="cursor-grab active:cursor-grabbing"
                onDragStart={(event) => {
                  event.dataTransfer.setData(SCENE_DRAG_TYPE, scene.id);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setExpanded(false)}
              >
                <Image
                  src={mapUrl(scene.mapId)}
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
                onEdit={onSizeToken && (() => editToken(token))}
                onDelete={
                  onDeleteToken &&
                  (() =>
                    setDeleting({
                      kind: "token",
                      id: token.id,
                      name: token.name || "Untitled token",
                      usage: tokenUsage?.(token.id) ?? null,
                    }))
                }
                draggable
                className="cursor-grab active:cursor-grabbing"
                onDragStart={(event) => {
                  event.dataTransfer.setData(TOKEN_DRAG_TYPE, token.id);
                  event.dataTransfer.effectAllowed = "copy";
                }}
                onDragEnd={() => setExpanded(false)}
              >
                <Image
                  src={tokenImageUrl(token.imageId)}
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
      {loadError && <Notice alert>Could not load the image.</Notice>}
      {editing?.kind === "scene" && (
        <AlignDialog
          images={[editing.image]}
          grid={editing.grid}
          onConfirm={(aligned) => {
            setEditing(null);
            if (aligned[0]) onSetGrid?.(editing.id, aligned[0].grid);
          }}
          onCancel={() => setEditing(null)}
        />
      )}
      {editing?.kind === "token" && (
        <TokenDialog
          images={[editing.image]}
          fit={{ squares: editing.squares, transform: editing.transform }}
          onConfirm={(sized) => {
            setEditing(null);
            const fit = sized[0];
            if (fit) onSizeToken?.(editing.id, { width: fit.squares, height: fit.squares, transform: fit.transform });
          }}
          onCancel={() => setEditing(null)}
        />
      )}
      {deleting && (
        <Dialog open onOpenChange={(isOpen) => !isOpen && setDeleting(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete {deleting.name}?</DialogTitle>
              <DialogDescription>{deleteMessage(deleting)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={confirmDelete}>
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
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
