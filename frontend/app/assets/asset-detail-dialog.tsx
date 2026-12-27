"use client";

import { Grid3X3Icon, PlusIcon, ScalingIcon, Trash2Icon } from "lucide-react";
import Image from "next/image";
import { type ChangeEvent, useRef, useState } from "react";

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
import { Label } from "@/components/ui/label";

import { borderImageUrl, mapThumbUrl, tokenThumbUrl } from "../api";
import { MAX_ASSET_NAME_CHARS } from "../rail/assets";
import { CollectionPicker } from "../rail/collection-picker";
import { sizeLabel } from "../rail/token-size";
import type { Grid } from "../map/grid";
import type { BorderSummary, MapSummary, SceneSummary, TokenSummary, TokenUsage } from "../room/types";
import type { LibraryItem } from "./library";

const times = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function TokenDetail({
  token,
  usage,
  suggestions,
  busy,
  onRename,
  onSetCollections,
  onEditFraming,
  onUploadVariants,
  onRemoveVariant,
  onDelete,
}: {
  token: TokenSummary;
  usage: TokenUsage;
  suggestions: string[];
  busy: boolean;
  onRename: (name: string) => void;
  onSetCollections: (collections: string[]) => void;
  onEditFraming: () => void;
  onUploadVariants: (files: File[]) => void;
  onRemoveVariant: (variantId: string) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(token.name);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const commitName = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== token.name) {
      onRename(trimmed);
    }
  };

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length > 0) onUploadVariants(files);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <Image
          src={tokenThumbUrl(token.variants[0]?.imageId ?? "")}
          alt=""
          width={96}
          height={96}
          unoptimized
          draggable={false}
          className="size-24 shrink-0 rounded-lg bg-muted/40 object-contain p-1 ring-1 ring-foreground/10"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="detail-token-name">Name</Label>
            <div className="flex gap-2">
              <Input
                id="detail-token-name"
                value={name}
                maxLength={MAX_ASSET_NAME_CHARS}
                onChange={(event) => setName(event.target.value)}
                onBlur={commitName}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitName();
                  }
                }}
              />
              {name.trim() !== token.name && name.trim().length > 0 && (
                <Button type="button" size="sm" onClick={commitName}>
                  Save
                </Button>
              )}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Footprint: {sizeLabel(token.width, token.height)} ·{" "}
            {usage.placements === 0
              ? "Not placed on any scene"
              : `Placed ${times(usage.placements, "time")} on ${times(usage.scenes, "scene")}`}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>Collections</Label>
        <CollectionPicker value={token.collections} suggestions={suggestions} onChange={onSetCollections} />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label>Variants ({token.variants.length})</Label>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={onFiles}
            />
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <PlusIcon />
              Add variants
            </Button>
          </div>
        </div>
        <ul aria-label="Token variants" className="grid grid-cols-4 gap-2 sm:grid-cols-6">
          {token.variants.map((variant, index) => (
            <li
              key={variant.id}
              aria-label={`Variant ${index + 1}`}
              className="group relative flex aspect-square items-center justify-center rounded-md bg-muted/40 p-1 ring-1 ring-foreground/10"
            >
              <Image
                src={tokenThumbUrl(variant.imageId)}
                alt=""
                width={64}
                height={64}
                unoptimized
                draggable={false}
                className="size-full object-contain"
              />
              {token.variants.length > 1 && (
                <Button
                  type="button"
                  variant="destructive"
                  size="icon-xs"
                  aria-label={`Remove variant ${index + 1}`}
                  className="absolute top-1 right-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                  onClick={() => onRemoveVariant(variant.id)}
                >
                  <Trash2Icon />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <DialogFooter className="sm:justify-between">
        <Button type="button" variant="destructive" onClick={onDelete}>
          <Trash2Icon />
          Delete token
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onEditFraming}>
          <ScalingIcon />
          Edit size &amp; framing
        </Button>
      </DialogFooter>
    </div>
  );
}

function MapDetail({
  map,
  sceneCount,
  suggestions,
  busy,
  onSetCollections,
  onAlignGrid,
  onCreateScene,
  onDelete,
}: {
  map: MapSummary;
  sceneCount: number;
  suggestions: string[];
  busy: boolean;
  onSetCollections: (collections: string[]) => void;
  onAlignGrid: () => void;
  onCreateScene: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <Image
          src={mapThumbUrl(map.id)}
          alt=""
          width={112}
          height={112}
          unoptimized
          draggable={false}
          className="size-28 shrink-0 rounded-lg bg-muted/40 object-cover ring-1 ring-foreground/10"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
          <p className="font-medium">{map.name || "Untitled map"}</p>
          <p className="text-xs text-muted-foreground">
            Grid: {map.grid.distance}
            {map.grid.unit} per square · {map.grid.show ? "Shown by default" : "Hidden by default"}
          </p>
          <p className="text-xs text-muted-foreground">
            {sceneCount === 0 ? "No scenes use this map yet." : `Used by ${times(sceneCount, "scene")}.`}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>Collections</Label>
        <CollectionPicker value={map.collections} suggestions={suggestions} onChange={onSetCollections} />
      </div>

      <DialogFooter className="sm:justify-between">
        <Button type="button" variant="destructive" onClick={onDelete}>
          <Trash2Icon />
          Delete map
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={onCreateScene}>
            <PlusIcon />
            New scene
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onAlignGrid}>
            <Grid3X3Icon />
            Align grid
          </Button>
        </div>
      </DialogFooter>
    </div>
  );
}

function SceneDetail({
  scene,
  grid,
  suggestions,
  busy,
  onSetCollections,
  onAlignGrid,
  onDelete,
}: {
  scene: SceneSummary;
  grid: Grid | null;
  suggestions: string[];
  busy: boolean;
  onSetCollections: (collections: string[]) => void;
  onAlignGrid: () => void;
  onDelete: () => void;
}) {
  const placedCount = scene.placedCount ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <Image
          src={mapThumbUrl(scene.mapId)}
          alt=""
          width={112}
          height={112}
          unoptimized
          draggable={false}
          className="size-28 shrink-0 rounded-lg bg-muted/40 object-cover ring-1 ring-foreground/10"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
          <p className="font-medium">{scene.name || "Untitled scene"}</p>
          {grid && (
            <p className="text-xs text-muted-foreground">
              Grid: {grid.distance}
              {grid.unit} per square · {scene.gridOverride ? "Scene override" : "Inherits map grid"}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {placedCount === 0 ? "No tokens placed on this scene." : `${times(placedCount, "token")} placed.`}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>Collections</Label>
        <CollectionPicker value={scene.collections} suggestions={suggestions} onChange={onSetCollections} />
      </div>

      <DialogFooter className="sm:justify-between">
        <Button type="button" variant="destructive" onClick={onDelete}>
          <Trash2Icon />
          Delete scene
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onAlignGrid}>
          <Grid3X3Icon />
          Align grid
        </Button>
      </DialogFooter>
    </div>
  );
}

function BorderDetail({
  border,
  busy,
  onEditBorder,
  onDelete,
}: {
  border: BorderSummary;
  busy: boolean;
  onEditBorder: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <Image
          src={borderImageUrl(border.imageId)}
          alt=""
          width={112}
          height={112}
          unoptimized
          draggable={false}
          className="size-28 shrink-0 rounded-lg bg-muted/40 object-contain p-1 ring-1 ring-foreground/10"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
          <p className="font-medium">{border.name || "Untitled border"}</p>
          <p className="text-xs text-muted-foreground">
            {border.maskMode === "circle" ? "Circle mask" : "Auto mask"}
          </p>
        </div>
      </div>

      <DialogFooter className="sm:justify-between">
        <Button type="button" variant="destructive" onClick={onDelete}>
          <Trash2Icon />
          Delete border
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onEditBorder}>
          <ScalingIcon />
          Edit alignment &amp; mask
        </Button>
      </DialogFooter>
    </div>
  );
}

