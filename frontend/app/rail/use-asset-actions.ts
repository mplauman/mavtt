"use client";

import { type DragEvent, useState } from "react";

import { tokenImageUrl } from "../api";
import { hasFiles } from "../drop/file-drag";
import type { Grid, Matrix } from "../map/grid";
import { type UploadError, fetchMap } from "../map/upload";
import type {
  MapSummary,
  NewToken,
  NewVariant,
  SceneSummary,
  TokenSummary,
  TokenUsage,
} from "../room/room";
import { guessTokenName } from "./assets";
import { TOKEN_ID_ATTRIBUTE } from "./rail-asset";
import { type Sizing as SizedImage } from "./token-size";
import { type FreshImage, uploadTokens } from "./tokens";

export type Editing =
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

export type Deleting =
  | { kind: "scene" | "token"; id: string; name: string; usage: TokenUsage | null }
  | { kind: "map"; id: string; name: string; scenes: number }
  | { kind: "variant"; id: string; tokenId: string; name: string; usage: TokenUsage | null };

export type Sizing = { fresh: FreshImage[]; token: TokenSummary | null };

const tokenUnder = (event: DragEvent) =>
  event.target instanceof Element
    ? (event.target.closest(`[${TOKEN_ID_ATTRIBUTE}]`)?.getAttribute(TOKEN_ID_ATTRIBUTE) ?? null)
    : null;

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

export function useAssetActions({
  tokens,
  locked,
  sceneGrid,
  onCreateToken,
  onAddVariants,
  onRemoveVariant,
  onDeleteScene,
  onDeleteToken,
  onDeleteMap,
}: {
  tokens: TokenSummary[];
  locked: boolean;
  sceneGrid?: (sceneId: string) => Grid | null;
  onCreateToken?: (token: NewToken) => void;
  onAddVariants?: (tokenId: string, variants: NewVariant[]) => void;
  onRemoveVariant?: (tokenId: string, variantId: string) => void;
  onDeleteScene?: (sceneId: string) => void;
  onDeleteToken?: (tokenId: string) => void;
  onDeleteMap?: (mapId: string) => void;
}) {
  const [over, setOver] = useState(false);
  const [overToken, setOverToken] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [sizing, setSizing] = useState<Sizing | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [deleting, setDeleting] = useState<Deleting | null>(null);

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
    if (locked || !hasFiles(event)) return;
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
    if (locked || !hasFiles(event)) return;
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

  return {
    over,
    overToken,
    uploading,
    uploadError,
    loadError,
    sizing,
    setSizing,
    editing,
    setEditing,
    deleting,
    setDeleting,
    editMap,
    editScene,
    editToken,
    confirmDelete,
    confirmSizing,
    onDragOver,
    onDragLeave,
    onDrop,
  };
}
