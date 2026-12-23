"use client";

import { cn } from "cn";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  LayersIcon,
  ListFilterIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PencilIcon,
  TagIcon,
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
import { Input } from "@/components/ui/input";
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
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, guessTokenName } from "./assets";
import { CollectionPicker } from "./collection-picker";
import {
  type CollectionCount,
  type RailFocus,
  availableCollections,
  filterByCollection,
  filterTokens,
  focusLabel,
  loadFocus,
  resolveFocus,
  saveFocus,
} from "./focus";
import { type OpenSections, type Section, loadSections, saveSections } from "./sections";
import { TokenDialog } from "./token-dialog";
import { type Sizing as SizedImage } from "./token-size";
import { type FreshImage, uploadTokens } from "./tokens";

type Props = {
  scenes: SceneSummary[];
  current: string | null;
  maps?: MapSummary[];
  tokens?: TokenSummary[];
  inSceneTokenIds?: ReadonlySet<string>;
  onCreateToken?: (token: NewToken) => void;
  sceneGrid?: (sceneId: string) => Grid | null;
  onSetGrid?: (sceneId: string, grid: Grid) => void;
  onResetGrid?: (sceneId: string) => void;
  onSizeToken?: (tokenId: string, fit: TokenFit) => void;
  onRenameToken?: (tokenId: string, name: string) => void;
  onSetTokenCollections?: (tokenIds: string[], collections: string[]) => void;
  onSetSceneCollections?: (sceneId: string, collections: string[]) => void;
  onSetMapCollections?: (mapId: string, collections: string[]) => void;
  onAddVariants?: (tokenId: string, variants: NewVariant[]) => void;
  onRemoveVariant?: (tokenId: string, variantId: string) => void;
  tokenUsage?: (tokenId: string, variantId?: string) => TokenUsage;
  onDeleteScene?: (sceneId: string) => void;
  onDeleteToken?: (tokenId: string) => void;
  onSetMapGrid?: (mapId: string, grid: Grid) => void;
  onDeleteMap?: (mapId: string) => void;
  locked?: boolean;
};

type Editing =
  | { kind: "scene"; id: string; image: Blob; grid: Grid; gridOverride: boolean }
  | { kind: "map"; id: string; image: Blob; grid: Grid }
  | {
      kind: "token";
      id: string;
      name: string;
      images: Blob[];
      squares: number;
      variants: { id: string; transform: Matrix }[];
      collections: string[];
    };

type Deleting =
  | { kind: "scene" | "token"; id: string; name: string; usage: TokenUsage | null }
  | { kind: "map"; id: string; name: string; scenes: number }
  | { kind: "variant"; id: string; tokenId: string; name: string; usage: TokenUsage | null };

type Sizing = { fresh: FreshImage[]; token: TokenSummary | null };

const EMPTY_TOKEN_IDS: ReadonlySet<string> = new Set();

