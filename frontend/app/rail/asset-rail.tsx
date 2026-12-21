"use client";

import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  LayersIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { mapThumbUrl, tokenImageUrl, tokenThumbUrl } from "../api";
import { useFileDrag } from "../drop/file-drag";
import { AlignDialog } from "../map/align-dialog";
import type { Grid, Matrix } from "../map/grid";
import { Notice } from "../map/notice";
import { type UploadError, fetchMap } from "../map/upload";
import type {
  MapSummary,
  NewToken,
  NewVariant,
  SceneSummary,
  TokenFit,
  TokenSummary,
  TokenUsage,
} from "../room/room";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, assetName } from "./assets";
import { type OpenSections, type Section, loadSections, saveSections } from "./sections";
import { TokenDialog } from "./token-dialog";
import { type Sizing as SizedImage, sizeLabel } from "./token-size";
import { type FreshImage, uploadTokens } from "./tokens";

type Props = {
  scenes: SceneSummary[];
  current: string | null;
  maps?: MapSummary[];
  tokens?: TokenSummary[];
  onCreateToken?: (token: NewToken) => void;
  sceneGrid?: (sceneId: string) => Grid | null;
  onSetGrid?: (sceneId: string, grid: Grid) => void;
  onSizeToken?: (tokenId: string, fit: TokenFit) => void;
  onAddVariants?: (tokenId: string, variants: NewVariant[]) => void;
  onRemoveVariant?: (tokenId: string, variantId: string) => void;
  tokenUsage?: (tokenId: string, variantId?: string) => TokenUsage;
  onDeleteScene?: (sceneId: string) => void;
  onDeleteToken?: (tokenId: string) => void;
  onSetMapGrid?: (mapId: string, grid: Grid) => void;
  onDeleteMap?: (mapId: string) => void;
};

type Editing =
  | { kind: "scene" | "map"; id: string; image: Blob; grid: Grid }
  | { kind: "token"; id: string; images: Blob[]; squares: number; variants: { id: string; transform: Matrix }[] };

type Deleting =
  | { kind: "scene" | "token"; id: string; name: string; usage: TokenUsage | null }
  | { kind: "map"; id: string; name: string; scenes: number }
  | { kind: "variant"; id: string; tokenId: string; name: string; usage: TokenUsage | null };

type Sizing = { fresh: FreshImage[]; token: TokenSummary | null };

const TOKEN_ID_ATTRIBUTE = "data-token-id";

const times = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function deleteMessage(deleting: Deleting): string {
  if (deleting.kind === "map") {
    if (deleting.scenes === 0) return "This removes the map for everyone, and can't be undone.";
    const scenes = times(deleting.scenes, "scene");
    return `It's used by ${scenes}. Deleting it removes ${deleting.scenes === 1 ? "that scene" : "those scenes"} and the tokens placed on them too, for everyone, and can't be undone.`;
  }
  const { kind, usage } = deleting;
  if (kind === "scene") return "This removes the scene and the tokens placed on it for everyone, and can't be undone. Its map is kept.";
  const what = kind === "variant" ? "variant" : "token";
  const verb = kind === "variant" ? "Removing" : "Deleting";
  if (!usage || usage.placements === 0) return `This removes the ${what} for everyone, and can't be undone.`;
  return `It's placed ${times(usage.placements, "time")} on ${times(usage.scenes, "scene")}. ${verb} it removes those too, for everyone, and can't be undone.`;
}

const tokenUnder = (event: DragEvent) =>
  event.target instanceof Element ? event.target.closest(`[${TOKEN_ID_ATTRIBUTE}]`)?.getAttribute(TOKEN_ID_ATTRIBUTE) ?? null : null;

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

