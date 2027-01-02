"use client";

import { cn } from "cn";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleDashedIcon,
  ImagesIcon,
  MapIcon,
  PlusIcon,
  ScalingIcon,
  SearchIcon,
  TagIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { type ChangeEvent, type DragEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { borderImageUrl, borderThumbUrl, tokenImageUrl } from "../api";
import { hasFiles, useFileDrag } from "../drop/file-drag";
import { AlignDialog } from "../map/align-dialog";
import type { Grid, Matrix } from "../map/grid";
import { IMAGE_TYPES, type UploadError, fetchMap, uploadMap } from "../map/upload";
import { assetName, guessTokenName } from "../rail/assets";
import { buildSyncTokenFits, collectionsChanged, uploadAndBuildTokenFits } from "../rail/asset-dialogs";
import { BorderDialog } from "../rail/border-dialog";
import { bakeToken, fetchBorderImage, resolveDefaultBorderId, setMruBorderId, uploadBorder } from "../rail/borders";
import { MAX_COLLECTION_LENGTH } from "../rail/collection-picker";
import { availableCollections } from "../rail/focus";
import { TokenDialog } from "../rail/token-dialog";
import { DEFAULT_SQUARES, SIZES } from "../rail/token-size";
import { uploadToken, uploadTokens } from "../rail/tokens";
import type { EditedTokenVariant } from "../rail/use-asset-actions";
import { type TokenFit, fromHex, toHex } from "../room/room";
import type { BorderMaskMode, BorderSummary, MapSummary, SceneSummary, TokenSummary } from "../room/types";
import { AssetDetailDialog } from "./asset-detail-dialog";
import {
  type LibraryItem,
  type LibraryKindFilter,
  type LibrarySort,
  type LibraryStatusFilter,
  autoFitTokenTransform,
  buildLibraryItems,
  bulkCollectionChanges,
  bulkDeleteSummary,
  commonTokenBorderId,
  filterLibraryItems,
  measureImage,
  rangeSelectKeys,
  resizedTokenFit,
  selectionCollections,
  unborderedTokenFit,
} from "./library";
import { useAssetSession } from "./use-asset-session";

const reloadPage = () => window.location.reload();

const times = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const mapUploadMessages: Record<UploadError, string> = {
  "too-large": "One or more maps exceed the 50 MiB limit.",
  unsupported: "Only PNG, JPEG and WebP images can be uploaded.",
  error: "Could not upload one or more maps.",
};

const tokenUploadMessages: Record<UploadError, string> = {
  "too-large": "One or more tokens exceed the 10 MiB limit.",
  unsupported: "Only PNG, JPEG and WebP images can be uploaded.",
  error: "Could not upload one or more tokens.",
};

const borderUploadMessages: Record<UploadError, string> = {
  "too-large": "One or more borders exceed the 10 MiB limit.",
  unsupported: "Only PNG, JPEG and WebP images can be uploaded.",
  error: "Could not upload one or more borders.",
};

type EditingState =
  | { kind: "scene"; id: string; image: Blob; grid: Grid; gridOverride: boolean }
  | { kind: "map"; id: string; image: Blob; grid: Grid }
  | { kind: "border"; border: BorderSummary; image: Blob }
  | {
      kind: "token";
      id: string;
      name: string;
      images: Blob[];
      squares: number;
      variants: EditedTokenVariant[];
      collections: string[];
    };

type PendingBorderUpload = {
  image: File;
  sourceImageId: Uint8Array;
  initialName: string;
};

type LoadedBorder = {
  border: BorderSummary;
  overlay: Blob;
  mask: Blob;
};

async function loadActiveBorder(borders: readonly BorderSummary[]): Promise<LoadedBorder | null> {
  const activeId = resolveDefaultBorderId(borders);
  if (!activeId) return null;
  const border = borders.find((b) => b.id === activeId);
  if (!border) return null;
  const [overlay, mask] = await Promise.all([
    fetchBorderImage(border.imageId),
    fetchBorderImage(border.maskImageId),
  ]);
  return { border, overlay, mask };
}

async function bakeAndUploadVariant(
  file: Blob,
  sourceImageId: Uint8Array,
  sourceTransform: Matrix,
  squares: number,
  loadedBorder: LoadedBorder | null,
) {
  if (!loadedBorder) {
    return {
      ok: true as const,
      variant: {
        imageId: sourceImageId,
        transform: sourceTransform,
        sourceImageId,
        sourceTransform,
        framingEdited: false as const,
      },
    };
  }
  const baked = await bakeToken(
    file,
    sourceTransform,
    loadedBorder.overlay,
    loadedBorder.mask,
    loadedBorder.border.transform,
    squares,
  );
  const bakedResult = await uploadToken(baked.image);
  if (!bakedResult.ok) {
    return { ok: false as const, error: bakedResult.error };
  }
  return {
    ok: true as const,
    variant: {
      imageId: bakedResult.id,
      transform: baked.transform,
      sourceImageId,
      sourceTransform,
      borderId: loadedBorder.border.id,
      framingEdited: false as const,
    },
  };
}

type DeleteConfirm =
  | { kind: "bulk"; items: LibraryItem[] }
  | { kind: "variant"; token: TokenSummary; variantId: string };

const KIND_TABS: { value: LibraryKindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "token", label: "Tokens" },
  { value: "map", label: "Maps" },
  { value: "scene", label: "Scenes" },
  { value: "border", label: "Borders" },
];

function kindLabel(kind: LibraryItem["kind"]): string {
  if (kind === "token") return "Token";
  if (kind === "map") return "Map";
  if (kind === "scene") return "Scene";
  return "Border";
}

function formatBulkDeleteDescription(
  items: readonly LibraryItem[],
  tokenUsage: (tokenId: string) => { placements: number; scenes: number },
): string {
  const summary = bulkDeleteSummary(items, tokenUsage);
  const parts: string[] = [];
  if (summary.tokens > 0) parts.push(times(summary.tokens, "token"));
  if (summary.maps > 0) parts.push(times(summary.maps, "map"));
  if (summary.scenes > 0) parts.push(times(summary.scenes, "scene"));
  if (summary.borders > 0) parts.push(times(summary.borders, "border"));
  const targets = parts.join(", ");
  const extras: string[] = [];
  if (summary.placements > 0) extras.push(`${times(summary.placements, "placement")}`);
  if (summary.maps > 0 && summary.affectedScenes > 0) {
    extras.push("scenes using deleted maps");
  }
  const impact = extras.length > 0 ? ` This also removes ${extras.join(" and ")}.` : "";
  return `Delete ${targets} for everyone?${impact} This can't be undone.`;
}