function collectionsChanged(a: readonly string[], b: readonly string[]): boolean {
  const norm = (list: readonly string[]) => new Set(list.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const setA = norm(a);
  const setB = norm(b);
  if (setA.size !== setB.size) return true;
  for (const tag of setA) {
    if (!setB.has(tag)) return true;
  }
  return false;
}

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
        <Button
          variant="secondary"
          size="xs"
          aria-label={`Variants of ${name}`}
          className="absolute bottom-0 left-0 h-5 gap-0.5 px-1 text-[10px] tabular-nums"
        >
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

function AssetCollections({
  name,
  collections,
  suggestions,
  onChange,
}: {
  name: string;
  collections: string[];
  suggestions: string[];
  onChange: (collections: string[]) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          size="icon-xs"
          aria-label={`Collections for ${name}`}
          className="absolute top-0 left-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
          onClick={(event) => event.stopPropagation()}
        >
          <TagIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="w-60 p-2">
        <CollectionPicker value={collections} suggestions={suggestions} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

function FocusOption({
  label,
  count,
  active,
  onSelect,
}: {
  label: string;
  count: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <Button
      variant={active ? "secondary" : "ghost"}
      size="sm"
      aria-pressed={active}
      className="w-full justify-between gap-2 px-2 font-normal"
      onClick={onSelect}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <CheckIcon className={cn("size-3.5 shrink-0", active ? "opacity-100" : "opacity-0")} />
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count}</span>
    </Button>
  );
}

function FocusMenu({
  focus,
  open,
  popoverOpen,
  onPopoverOpenChange,
  query,
  onQueryChange,
  totalCount,
  inSceneCount,
  collections,
  onSelect,
}: {
  focus: RailFocus;
  open: boolean;
  popoverOpen: boolean;
  onPopoverOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  totalCount: number;
  inSceneCount: number;
  collections: CollectionCount[];
  onSelect: (focus: RailFocus) => void;
}) {
  const normalized = query.trim().toLowerCase();
  const matches = (label: string) => !normalized || label.toLowerCase().includes(normalized);
  const filteredCollections = collections.filter((c) => matches(c.name));
  const label = focusLabel(focus);
  const active = focus.kind !== "all";

  return (
    <Popover open={popoverOpen} onOpenChange={onPopoverOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant={active ? "secondary" : "ghost"}
          size={open ? "sm" : "icon-sm"}
          aria-label={`Focus tokens: ${label}`}
          className={cn("min-w-0", open && "max-w-44 justify-start")}
        >
          <ListFilterIcon />
          {open && <span className="truncate">{label}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="w-56 gap-2 p-2">
        <Input
          aria-label="Filter focus"
          placeholder="Filter…"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          className="h-7 text-xs"
        />
        <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
          {matches("All") && (
            <FocusOption
              label="All"
              count={totalCount}
              active={focus.kind === "all"}
              onSelect={() => onSelect({ kind: "all" })}
            />
          )}
          {matches("In Scene") && (
            <FocusOption
              label="In Scene"
              count={inSceneCount}
              active={focus.kind === "in-scene"}
              onSelect={() => onSelect({ kind: "in-scene" })}
            />
          )}
          {filteredCollections.map((collection) => (
            <FocusOption
              key={collection.name}
              label={collection.name}
              count={collection.count}
              active={focus.kind === "collection" && focus.name.toLowerCase() === collection.name.toLowerCase()}
              onSelect={() => onSelect({ kind: "collection", name: collection.name })}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function RailSection({
  name,
  open,
  onToggle,
  children,
}: {
  name: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <Button
        variant="ghost"
        size="xs"
        aria-expanded={open}
        className="flex-row-reverse justify-between gap-1 self-stretch px-1 text-muted-foreground"
        onClick={onToggle}
      >
        {open ? <ChevronDownIcon /> : <ChevronLeftIcon />}
        <span>{name}</span>
      </Button>
      {open && children}
    </section>
  );
}

function Asset({
  name,
  onEdit,
  onDelete,
  extra,
  children,
  className,
  ...item
}: {
  name: string;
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
          className={cn("group relative w-fit rounded-md p-1 hover:bg-muted", className)}
          {...item}
        >
          {children}
          {extra}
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
      <TooltipContent side="left">{name}</TooltipContent>
    </Tooltip>
  );
}

export function AssetRail({
  scenes,
  current,
  maps = [],
  tokens = [],
  inSceneTokenIds = EMPTY_TOKEN_IDS,
  onCreateToken,
  sceneGrid,
  onSetGrid,
  onResetGrid,
  onSizeToken,
  onRenameToken,
  onSetTokenCollections,
  onSetSceneCollections,
  onSetMapCollections,
  onAddVariants,
  onRemoveVariant,
  tokenUsage,
  onDeleteScene,
  onDeleteToken,
  onSetMapGrid,
  onDeleteMap,
  locked = false,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [sections, setSections] = useState<OpenSections>(() => loadSections());
  const [focus, setFocus] = useState<RailFocus>(() => loadFocus());
  const [focusOpen, setFocusOpen] = useState(false);
  const [focusQuery, setFocusQuery] = useState("");
  const importing = useFileDrag(!locked);
  const [over, setOver] = useState(false);
  const [overToken, setOverToken] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [sizing, setSizing] = useState<Sizing | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const open = expanded || importing;
  const listClass = open ? "grid grid-cols-4 gap-2" : "flex flex-col items-end gap-2";
  const effectiveFocus = resolveFocus(focus, tokens, scenes, maps);
  const collections = availableCollections(tokens, scenes, maps);
  const inSceneCount = tokens.filter((t) => inSceneTokenIds.has(t.id)).length;
  const visibleScenes = filterByCollection(scenes, effectiveFocus);
  const visibleMaps = filterByCollection(maps, effectiveFocus);
  const visibleTokens = filterTokens(tokens, effectiveFocus, inSceneTokenIds, scenes, maps);

  const chooseFocus = (next: RailFocus) => {
    setFocus(next);
    saveFocus(next);
    setFocusOpen(false);
    setFocusQuery("");
  };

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
      setEditing({
        kind: "scene",
        id: scene.id,
        image: await fetchMap(scene.mapId),
        grid,
        gridOverride: Boolean(scene.gridOverride),
      });
    } catch {
      setLoadError(true);
    }
  };

  const editToken = async (token: TokenSummary) => {
    setLoadError(false);
    try {
      const images = await Promise.all(token.variants.map((v) => fetchToken(v.imageId)));
      setEditing({
        kind: "token",
        id: token.id,
        name: token.name,
        images,
        squares: token.width,
        variants: token.variants,
        collections: token.collections,
      });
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
    if (locked || !dragsFiles(event)) return;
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
    if (locked || !dragsFiles(event)) return;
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

  const confirmSizing = (sized: SizedImage<Blob>[], selectedCollections: string[], names: string[]) => {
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
    sized.forEach(({ image, squares, transform }, index) => {
      const match = fresh.find((f) => f.image === image);
      if (match) {
        const estimatedName = guessTokenName(match.image.name);
        onCreateToken?.({
          imageId: match.id,
          name: names[index] ?? estimatedName,
          estimatedName,
          width: squares,
          height: squares,
          transform,
          ...(selectedCollections.length > 0 ? { collections: selectedCollections } : {}),
        });
      }
    });
  };

  return (
    <TooltipProvider>
      <aside
        aria-label="Asset Rail"
        className={cn(
          "pointer-events-auto absolute top-0 right-0 bottom-0 flex flex-col items-end gap-2 bg-background/80 p-2 shadow-md ring-1 ring-foreground/10 backdrop-blur-sm",
          open ? "w-64" : "w-20",
          over && "ring-2 ring-primary",
        )}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <div className={cn("flex w-full items-center gap-1", open ? "justify-between" : "justify-end")}>
          <FocusMenu
            focus={effectiveFocus}
            open={open}
            popoverOpen={focusOpen}
            onPopoverOpenChange={(next) => {
              setFocusOpen(next);
              if (!next) setFocusQuery("");
            }}
            query={focusQuery}
            onQueryChange={setFocusQuery}
            totalCount={tokens.length + scenes.length + maps.length}
            inSceneCount={inSceneCount}
            collections={collections}
            onSelect={chooseFocus}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label={expanded ? "Collapse Asset Rail" : "Expand Asset Rail"}
            aria-expanded={expanded}
            className="shrink-0"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
          </Button>
        </div>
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
            <RailSection name="Scenes" open={sections.scenes} onToggle={() => toggle("scenes")}>
              {visibleScenes.length > 0 ? (
                <ul aria-label="Scenes" className={listClass}>
                  {visibleScenes.map((scene) => {
                    const sceneName = scene.name || "Untitled scene";
                    return (
                      <Asset
                        key={scene.id}
                        name={sceneName}
                        onEdit={onSetGrid && (() => editScene(scene))}
                        onDelete={
                          onDeleteScene &&
                          (() => setDeleting({ kind: "scene", id: scene.id, name: sceneName, usage: null }))
                        }
                        extra={
                          open &&
                          onSetSceneCollections && (
                            <AssetCollections
                              name={sceneName}
                              collections={scene.collections}
                              suggestions={collections.map((c) => c.name)}
                              onChange={(next) => onSetSceneCollections(scene.id, next)}
                            />
                          )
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
                    );
                  })}
                </ul>
              ) : (
                <div className="flex flex-col items-center gap-2 py-2 text-center">
                  <p className="text-xs text-muted-foreground">No matching scenes</p>
                  <Button variant="outline" size="xs" onClick={() => chooseFocus({ kind: "all" })}>
                    Show all
                  </Button>
                </div>
              )}
            </RailSection>
          )}
          {maps.length > 0 && (
            <RailSection name="Maps" open={sections.maps} onToggle={() => toggle("maps")}>
              {visibleMaps.length > 0 ? (
                <ul aria-label="Maps" className={listClass}>
                  {visibleMaps.map((map) => {
                    const mapName = map.name || "Untitled map";
                    return (
                      <Asset
                        key={map.id}
                        name={mapName}
                        onEdit={onSetMapGrid && (() => editMap(map))}
                        onDelete={
                          onDeleteMap &&
                          (() =>
                            setDeleting({
                              kind: "map",
                              id: map.id,
                              name: mapName,
                              scenes: scenes.filter((scene) => scene.mapId === map.id).length,
                            }))
                        }
                        extra={
                          open &&
                          onSetMapCollections && (
                            <AssetCollections
                              name={mapName}
                              collections={map.collections}
                              suggestions={collections.map((c) => c.name)}
                              onChange={(next) => onSetMapCollections(map.id, next)}
                            />
                          )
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
                    );
                  })}
                </ul>
              ) : (
                <div className="flex flex-col items-center gap-2 py-2 text-center">
                  <p className="text-xs text-muted-foreground">No matching maps</p>
                  <Button variant="outline" size="xs" onClick={() => chooseFocus({ kind: "all" })}>
                    Show all
                  </Button>
                </div>
              )}
            </RailSection>
          )}
          {tokens.length > 0 && (
            <RailSection
              name="Tokens"
              open={sections.tokens || importing}
              onToggle={() => toggle("tokens")}
            >
              {visibleTokens.length > 0 ? (
                <ul aria-label="Tokens" className={listClass}>
                  {visibleTokens.map((token) => (
                    <Asset
                      key={token.id}
                      name={token.name || "Untitled token"}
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
                        <>
                          {open && onSetTokenCollections && (
                            <AssetCollections
                              name={token.name || "Untitled token"}
                              collections={token.collections}
                              suggestions={collections.map((c) => c.name)}
                              onChange={(next) => onSetTokenCollections([token.id], next)}
                            />
                          )}
                          {token.variants.length > 1 && (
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
                          )}
                        </>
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
              ) : (
                <div className="flex flex-col items-center gap-2 py-2 text-center">
                  <p className="text-xs text-muted-foreground">No matching tokens</p>
                  <Button variant="outline" size="xs" onClick={() => chooseFocus({ kind: "all" })}>
                    Show all
                  </Button>
                </div>
              )}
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
          onReset={
            editing.kind === "scene" && editing.gridOverride && onResetGrid
              ? () => {
                  setEditing(null);
                  onResetGrid(editing.id);
                }
              : undefined
          }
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
          initialNames={[editing.name]}
          initialCollections={editing.collections}
          suggestions={collections.map((c) => c.name)}
          onConfirm={(sized, nextCollections, nextNames) => {
            setEditing(null);
            const squares = sized[0]?.squares;
            if (squares === undefined) return;
            const fits = sized.flatMap(({ image, transform }) => {
              const variant = editing.variants[editing.images.indexOf(image)];
              return variant ? [{ variantId: variant.id, transform }] : [];
            });
            onSizeToken?.(editing.id, { width: squares, height: squares, fits });
            const nextName = nextNames[0] ?? "";
            if (nextName.trim() !== editing.name) {
              onRenameToken?.(editing.id, nextName);
            }
            if (collectionsChanged(editing.collections, nextCollections)) {
              onSetTokenCollections?.([editing.id], nextCollections);
            }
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
          initialNames={sizing.token ? undefined : sizing.fresh.map((f) => guessTokenName(f.image.name))}
          initialCollections={sizing.token ? undefined : effectiveFocus.kind === "collection" ? [effectiveFocus.name] : []}
          suggestions={collections.map((c) => c.name)}
          onConfirm={confirmSizing}
          onCancel={() => setSizing(null)}
        />
      )}
    </TooltipProvider>
  );
}