function Variants({
  token,
  onRemove,
}: {
  token: TokenSummary;
  onRemove?: (variantId: string) => void;
}) {
  const name = token.name || "Untitled token";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" aria-label={`Variants of ${name}`} className="tabular-nums">
          <LayersIcon />
          {token.variants.length}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="w-auto">
        <ul aria-label={`Variants of ${name}`} className="grid grid-cols-3 gap-2">
          {token.variants.map((variant, i) => (
            <li key={variant.id} aria-label={`Variant ${i + 1}`} className="group relative">
              <Image
                src={tokenThumbUrl(variant.imageId)}
                alt=""
                width={56}
                height={56}
                unoptimized
                draggable={false}
                className="size-14 object-contain"
              />
              {onRemove && token.variants.length > 1 && (
                <Button
                  variant="destructive"
                  size="icon-xs"
                  aria-label={`Remove variant ${i + 1}`}
                  className="absolute top-0 right-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                  onClick={() => onRemove(variant.id)}
                >
                  <Trash2Icon />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function RailSection({
  name,
  open,
  expanded,
  onToggle,
  children,
}: {
  name: string;
  open: boolean;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            aria-expanded={open}
            aria-label={name}
            className="flex-row-reverse justify-start gap-1 self-stretch text-muted-foreground"
            onClick={onToggle}
          >
            {open ? <ChevronDownIcon /> : <ChevronLeftIcon />}
            {expanded && <span>{name}</span>}
          </Button>
        </TooltipTrigger>
        {!expanded && <TooltipContent side="left">{name}</TooltipContent>}
      </Tooltip>
      {open && children}
    </section>
  );
}

function Asset({
  name,
  detail,
  expanded,
  onEdit,
  onDelete,
  extra,
  children,
  className,
  ...item
}: {
  name: string;
  detail?: string;
  expanded: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  extra?: ReactNode;
  children: ReactNode;
} & ComponentProps<"li">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <li
          aria-label={name}
          className={cn("group relative flex flex-row-reverse items-center gap-2 rounded-md p-1 hover:bg-muted", className)}
          {...item}
        >
          {children}
          {expanded && <span className="min-w-0 flex-1 truncate text-right text-sm">{name}</span>}
          {expanded && detail && <span className="text-xs text-muted-foreground tabular-nums">{detail}</span>}
          {expanded && extra}
          {onDelete && (
            <Button
              variant="destructive"
              size="icon-xs"
              aria-label={`Delete ${name}`}
              className="absolute top-0 right-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
              onClick={onDelete}
            >
              <Trash2Icon />
            </Button>
          )}
          {onEdit && (
            <Button
              variant="secondary"
              size="icon-xs"
              aria-label={`Edit ${name}`}
              className="absolute right-0 bottom-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
              onClick={onEdit}
            >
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
  maps = [],
  tokens = [],
  onCreateToken,
  sceneGrid,
  onSetGrid,
  onSizeToken,
  onAddVariants,
  onRemoveVariant,
  tokenUsage,
  onDeleteScene,
  onDeleteToken,
  onSetMapGrid,
  onDeleteMap,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [sections, setSections] = useState<OpenSections>(() => loadSections());
  const importing = useFileDrag();
  const [over, setOver] = useState(false);
  const [overToken, setOverToken] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [sizing, setSizing] = useState<Sizing | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const open = expanded || importing;

  const toggle = (section: Section) => {
    const next = { ...sections, [section]: !sections[section] };
    setSections(next);
    saveSections(next);
  };

  const editMap = async (map: MapSummary) => {
    setLoadError(false);
    try {
      setEditing({ kind: "map", id: map.id, image: await fetchMap(map.id), grid: map.grid });
    } catch {
      setLoadError(true);
    }
  };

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
      const images = await Promise.all(token.variants.map((v) => fetchToken(v.imageId)));
      setEditing({ kind: "token", id: token.id, images, squares: token.width, variants: token.variants });
    } catch {
      setLoadError(true);
    }
  };

  const confirmDelete = () => {
    if (deleting?.kind === "scene") onDeleteScene?.(deleting.id);
    if (deleting?.kind === "token") onDeleteToken?.(deleting.id);
    if (deleting?.kind === "map") onDeleteMap?.(deleting.id);
    if (deleting?.kind === "variant") onRemoveVariant?.(deleting.tokenId, deleting.id);
    setDeleting(null);
  };

  const onDragOver = (event: DragEvent) => {
    if (!dragsFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setOver(true);
    setOverToken(onAddVariants ? tokenUnder(event) : null);
  };

  const onDragLeave = (event: DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOver(false);
      setOverToken(null);
    }
  };

  const onDrop = async (event: DragEvent) => {
    if (!dragsFiles(event)) return;
    event.preventDefault();
    setOver(false);
    setOverToken(null);
    if (uploading || sizing) return;
    const target = onAddVariants ? tokenUnder(event) : null;
    const token = tokens.find((t) => t.id === target) ?? null;
    const files = Array.from(event.dataTransfer.files);
    setUploadError(null);
    setUploading(true);
    const result = await uploadTokens(files);
    setUploading(false);
    if (!result.ok) {
      setUploadError(uploadMessages[result.error]);
    } else if (result.fresh.length > 0) {
      setSizing({ fresh: result.fresh, token });
    }
  };

  const confirmSizing = (sized: SizedImage<Blob>[]) => {
    const fresh = sizing?.fresh ?? [];
    const token = sizing?.token;
    setSizing(null);
    if (token) {
      const variants = sized.flatMap(({ image, transform }) => {
        const match = fresh.find((f) => f.image === image);
        return match ? [{ imageId: match.id, transform }] : [];
      });
      if (variants.length > 0) onAddVariants?.(token.id, variants);
      return;
    }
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
            {overToken ? "Drop to add variants to this token" : "Drop images here to add tokens"}
          </p>
        )}
        <div className="flex min-h-0 w-full flex-col gap-2 overflow-y-auto">
          {scenes.length > 0 && (
            <RailSection name="Scenes" open={sections.scenes} expanded={open} onToggle={() => toggle("scenes")}>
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
                      src={mapThumbUrl(scene.mapId)}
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
            </RailSection>
          )}
          {maps.length > 0 && (
            <RailSection name="Maps" open={sections.maps} expanded={open} onToggle={() => toggle("maps")}>
              <ul aria-label="Maps" className="flex flex-col gap-2">
                {maps.map((map) => (
                  <Asset
                    key={map.id}
                    name={map.name || "Untitled map"}
                    expanded={open}
                    onEdit={onSetMapGrid && (() => editMap(map))}
                    onDelete={
                      onDeleteMap &&
                      (() =>
                        setDeleting({
                          kind: "map",
                          id: map.id,
                          name: map.name || "Untitled map",
                          scenes: scenes.filter((scene) => scene.mapId === map.id).length,
                        }))
                    }
                    draggable
                    className="cursor-grab active:cursor-grabbing"
                    onDragStart={(event) => {
                      event.dataTransfer.setData(MAP_DRAG_TYPE, map.id);
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                    onDragEnd={() => setExpanded(false)}
                  >
                    <Image
                      src={mapThumbUrl(map.id)}
                      alt=""
                      width={40}
                      height={40}
                      unoptimized
                      draggable={false}
                      className="size-10 shrink-0 rounded object-cover ring-1 ring-foreground/10"
                    />
                  </Asset>
                ))}
              </ul>
            </RailSection>
          )}
          {tokens.length > 0 && (
            <RailSection
              name="Tokens"
              open={sections.tokens || importing}
              expanded={open}
              onToggle={() => toggle("tokens")}
            >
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
                    extra={
                      token.variants.length > 1 && (
                        <Variants
                          token={token}
                          onRemove={
                            onRemoveVariant &&
                            ((variantId) =>
                              setDeleting({
                                kind: "variant",
                                id: variantId,
                                tokenId: token.id,
                                name: token.name || "Untitled token",
                                usage: tokenUsage?.(token.id, variantId) ?? null,
                              }))
                          }
                        />
                      )
                    }
                    {...{ [TOKEN_ID_ATTRIBUTE]: token.id }}
                    draggable
                    className={cn("cursor-grab active:cursor-grabbing", overToken === token.id && "ring-2 ring-primary")}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(TOKEN_DRAG_TYPE, token.id);
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                    onDragEnd={() => setExpanded(false)}
                  >
                    <Image
                      src={tokenThumbUrl(token.variants[0]?.imageId ?? "")}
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
            </RailSection>
          )}
        </div>
      </aside>
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
      {loadError && <Notice alert>Could not load the image.</Notice>}
      {(editing?.kind === "scene" || editing?.kind === "map") && (
        <AlignDialog
          images={[editing.image]}
          grid={editing.grid}
          onConfirm={(aligned) => {
            setEditing(null);
            const grid = aligned[0]?.grid;
            if (!grid) return;
            if (editing.kind === "map") onSetMapGrid?.(editing.id, grid);
            else onSetGrid?.(editing.id, grid);
          }}
          onCancel={() => setEditing(null)}
        />
      )}
      {editing?.kind === "token" && (
        <TokenDialog
          images={editing.images}
          fits={{ squares: editing.squares, transforms: editing.variants.map((v) => v.transform) }}
          onConfirm={(sized) => {
            setEditing(null);
            const squares = sized[0]?.squares;
            if (squares === undefined) return;
            const fits = sized.flatMap(({ image, transform }) => {
              const variant = editing.variants[editing.images.indexOf(image)];
              return variant ? [{ variantId: variant.id, transform }] : [];
            });
            onSizeToken?.(editing.id, { width: squares, height: squares, fits });
          }}
          onCancel={() => setEditing(null)}
        />
      )}
      {deleting && (
        <Dialog open onOpenChange={(isOpen) => !isOpen && setDeleting(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {deleting.kind === "variant" ? `Remove a variant of ${deleting.name}?` : `Delete ${deleting.name}?`}
              </DialogTitle>
              <DialogDescription>{deleteMessage(deleting)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={confirmDelete}>
                {deleting.kind === "variant" ? "Remove" : "Delete"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {sizing && (
        <TokenDialog
          images={sizing.fresh.map((f) => f.image)}
          squares={sizing.token?.width}
          onConfirm={confirmSizing}
          onCancel={() => setSizing(null)}
        />
      )}
    </TooltipProvider>
  );
}