export function AssetDetailDialog({
  item,
  suggestions,
  busy,
  tokenUsage,
  sceneGrid,
  onClose,
  onRenameToken,
  onSetTokenCollections,
  onSetMapCollections,
  onSetSceneCollections,
  onEditToken,
  onEditMap,
  onEditScene,
  onEditBorder,
  onCreateSceneFromMap,
  onUploadVariants,
  onRemoveVariant,
  onDeleteItem,
}: {
  item: LibraryItem | null;
  suggestions: string[];
  busy: boolean;
  tokenUsage: (tokenId: string, variantId?: string) => TokenUsage;
  sceneGrid: (sceneId: string) => Grid | null;
  onClose: () => void;
  onRenameToken: (tokenId: string, name: string) => void;
  onSetTokenCollections: (tokenId: string, collections: string[]) => void;
  onSetMapCollections: (mapId: string, collections: string[]) => void;
  onSetSceneCollections: (sceneId: string, collections: string[]) => void;
  onEditToken: (token: TokenSummary) => void;
  onEditMap: (map: MapSummary) => void;
  onEditScene: (scene: SceneSummary) => void;
  onEditBorder: (border: BorderSummary) => void;
  onCreateSceneFromMap: (map: MapSummary) => void;
  onUploadVariants: (token: TokenSummary, files: File[]) => void;
  onRemoveVariant: (token: TokenSummary, variantId: string) => void;
  onDeleteItem: (item: LibraryItem) => void;
}) {
  if (!item) return null;

  const title =
    item.kind === "token"
      ? item.name
      : item.kind === "map"
        ? `Map: ${item.name}`
        : item.kind === "scene"
          ? `Scene: ${item.name}`
          : `Border: ${item.name}`;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{title}</DialogTitle>
          <DialogDescription>
            {item.kind === "token"
              ? "Rename, tag, manage variants, or adjust size and framing."
              : item.kind === "map"
                ? "Tag this map, adjust its default grid, or create a scene from it."
                : item.kind === "scene"
                  ? "Tag this scene or override its map grid."
                  : "Inspect this border, adjust its alignment and mask, or delete it."}
          </DialogDescription>
        </DialogHeader>
        {item.kind === "token" && (
          <TokenDetail
            key={item.id}
            token={item.token}
            usage={tokenUsage(item.id)}
            suggestions={suggestions}
            busy={busy}
            onRename={(name) => onRenameToken(item.id, name)}
            onSetCollections={(collections) => onSetTokenCollections(item.id, collections)}
            onEditFraming={() => onEditToken(item.token)}
            onUploadVariants={(files) => onUploadVariants(item.token, files)}
            onRemoveVariant={(variantId) => onRemoveVariant(item.token, variantId)}
            onDelete={() => onDeleteItem(item)}
          />
        )}
        {item.kind === "map" && (
          <MapDetail
            key={item.id}
            map={item.map}
            sceneCount={item.sceneCount}
            suggestions={suggestions}
            busy={busy}
            onSetCollections={(collections) => onSetMapCollections(item.id, collections)}
            onAlignGrid={() => onEditMap(item.map)}
            onCreateScene={() => onCreateSceneFromMap(item.map)}
            onDelete={() => onDeleteItem(item)}
          />
        )}
        {item.kind === "scene" && (
          <SceneDetail
            key={item.id}
            scene={item.scene}
            grid={sceneGrid(item.id)}
            suggestions={suggestions}
            busy={busy}
            onSetCollections={(collections) => onSetSceneCollections(item.id, collections)}
            onAlignGrid={() => onEditScene(item.scene)}
            onDelete={() => onDeleteItem(item)}
          />
        )}
        {item.kind === "border" && (
          <BorderDetail
            key={item.id}
            border={item.border}
            busy={busy}
            onEditBorder={() => onEditBorder(item.border)}
            onDelete={() => onDeleteItem(item)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