function BulkCollectionsPopover({
  selectedItems,
  suggestions,
  onAddTag,
  onRemoveTag,
}: {
  selectedItems: readonly LibraryItem[];
  suggestions: string[];
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const currentTags = useMemo(() => selectionCollections(selectedItems), [selectedItems]);
  const trimmed = tagInput.trim();
  const tooLong = trimmed.length > MAX_COLLECTION_LENGTH;
  const lower = trimmed.toLowerCase();
  const matchingSuggestions = suggestions.filter(
    (s) => (!lower || s.toLowerCase().includes(lower)) && !currentTags.some((t) => t.toLowerCase() === s.toLowerCase()),
  );

  const commitAdd = (raw: string) => {
    const clean = raw.trim();
    if (!clean || clean.length > MAX_COLLECTION_LENGTH) return;
    const canonical = suggestions.find((s) => s.toLowerCase() === clean.toLowerCase()) ?? clean;
    onAddTag(canonical);
    setTagInput("");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary" size="sm">
          <TagIcon />
          Collections
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 gap-3 p-3">
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium text-muted-foreground">Add collection to selected</p>
          <div className="flex gap-1.5">
            <Input
              aria-label="Add collection to selected"
              placeholder="Collection name…"
              value={tagInput}
              onChange={(event) => setTagInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitAdd(tagInput);
                }
              }}
              className="h-7 text-xs"
            />
            <Button
              type="button"
              size="xs"
              disabled={!trimmed || tooLong}
              onClick={() => commitAdd(tagInput)}
            >
              Add
            </Button>
          </div>
          {tooLong && (
            <p className="text-xs text-destructive">
              Collection names can be at most {MAX_COLLECTION_LENGTH} characters.
            </p>
          )}
          {matchingSuggestions.length > 0 && (
            <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto pt-1">
              {matchingSuggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  type="button"
                  variant="outline"
                  size="xs"
                  className="h-6 text-xs font-normal"
                  onClick={() => commitAdd(suggestion)}
                >
                  <PlusIcon />
                  {suggestion}
                </Button>
              ))}
            </div>
          )}
        </div>
        {currentTags.length > 0 && (
          <div className="flex flex-col gap-1.5 border-t border-border pt-2">
            <p className="text-xs font-medium text-muted-foreground">Remove from selected</p>
            <div className="flex flex-wrap gap-1">
              {currentTags.map((tag) => (
                <Button
                  key={tag}
                  type="button"
                  variant="secondary"
                  size="xs"
                  aria-label={`Remove collection ${tag} from selected`}
                  className="h-6 gap-1 text-xs font-normal"
                  onClick={() => onRemoveTag(tag)}
                >
                  <span>{tag}</span>
                  <XIcon />
                </Button>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function AssetManager({ reload = reloadPage }: { reload?: () => void }) {
  const session = useAssetSession(reload);
  const [kindFilter, setKindFilter] = useState<LibraryKindFilter>("all");
  const [statusFilter, setStatusFilter] = useState<LibraryStatusFilter>("all");
  const [collectionFilter, setCollectionFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<LibrarySort>("default");

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirm | null>(null);
  const [resizeOpen, setResizeOpen] = useState(false);
  const [borderOpen, setBorderOpen] = useState(false);
  const [uploadMenuOpen, setUploadMenuOpen] = useState(false);

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; alert?: boolean } | null>(null);
  const [dropZone, setDropZone] = useState<"tokens" | "maps" | "borders" | null>(null);
  const [pendingBorders, setPendingBorders] = useState<PendingBorderUpload[]>([]);
  const [borderBusy, setBorderBusy] = useState(false);
  const [borderDialogError, setBorderDialogError] = useState<string | null>(null);

  const tokenInputRef = useRef<HTMLInputElement>(null);
  const mapInputRef = useRef<HTMLInputElement>(null);
  const borderInputRef = useRef<HTMLInputElement>(null);
  const pendingMapCollections = useRef<Map<string, string[]>>(new Map());

  const items = useMemo(
    () =>
      buildLibraryItems({
        tokens: session.tokens,
        maps: session.maps,
        scenes: session.scenes,
        borders: session.borders,
        tokenUsage: session.tokenUsage,
      }),
    [session.tokens, session.maps, session.scenes, session.borders, session.tokenUsage],
  );

  const itemByKey = useMemo(() => new Map(items.map((item) => [item.key, item])), [items]);

  const collections = useMemo(
    () => availableCollections(session.tokens, session.scenes, session.maps),
    [session.tokens, session.scenes, session.maps],
  );
  const collectionNames = useMemo(() => collections.map((c) => c.name), [collections]);

  const effectiveCollection = useMemo(() => {
    if (!collectionFilter) return null;
    const lower = collectionFilter.toLowerCase();
    return collections.find((c) => c.name.toLowerCase() === lower)?.name ?? null;
  }, [collectionFilter, collections]);

  const visibleItems = useMemo(
    () =>
      filterLibraryItems(items, {
        kind: kindFilter,
        status: statusFilter,
        collection: effectiveCollection,
        query,
        sort,
      }),
    [items, kindFilter, statusFilter, effectiveCollection, query, sort],
  );

  const orderedVisibleKeys = useMemo(() => visibleItems.map((item) => item.key), [visibleItems]);

  const activeSelection = useMemo(() => {
    const next = new Set<string>();
    for (const key of selectedKeys) {
      if (itemByKey.has(key)) next.add(key);
    }
    return next;
  }, [selectedKeys, itemByKey]);

  const selectedItems = useMemo(
    () => items.filter((item) => activeSelection.has(item.key)),
    [items, activeSelection],
  );
  const selectedTokens = useMemo(
    () => selectedItems.filter((item): item is Extract<LibraryItem, { kind: "token" }> => item.kind === "token"),
    [selectedItems],
  );
  const commonBorderId = useMemo(
    () => commonTokenBorderId(selectedTokens.map((item) => item.token)),
    [selectedTokens],
  );
  const collectionableItems = useMemo(
    () => selectedItems.filter((item) => item.kind !== "border"),
    [selectedItems],
  );

  const detailItem = detailKey ? (itemByKey.get(detailKey) ?? null) : null;
  const selectionMode = activeSelection.size > 0;
  const draggingFiles = useFileDrag(!detailItem && !editing && !deleteConfirm && pendingBorders.length === 0);

  // Apply collection tags to freshly uploaded maps once MapAdded arrives over the WebSocket.
  const { maps: sessionMaps, setMapCollections: applyMapCollections } = session;
  useEffect(() => {
    if (pendingMapCollections.current.size === 0) return;
    for (const map of sessionMaps) {
      const pending = pendingMapCollections.current.get(map.id);
      if (pending) {
        pendingMapCollections.current.delete(map.id);
        applyMapCollections(map.id, pending);
      }
    }
  }, [sessionMaps, applyMapCollections]);

  useEffect(() => {
    if (!selectionMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !detailItem && !editing && !deleteConfirm) {
        setSelectedKeys(new Set());
        setAnchorKey(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionMode, detailItem, editing, deleteConfirm]);

  const toggleSelect = (key: string, shiftKey: boolean) => {
    if (shiftKey && anchorKey) {
      setSelectedKeys(rangeSelectKeys(orderedVisibleKeys, anchorKey, key, activeSelection));
    } else {
      const next = new Set(activeSelection);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setSelectedKeys(next);
    }
    setAnchorKey(key);
  };

  const handleTileClick = (item: LibraryItem, event: MouseEvent) => {
    if (selectionMode) {
      toggleSelect(item.key, event.shiftKey);
    } else {
      setDetailKey(item.key);
    }
  };

  const handleCheckboxClick = (item: LibraryItem, event: MouseEvent) => {
    event.stopPropagation();
    toggleSelect(item.key, event.shiftKey);
  };

  const uploadTokenFiles = async (files: File[]) => {
    const images = files.filter((file) => IMAGE_TYPES.includes(file.type));
    if (images.length === 0) {
      if (files.length > 0) setNotice({ text: tokenUploadMessages.unsupported, alert: true });
      return;
    }
    setNotice(null);
    let loadedBorder: LoadedBorder | null = null;
    try {
      loadedBorder = await loadActiveBorder(session.borders);
    } catch {
      setBusyMessage(null);
      setNotice({ text: "Could not load the active border.", alert: true });
      return;
    }
    let created = 0;
    let skipped = 0;
    const targetCollections = effectiveCollection ? [effectiveCollection] : [];

    for (let i = 0; i < images.length; i++) {
      const file = images[i];
      setBusyMessage(`Uploading tokens (${i + 1}/${images.length})…`);
      const result = await uploadToken(file);
      if (!result.ok) {
        setBusyMessage(null);
        setNotice({ text: tokenUploadMessages[result.error], alert: true });
        return;
      }
      if (result.hasToken) {
        skipped += 1;
        continue;
      }
      const size = await measureImage(file);
      const sourceTransform = autoFitTokenTransform(size, DEFAULT_SQUARES);
      const baked = await bakeAndUploadVariant(file, result.id, sourceTransform, DEFAULT_SQUARES, loadedBorder);
      if (!baked.ok) {
        setBusyMessage(null);
        setNotice({ text: tokenUploadMessages[baked.error], alert: true });
        return;
      }
      const estimatedName = guessTokenName(file.name);
      const name = estimatedName || assetName(file.name) || "Token";
      session.createToken({
        imageId: baked.variant.imageId,
        name,
        estimatedName,
        width: DEFAULT_SQUARES,
        height: DEFAULT_SQUARES,
        transform: baked.variant.transform,
        collections: targetCollections,
        sourceImageId: baked.variant.sourceImageId,
        sourceTransform: baked.variant.sourceTransform,
        borderId: baked.variant.borderId,
        framingEdited: baked.variant.framingEdited,
      });
      created += 1;
    }

    setBusyMessage(null);
    if (created > 0 || skipped > 0) {
      const parts: string[] = [];
      if (created > 0) parts.push(`Imported ${times(created, "token")}`);
      if (skipped > 0) parts.push(`${times(skipped, "duplicate")} skipped`);
      setNotice({ text: `${parts.join(" · ")}.` });
    }
  };

  const uploadMapFiles = async (files: File[]) => {
    const images = files.filter((file) => IMAGE_TYPES.includes(file.type));
    if (images.length === 0) {
      if (files.length > 0) setNotice({ text: mapUploadMessages.unsupported, alert: true });
      return;
    }
    setNotice(null);
    let uploaded = 0;
    for (let i = 0; i < images.length; i++) {
      const file = images[i];
      setBusyMessage(`Uploading maps (${i + 1}/${images.length})…`);
      const result = await uploadMap(file, assetName(file.name));
      if (!result.ok) {
        setBusyMessage(null);
        setNotice({ text: mapUploadMessages[result.error], alert: true });
        return;
      }
      if (effectiveCollection) {
        const hexId = toHex(result.id);
        const existing = session.maps.find((m) => m.id === hexId);
        if (existing) {
          if (!existing.collections.some((c) => c.toLowerCase() === effectiveCollection.toLowerCase())) {
            session.setMapCollections(hexId, [...existing.collections, effectiveCollection]);
          }
        } else {
          pendingMapCollections.current.set(hexId, [effectiveCollection]);
        }
      }
      uploaded += 1;
    }
    setBusyMessage(null);
    if (uploaded > 0) {
      setNotice({ text: `Imported ${times(uploaded, "map")}.` });
    }
  };

  const uploadTokenVariants = async (token: TokenSummary, files: File[]) => {
    setBusyMessage("Uploading variants…");
    setNotice(null);
    let loadedBorder: LoadedBorder | null = null;
    try {
      loadedBorder = await loadActiveBorder(session.borders);
    } catch {
      setBusyMessage(null);
      setNotice({ text: "Could not load the active border.", alert: true });
      return;
    }
    const result = await uploadTokens(files);
    if (!result.ok) {
      setBusyMessage(null);
      setNotice({ text: tokenUploadMessages[result.error], alert: true });
      return;
    }
    if (result.fresh.length === 0) {
      setBusyMessage(null);
      setNotice({ text: "All dropped images are already used by tokens." });
      return;
    }
    const variants = [];
    for (const { image, id } of result.fresh) {
      const size = await measureImage(image);
      const sourceTransform = autoFitTokenTransform(size, token.width);
      const baked = await bakeAndUploadVariant(image, id, sourceTransform, token.width, loadedBorder);
      if (!baked.ok) {
        setBusyMessage(null);
        setNotice({ text: tokenUploadMessages[baked.error], alert: true });
        return;
      }
      variants.push(baked.variant);
    }
    session.addVariants(token.id, variants);
    setBusyMessage(null);
    setNotice({ text: `Added ${times(variants.length, "variant")} to ${token.name || "token"}.` });
  };

  const uploadBorderFiles = async (files: File[]) => {
    const images = files.filter((file) => IMAGE_TYPES.includes(file.type));
    if (images.length === 0) {
      if (files.length > 0) setNotice({ text: borderUploadMessages.unsupported, alert: true });
      return;
    }
    setNotice(null);
    const queued: PendingBorderUpload[] = [];
    for (let i = 0; i < images.length; i++) {
      const file = images[i];
      setBusyMessage(`Uploading borders (${i + 1}/${images.length})…`);
      const res = await uploadBorder(file);
      if (!res.ok) {
        setBusyMessage(null);
        setNotice({ text: borderUploadMessages[res.error], alert: true });
        return;
      }
      queued.push({
        image: file,
        sourceImageId: res.id,
        initialName: guessTokenName(file.name) || assetName(file.name) || "Border",
      });
    }
    setBusyMessage(null);
    if (queued.length > 0) {
      setBorderDialogError(null);
      setPendingBorders((prev) => [...prev, ...queued]);
    }
  };

  const openBorderEditor = async (border: BorderSummary) => {
    setBusyMessage("Loading border image…");
    setNotice(null);
    try {
      const response = await fetch(borderImageUrl(border.sourceImageId));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const image = await response.blob();
      setBorderDialogError(null);
      setEditing({ kind: "border", border, image });
    } catch {
      setNotice({ text: "Could not load the border image.", alert: true });
    } finally {
      setBusyMessage(null);
    }
  };

  const confirmBorderDialog = async (result: {
    name: string;
    overlay: Blob;
    mask: Blob;
    transform: Matrix;
    sourceTransform: Matrix;
    maskMode: BorderMaskMode;
  }) => {
    setBorderBusy(true);
    setBorderDialogError(null);
    try {
      const [overlayRes, maskRes] = await Promise.all([
        uploadBorder(result.overlay),
        uploadBorder(result.mask),
      ]);
      if (!overlayRes.ok || !maskRes.ok) {
        setBorderDialogError("Could not upload the border image.");
        return;
      }
      if (editing?.kind === "border") {
        session.updateBorder({
          borderId: editing.border.id,
          name: result.name,
          imageId: overlayRes.id,
          maskImageId: maskRes.id,
          transform: result.transform,
          sourceTransform: result.sourceTransform,
          maskMode: result.maskMode,
        });
        setEditing(null);
      } else if (pendingBorders.length > 0) {
        const current = pendingBorders[0];
        session.createBorder({
          name: result.name,
          imageId: overlayRes.id,
          maskImageId: maskRes.id,
          transform: result.transform,
          sourceImageId: current.sourceImageId,
          sourceTransform: result.sourceTransform,
          maskMode: result.maskMode,
        });
        setPendingBorders((prev) => prev.slice(1));
      }
    } finally {
      setBorderBusy(false);
    }
  };

  const openTokenEditor = async (token: TokenSummary) => {
    setBusyMessage("Loading token images…");
    setNotice(null);
    try {
      const images = await Promise.all(
        token.variants.map(async (variant) => {
          const response = await fetch(tokenImageUrl(variant.sourceImageId ?? variant.imageId));
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.blob();
        }),
      );
      setEditing({
        kind: "token",
        id: token.id,
        name: token.name,
        images,
        squares: token.width,
        variants: token.variants.map((v) => ({
          id: v.id,
          imageId: v.imageId,
          transform: v.transform,
          sourceImageId: v.sourceImageId,
          sourceTransform: v.sourceTransform ?? v.transform,
          borderId: v.borderId ?? null,
        })),
        collections: token.collections,
      });
    } catch {
      setNotice({ text: "Could not load the token image.", alert: true });
    } finally {
      setBusyMessage(null);
    }
  };

  const openMapEditor = async (map: MapSummary) => {
    setBusyMessage("Loading map image…");
    setNotice(null);
    try {
      const image = await fetchMap(map.id);
      setEditing({ kind: "map", id: map.id, image, grid: map.grid });
    } catch {
      setNotice({ text: "Could not load the map image.", alert: true });
    } finally {
      setBusyMessage(null);
    }
  };

  const openSceneEditor = async (scene: SceneSummary) => {
    const grid = session.sceneGrid(scene.id);
    if (!grid) return;
    setBusyMessage("Loading map image…");
    setNotice(null);
    try {
      const image = await fetchMap(scene.mapId);
      setEditing({
        kind: "scene",
        id: scene.id,
        image,
        grid,
        gridOverride: Boolean(scene.gridOverride),
      });
    } catch {
      setNotice({ text: "Could not load the map image.", alert: true });
    } finally {
      setBusyMessage(null);
    }
  };

  const applyBulkCollectionDelta = (delta: { add?: string; remove?: string }) => {
    const { tokenUpdates, mapUpdates, sceneUpdates } = bulkCollectionChanges(selectedItems, delta);
    for (const update of tokenUpdates) session.setTokenCollections([update.id], update.collections);
    for (const update of mapUpdates) session.setMapCollections(update.id, update.collections);
    for (const update of sceneUpdates) session.setSceneCollections(update.id, update.collections);
  };

  const applyBulkResize = (squares: number) => {
    for (const item of selectedTokens) {
      session.sizeToken(item.id, resizedTokenFit(item.token, squares));
    }
    setResizeOpen(false);
  };

  const applyBulkBorder = async (border: BorderSummary | null) => {
    if (busyMessage !== null) return;
    const targets = selectedTokens.map((item) => item.token);
    setBorderOpen(false);
    if (targets.length === 0) return;

    if (session.borders.length > 0) {
      setMruBorderId(border?.id ?? null);
    }
    setNotice(null);

    if (!border) {
      for (const token of targets) {
        const fit = unborderedTokenFit(token);
        if (fit) session.sizeToken(token.id, fit);
      }
      return;
    }

    const toUpdate = targets.filter((token) => token.variants.some((v) => v.borderId !== border.id));
    if (toUpdate.length === 0) return;

    let overlay: Blob;
    let mask: Blob;
    setBusyMessage("Loading border…");
    try {
      [overlay, mask] = await Promise.all([
        fetchBorderImage(border.imageId),
        fetchBorderImage(border.maskImageId),
      ]);
    } catch {
      setBusyMessage(null);
      setNotice({ text: "Could not load the border image.", alert: true });
      return;
    }

    let updated = 0;
    try {
      for (let i = 0; i < toUpdate.length; i++) {
        const token = toUpdate[i];
        setBusyMessage(`Applying border (${i + 1}/${toUpdate.length})…`);
        const fits: TokenFit["fits"] = [];
        for (const variant of token.variants) {
          if (variant.borderId === border.id) {
            fits.push({ variantId: variant.id, transform: variant.transform });
            continue;
          }
          const sourceId = variant.sourceImageId ?? variant.imageId;
          const response = await fetch(tokenImageUrl(sourceId));
          if (!response.ok) {
            throw new Error("load-token");
          }
          const sourceBlob = await response.blob();
          const sourceTransform = variant.sourceTransform ?? variant.transform;
          const baked = await bakeToken(
            sourceBlob,
            sourceTransform,
            overlay,
            mask,
            border.transform,
            token.width,
          );
          const uploaded = await uploadToken(baked.image);
          if (!uploaded.ok) {
            setNotice({ text: tokenUploadMessages[uploaded.error], alert: true });
            return;
          }
          fits.push({
            variantId: variant.id,
            imageId: uploaded.id,
            transform: baked.transform,
            sourceTransform,
            borderId: border.id,
          });
        }
        session.sizeToken(token.id, {
          width: token.width,
          height: token.height,
          fits,
        });
        updated += 1;
      }
      if (updated > 0) {
        setNotice({ text: `Applied border to ${times(updated, "token")}.` });
      }
    } catch (err) {
      const message =
        err instanceof Error && err.message === "load-token"
          ? "Could not load one or more token images."
          : "Could not apply the border.";
      setNotice({ text: message, alert: true });
    } finally {
      setBusyMessage(null);
    }
  };

  const confirmDelete = () => {
    if (!deleteConfirm) return;
    if (deleteConfirm.kind === "variant") {
      session.removeVariant(deleteConfirm.token.id, deleteConfirm.variantId);
      setDeleteConfirm(null);
      return;
    }
    for (const item of deleteConfirm.items) {
      if (item.kind === "token") session.deleteToken(item.id);
      else if (item.kind === "map") session.deleteMap(item.id);
      else if (item.kind === "border") session.deleteBorder(item.id);
      else session.deleteScene(item.id);
    }
    setSelectedKeys(new Set());
    setAnchorKey(null);
    if (detailKey && deleteConfirm.items.some((item) => item.key === detailKey)) {
      setDetailKey(null);
    }
    setDeleteConfirm(null);
  };

  const handleFileInput = (kind: "tokens" | "maps" | "borders", event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    if (kind === "tokens") void uploadTokenFiles(files);
    else if (kind === "maps") void uploadMapFiles(files);
    else void uploadBorderFiles(files);
  };

  const directDropTarget =
    kindFilter === "token" ? "tokens" : kindFilter === "map" ? "maps" : kindFilter === "border" ? "borders" : null;

  const onPageDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    setDropZone(null);
    const files = Array.from(event.dataTransfer.files);
    if (directDropTarget === "tokens") void uploadTokenFiles(files);
    else if (directDropTarget === "maps") void uploadMapFiles(files);
    else if (directDropTarget === "borders") void uploadBorderFiles(files);
  };

  const counts = useMemo(
    () => ({
      all: items.length,
      token: session.tokens.length,
      map: session.maps.length,
      scene: session.scenes.length,
      border: session.borders.length,
    }),
    [items.length, session.tokens.length, session.maps.length, session.scenes.length, session.borders.length],
  );

  const hasActiveFilters =
    kindFilter !== "all" || statusFilter !== "all" || effectiveCollection !== null || query.trim().length > 0;

  return (
    <div
      className="min-h-screen bg-background text-foreground"
      onDragOver={(event) => {
        if (directDropTarget && hasFiles(event)) event.preventDefault();
      }}
      onDrop={onPageDrop}
    >
      <header className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link href="/" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <ArrowLeftIcon />
              Table
            </Link>
            <h1 className="text-base font-semibold tracking-tight">Asset Library</h1>
          </div>

          <div className="relative min-w-56 flex-1 sm:max-w-sm">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search assets"
              placeholder="Search name, collection, or type…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pr-8 pl-8"
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Clear search"
                className="absolute top-1/2 right-1.5 -translate-y-1/2"
                onClick={() => setQuery("")}
              >
                <XIcon />
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={tokenInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => handleFileInput("tokens", event)}
            />
            <input
              ref={mapInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => handleFileInput("maps", event)}
            />
            <input
              ref={borderInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => handleFileInput("borders", event)}
            />
            <div className="inline-flex items-center">
              <Button
                type="button"
                size="sm"
                className="rounded-r-none"
                onClick={() => tokenInputRef.current?.click()}
              >
                <UploadIcon />
                Upload tokens
              </Button>
              <Popover open={uploadMenuOpen} onOpenChange={setUploadMenuOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    aria-label="More upload options"
                    className="rounded-l-none border-l border-primary-foreground/20 px-2"
                  >
                    <ChevronDownIcon />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-44 p-1">
                  <div className="flex flex-col gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start"
                      onClick={() => {
                        setUploadMenuOpen(false);
                        tokenInputRef.current?.click();
                      }}
                    >
                      <ImagesIcon />
                      Upload tokens
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start"
                      onClick={() => {
                        setUploadMenuOpen(false);
                        mapInputRef.current?.click();
                      }}
                    >
                      <MapIcon />
                      Upload maps
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start"
                      onClick={() => {
                        setUploadMenuOpen(false);
                        borderInputRef.current?.click();
                      }}
                    >
                      <CircleDashedIcon />
                      Upload borders
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>

        {selectionMode && (
          <div
            role="region"
            aria-label="Selection actions"
            className="border-t border-border bg-secondary/60"
          >
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Clear selection"
                  onClick={() => {
                    setSelectedKeys(new Set());
                    setAnchorKey(null);
                  }}
                >
                  <XIcon />
                </Button>
                <span className="text-sm font-medium tabular-nums">{activeSelection.size} selected</span>
                {orderedVisibleKeys.some((key) => !activeSelection.has(key)) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setSelectedKeys(new Set([...activeSelection, ...orderedVisibleKeys]))}
                  >
                    Select all ({orderedVisibleKeys.length})
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {collectionableItems.length > 0 && (
                  <BulkCollectionsPopover
                    selectedItems={collectionableItems}
                    suggestions={collectionNames}
                    onAddTag={(tag) => applyBulkCollectionDelta({ add: tag })}
                    onRemoveTag={(tag) => applyBulkCollectionDelta({ remove: tag })}
                  />
                )}
                {selectedTokens.length > 0 && (
                  <>
                    <Popover open={resizeOpen} onOpenChange={setResizeOpen}>
                      <PopoverTrigger asChild>
                        <Button type="button" variant="secondary" size="sm">
                          <ScalingIcon />
                          Resize ({selectedTokens.length})
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-44 gap-1 p-1.5">
                        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Set token size</p>
                        {SIZES.map((size) => (
                          <Button
                            key={size.label}
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start font-normal"
                            onClick={() => applyBulkResize(size.squares)}
                          >
                            {size.label}
                          </Button>
                        ))}
                      </PopoverContent>
                    </Popover>
                    <Popover open={borderOpen} onOpenChange={setBorderOpen}>
                      <PopoverTrigger asChild>
                        <Button type="button" variant="secondary" size="sm" disabled={busyMessage !== null}>
                          <CircleDashedIcon />
                          Border ({selectedTokens.length})
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-56 gap-1 p-1.5">
                        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Set token border</p>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start font-normal"
                          onClick={() => void applyBulkBorder(null)}
                        >
                          <span className="truncate">None</span>
                          {commonBorderId === null && <CheckIcon className="ml-auto size-3.5 text-muted-foreground" />}
                        </Button>
                        {session.borders.map((border) => (
                          <Button
                            key={border.id}
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start gap-2 font-normal"
                            onClick={() => void applyBulkBorder(border)}
                          >
                            <Image
                              src={borderThumbUrl(border.imageId)}
                              alt=""
                              width={20}
                              height={20}
                              unoptimized
                              className="size-5 shrink-0 rounded-xs object-contain"
                            />
                            <span className="truncate">{border.name || "Untitled border"}</span>
                            {commonBorderId === border.id && (
                              <CheckIcon className="ml-auto size-3.5 text-muted-foreground" />
                            )}
                          </Button>
                        ))}
                        {session.borders.length === 0 && (
                          <p className="px-2 py-1 text-xs text-muted-foreground">No borders uploaded yet.</p>
                        )}
                      </PopoverContent>
                    </Popover>
                  </>
                )}
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => setDeleteConfirm({ kind: "bulk", items: selectedItems })}
                >
                  <Trash2Icon />
                  Delete
                </Button>
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4">
        {session.status === "reconnecting" && (
          <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Reconnecting to room…
          </p>
        )}
        {session.status === "idle" && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-md bg-destructive/15 px-3 py-2 text-sm text-destructive"
          >
            <span>Disconnected due to inactivity.</span>
            <Button type="button" size="xs" variant="outline" onClick={reload}>
              Reload
            </Button>
          </div>
        )}
        {session.outdated && (
          <p role="alert" className="rounded-md bg-destructive/15 px-3 py-2 text-sm text-destructive">
            This page is out of date. Refresh to update it.
          </p>
        )}
        {busyMessage && (
          <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            {busyMessage}
          </p>
        )}
        {notice && (
          <div
            role={notice.alert ? "alert" : "status"}
            className={cn(
              "flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm",
              notice.alert ? "bg-destructive/15 text-destructive" : "bg-secondary text-secondary-foreground",
            )}
          >
            <span>{notice.text}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Dismiss message"
              onClick={() => setNotice(null)}
            >
              <XIcon />
            </Button>
          </div>
        )}

        <section aria-label="Filters" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label="Asset type" className="flex flex-wrap items-center gap-1">
              {KIND_TABS.map((tab) => (
                <Button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={kindFilter === tab.value}
                  variant={kindFilter === tab.value ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => setKindFilter(tab.value)}
                >
                  <span>{tab.label}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{counts[tab.value]}</span>
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={statusFilter === "untagged" ? "secondary" : "outline"}
                size="xs"
                aria-pressed={statusFilter === "untagged"}
                onClick={() => setStatusFilter(statusFilter === "untagged" ? "all" : "untagged")}
              >
                Untagged
              </Button>
              <Button
                type="button"
                variant={statusFilter === "unused" ? "secondary" : "outline"}
                size="xs"
                aria-pressed={statusFilter === "unused"}
                onClick={() => setStatusFilter(statusFilter === "unused" ? "all" : "unused")}
              >
                Unused
              </Button>
              <Select value={sort} onValueChange={(value) => setSort(value as LibrarySort)}>
                <SelectTrigger size="sm" aria-label="Sort assets" className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Default order</SelectItem>
                  <SelectItem value="name-asc">Name A–Z</SelectItem>
                  <SelectItem value="name-desc">Name Z–A</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {collections.length > 0 && (
            <div aria-label="Collections filter" className="flex flex-wrap items-center gap-1.5">
              {collections.map((collection) => {
                const active = effectiveCollection?.toLowerCase() === collection.name.toLowerCase();
                return (
                  <Button
                    key={collection.name}
                    type="button"
                    variant={active ? "secondary" : "outline"}
                    size="xs"
                    aria-pressed={active}
                    onClick={() => setCollectionFilter(active ? null : collection.name)}
                  >
                    <span>{collection.name}</span>
                    <span className="text-muted-foreground tabular-nums">{collection.count}</span>
                  </Button>
                );
              })}
            </div>
          )}
        </section>

        {visibleItems.length > 0 ? (
          <ul
            aria-label="Asset gallery"
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
          >
            {visibleItems.map((item) => {
              const selected = activeSelection.has(item.key);
              const visibleTags = item.collections.slice(0, 2);
              const extraTags = item.collections.length - visibleTags.length;

              return (
                <li
                  key={item.key}
                  aria-label={item.name}
                  className={cn(
                    "group relative flex flex-col overflow-hidden rounded-lg border bg-card transition-colors",
                    selected
                      ? "border-primary ring-2 ring-primary/60"
                      : "border-border hover:border-foreground/30",
                  )}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    aria-label={`Select ${item.name}`}
                    onClick={(event) => handleCheckboxClick(item, event)}
                    className={cn(
                      "absolute top-2 left-2 z-10 flex size-6 items-center justify-center rounded-full border transition-opacity",
                      selected
                        ? "border-primary bg-primary text-primary-foreground opacity-100"
                        : selectionMode
                          ? "border-white/70 bg-black/50 text-white opacity-100 hover:border-white"
                          : "border-white/70 bg-black/50 text-white opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:border-white",
                    )}
                  >
                    {selected && <CheckIcon className="size-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={(event) => handleTileClick(item, event)}
                    className="flex flex-1 flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="relative aspect-square w-full overflow-hidden bg-muted/40">
                      <Image
                        src={item.thumbUrl}
                        alt=""
                        width={256}
                        height={256}
                        unoptimized
                        draggable={false}
                        className={cn(
                          "size-full",
                          item.kind === "token" || item.kind === "border" ? "object-contain p-2" : "object-cover",
                        )}
                      />
                      <span className="absolute right-2 bottom-2 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground backdrop-blur-xs">
                        {kindLabel(item.kind)}
                      </span>
                    </div>

                    <div className="flex flex-1 flex-col gap-1 p-2.5">
                      <p className="truncate text-sm font-medium leading-tight">{item.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>
                      {visibleTags.length > 0 && (
                        <div className="mt-auto flex flex-wrap gap-1 pt-1">
                          {visibleTags.map((tag) => (
                            <span
                              key={tag}
                              className="max-w-full truncate rounded bg-secondary px-1.5 py-0.5 text-[10px] text-secondary-foreground"
                            >
                              {tag}
                            </span>
                          ))}
                          {extraTags > 0 && (
                            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              +{extraTags}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {items.length === 0
                ? "No assets yet. Upload tokens or maps, or drop image files anywhere on this page."
                : "No assets match the current filters."}
            </p>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setKindFilter("all");
                  setStatusFilter("all");
                  setCollectionFilter(null);
                  setQuery("");
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </main>

      {draggingFiles && (
        <div
          aria-label="Drop images to upload"
          className="fixed inset-0 z-40 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm"
        >
          {directDropTarget ? (
            <div className="flex h-64 w-full max-w-xl flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-card p-6 text-center">
              {directDropTarget === "tokens" ? (
                <ImagesIcon className="size-8" />
              ) : directDropTarget === "maps" ? (
                <MapIcon className="size-8" />
              ) : (
                <CircleDashedIcon className="size-8" />
              )}
              <p className="text-base font-medium">
                {directDropTarget === "tokens"
                  ? "Drop images to import as tokens"
                  : directDropTarget === "maps"
                    ? "Drop images to import as maps"
                    : "Drop images to import as borders"}
              </p>
            </div>
          ) : (
            <div className="grid w-full max-w-3xl grid-cols-1 gap-4 sm:grid-cols-3">
              <div
                onDragOver={(event) => {
                  if (hasFiles(event)) {
                    event.preventDefault();
                    setDropZone("tokens");
                  }
                }}
                onDragLeave={() => setDropZone((z) => (z === "tokens" ? null : z))}
                onDrop={(event) => {
                  if (!hasFiles(event)) return;
                  event.preventDefault();
                  setDropZone(null);
                  void uploadTokenFiles(Array.from(event.dataTransfer.files));
                }}
                className={cn(
                  "flex h-56 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-card p-6 text-center transition-colors",
                  dropZone === "tokens" ? "border-primary bg-primary/10" : "border-border",
                )}
              >
                <ImagesIcon className="size-8" />
                <p className="text-base font-medium">Drop as tokens</p>
                <p className="text-xs text-muted-foreground">Auto-fitted 1×1 with guessed names</p>
              </div>
              <div
                onDragOver={(event) => {
                  if (hasFiles(event)) {
                    event.preventDefault();
                    setDropZone("maps");
                  }
                }}
                onDragLeave={() => setDropZone((z) => (z === "maps" ? null : z))}
                onDrop={(event) => {
                  if (!hasFiles(event)) return;
                  event.preventDefault();
                  setDropZone(null);
                  void uploadMapFiles(Array.from(event.dataTransfer.files));
                }}
                className={cn(
                  "flex h-56 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-card p-6 text-center transition-colors",
                  dropZone === "maps" ? "border-primary bg-primary/10" : "border-border",
                )}
              >
                <MapIcon className="size-8" />
                <p className="text-base font-medium">Drop as maps</p>
                <p className="text-xs text-muted-foreground">Stored in your map library</p>
              </div>
              <div
                onDragOver={(event) => {
                  if (hasFiles(event)) {
                    event.preventDefault();
                    setDropZone("borders");
                  }
                }}
                onDragLeave={() => setDropZone((z) => (z === "borders" ? null : z))}
                onDrop={(event) => {
                  if (!hasFiles(event)) return;
                  event.preventDefault();
                  setDropZone(null);
                  void uploadBorderFiles(Array.from(event.dataTransfer.files));
                }}
                className={cn(
                  "flex h-56 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-card p-6 text-center transition-colors",
                  dropZone === "borders" ? "border-primary bg-primary/10" : "border-border",
                )}
              >
                <CircleDashedIcon className="size-8" />
                <p className="text-base font-medium">Drop as borders</p>
                <p className="text-xs text-muted-foreground">Align &amp; mask token frames</p>
              </div>
            </div>
          )}
        </div>
      )}

      <AssetDetailDialog
        item={detailItem}
        suggestions={collectionNames}
        busy={busyMessage !== null}
        tokenUsage={session.tokenUsage}
        sceneGrid={session.sceneGrid}
        onClose={() => setDetailKey(null)}
        onRenameToken={(tokenId, name) => session.renameToken(tokenId, name)}
        onSetTokenCollections={(tokenId, next) => session.setTokenCollections([tokenId], next)}
        onSetMapCollections={(mapId, next) => session.setMapCollections(mapId, next)}
        onSetSceneCollections={(sceneId, next) => session.setSceneCollections(sceneId, next)}
        onEditToken={(token) => void openTokenEditor(token)}
        onEditMap={(map) => void openMapEditor(map)}
        onEditScene={(scene) => void openSceneEditor(scene)}
        onEditBorder={(border) => void openBorderEditor(border)}
        onCreateSceneFromMap={(map) => {
          session.createScene(fromHex(map.id), null, false, map.name || "Untitled scene");
          setNotice({ text: `Created scene from ${map.name || "map"}.` });
        }}
        onUploadVariants={(token, files) => void uploadTokenVariants(token, files)}
        onRemoveVariant={(token, variantId) => setDeleteConfirm({ kind: "variant", token, variantId })}
        onDeleteItem={(item) => setDeleteConfirm({ kind: "bulk", items: [item] })}
      />

      {(editing?.kind === "scene" || editing?.kind === "map") && (
        <AlignDialog
          images={[editing.image]}
          grid={editing.grid}
          onReset={
            editing.kind === "scene" && editing.gridOverride
              ? () => {
                  const sceneId = editing.id;
                  setEditing(null);
                  session.resetSceneGrid(sceneId);
                }
              : undefined
          }
          onConfirm={(aligned) => {
            const current = editing;
            setEditing(null);
            const grid = aligned[0]?.grid;
            if (!grid) return;
            if (current.kind === "map") session.setMapGrid(current.id, grid);
            else session.setSceneGrid(current.id, grid);
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      {editing?.kind === "token" && (
        <TokenDialog
          images={editing.images}
          fits={{ squares: editing.squares, transforms: editing.variants.map((v) => v.sourceTransform) }}
          initialBorderIds={editing.variants.map((v) => v.borderId)}
          initialNames={[editing.name]}
          initialCollections={editing.collections}
          suggestions={collectionNames}
          borders={session.borders}
          onCreateBorder={session.createBorder}
          onConfirm={(sized, nextCollections, nextNames) => {
            const current = editing;
            setEditing(null);
            const squares = sized[0]?.squares;
            const applyTokenUpdates = (fits?: TokenFit["fits"]) => {
              if (squares !== undefined && fits) {
                session.sizeToken(current.id, { width: squares, height: squares, fits });
              }
              const nextName = (nextNames[0] ?? "").trim();
              if (nextName && nextName !== current.name) {
                session.renameToken(current.id, nextName);
              }
              if (collectionsChanged(current.collections, nextCollections)) {
                session.setTokenCollections([current.id], nextCollections);
              }
            };
            if (squares === undefined || !sized.some((item) => item.baked !== undefined)) {
              applyTokenUpdates(
                squares !== undefined ? buildSyncTokenFits(sized, current.images, current.variants) : undefined,
              );
              return;
            }
            void (async () => {
              setBusyMessage("Uploading token…");
              setNotice(null);
              try {
                const res = await uploadAndBuildTokenFits(sized, current.images, current.variants);
                if (!res.ok) {
                  setNotice({ text: res.error, alert: true });
                  return;
                }
                applyTokenUpdates(res.fits);
              } finally {
                setBusyMessage(null);
              }
            })();
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      {editing?.kind === "border" ? (
        <BorderDialog
          image={editing.image}
          editing
          initialName={editing.border.name}
          initialTransform={editing.border.sourceTransform}
          initialMaskMode={editing.border.maskMode}
          busy={borderBusy}
          error={borderDialogError}
          onConfirm={confirmBorderDialog}
          onCancel={() => {
            if (!borderBusy) {
              setEditing(null);
              setBorderDialogError(null);
            }
          }}
        />
      ) : (
        pendingBorders.length > 0 && (
          <BorderDialog
            key={`${pendingBorders[0].image.name}-${pendingBorders.length}`}
            image={pendingBorders[0].image}
            initialName={pendingBorders[0].initialName}
            busy={borderBusy}
            error={borderDialogError}
            onConfirm={confirmBorderDialog}
            onCancel={() => {
              if (!borderBusy) {
                setPendingBorders((prev) => prev.slice(1));
                setBorderDialogError(null);
              }
            }}
          />
        )
      )}

      {deleteConfirm && (
        <Dialog open onOpenChange={(open) => !open && setDeleteConfirm(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {deleteConfirm.kind === "variant"
                  ? `Remove variant from ${deleteConfirm.token.name || "Untitled token"}?`
                  : deleteConfirm.items.length === 1
                    ? `Delete ${deleteConfirm.items[0].name}?`
                    : `Delete ${deleteConfirm.items.length} selected assets?`}
              </DialogTitle>
              <DialogDescription>
                {deleteConfirm.kind === "variant"
                  ? "This removes the variant and its placements for everyone, and can't be undone."
                  : formatBulkDeleteDescription(deleteConfirm.items, session.tokenUsage)}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDeleteConfirm(null)}>
                Cancel
              </Button>
              <Button type="button" variant="destructive" onClick={confirmDelete}>
                {deleteConfirm.kind === "variant" ? "Remove" : "Delete"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
