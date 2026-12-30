import { borderThumbUrl, mapThumbUrl, tokenThumbUrl } from "../api";
import { type Size, fit } from "../map/camera";
import { IDENTITY, type Matrix, multiply } from "../map/grid";
import { searchAssets } from "../rail/search";
import { DEFAULT_SQUARES, fittedTransform, footprintRect, sizeLabel } from "../rail/token-size";
import { fromHex } from "../room/room";
import type { BorderSummary, MapSummary, SceneSummary, TokenFit, TokenSummary, TokenUsage } from "../room/types";

export type LibraryKindFilter = "all" | "token" | "map" | "scene" | "border";
export type LibraryStatusFilter = "all" | "untagged" | "unused";
export type LibrarySort = "default" | "name-asc" | "name-desc";

export type LibraryItem =
  | {
      key: string;
      kind: "token";
      id: string;
      name: string;
      thumbId: string;
      thumbUrl: string;
      collections: string[];
      subtitle: string;
      unused: boolean;
      token: TokenSummary;
    }
  | {
      key: string;
      kind: "map";
      id: string;
      name: string;
      thumbId: string;
      thumbUrl: string;
      collections: string[];
      subtitle: string;
      unused: boolean;
      sceneCount: number;
      map: MapSummary;
    }
  | {
      key: string;
      kind: "scene";
      id: string;
      name: string;
      thumbId: string;
      thumbUrl: string;
      collections: string[];
      subtitle: string;
      unused: boolean;
      scene: SceneSummary;
    }
  | {
      key: string;
      kind: "border";
      id: string;
      name: string;
      thumbId: string;
      thumbUrl: string;
      collections: string[];
      subtitle: string;
      unused: boolean;
      border: BorderSummary;
    };

export const itemKey = (kind: LibraryItem["kind"], id: string) => `${kind}:${id}`;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Builds the unified gallery item list for tokens, maps, scenes, and borders. */
export function buildLibraryItems({
  tokens,
  maps,
  scenes,
  borders = [],
  tokenUsage,
}: {
  tokens: readonly TokenSummary[];
  maps: readonly MapSummary[];
  scenes: readonly SceneSummary[];
  borders?: readonly BorderSummary[];
  tokenUsage: (tokenId: string) => TokenUsage;
}): LibraryItem[] {
  const scenesByMap = new Map<string, number>();
  for (const scene of scenes) {
    scenesByMap.set(scene.mapId, (scenesByMap.get(scene.mapId) ?? 0) + 1);
  }

  const tokenItems: LibraryItem[] = tokens.map((token) => {
    const usage = tokenUsage(token.id);
    const size = sizeLabel(token.width, token.height);
    const variants = token.variants.length > 1 ? ` · ${plural(token.variants.length, "variant")}` : "";
    const thumbId = token.variants[0]?.imageId ?? "";
    return {
      key: itemKey("token", token.id),
      kind: "token",
      id: token.id,
      name: token.name || "Untitled token",
      thumbId,
      thumbUrl: tokenThumbUrl(thumbId),
      collections: token.collections,
      subtitle: `${size}${variants}`,
      unused: usage.placements === 0,
      token,
    };
  });

  const mapItems: LibraryItem[] = maps.map((map) => {
    const sceneCount = scenesByMap.get(map.id) ?? 0;
    return {
      key: itemKey("map", map.id),
      kind: "map",
      id: map.id,
      name: map.name || "Untitled map",
      thumbId: map.id,
      thumbUrl: mapThumbUrl(map.id),
      collections: map.collections,
      subtitle: sceneCount === 0 ? "No scenes" : plural(sceneCount, "scene"),
      unused: sceneCount === 0,
      sceneCount,
      map,
    };
  });

  const sceneItems: LibraryItem[] = scenes.map((scene) => {
    const placedCount = scene.placedCount ?? 0;
    return {
      key: itemKey("scene", scene.id),
      kind: "scene",
      id: scene.id,
      name: scene.name || "Untitled scene",
      thumbId: scene.mapId,
      thumbUrl: mapThumbUrl(scene.mapId),
      collections: scene.collections,
      subtitle: placedCount === 0 ? "Empty" : plural(placedCount, "token"),
      unused: placedCount === 0,
      scene,
    };
  });

  const borderItems: LibraryItem[] = borders.map((border) => ({
    key: itemKey("border", border.id),
    kind: "border",
    id: border.id,
    name: border.name || "Untitled border",
    thumbId: border.imageId,
    thumbUrl: borderThumbUrl(border.imageId),
    collections: [],
    subtitle: border.maskMode === "circle" ? "Circle mask" : "Auto mask",
    unused: false,
    border,
  }));

  return [...tokenItems, ...mapItems, ...sceneItems, ...borderItems];
}

/** Filters and sorts library items by type, status, collection, query, and sort order. */
export function filterLibraryItems(
  items: readonly LibraryItem[],
  {
    kind = "all",
    status = "all",
    collection = null,
    query = "",
    sort = "default",
  }: {
    kind?: LibraryKindFilter;
    status?: LibraryStatusFilter;
    collection?: string | null;
    query?: string;
    sort?: LibrarySort;
  },
): LibraryItem[] {
  const collectionLower = collection?.trim().toLowerCase() ?? "";
  let filtered = items.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (status === "untagged" && item.collections.length > 0) return false;
    if (status === "unused" && !item.unused) return false;
    if (collectionLower && !item.collections.some((c) => c.trim().toLowerCase() === collectionLower)) {
      return false;
    }
    return true;
  });

  const trimmed = query.trim();
  if (trimmed) {
    const matched = searchAssets(filtered, trimmed);
    const byKey = new Map(filtered.map((item) => [item.key, item]));
    filtered = matched.flatMap((entry) => {
      const found = byKey.get(itemKey(entry.kind, entry.id));
      return found ? [found] : [];
    });
  }

  if (sort === "name-asc") {
    filtered = [...filtered].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  } else if (sort === "name-desc") {
    filtered = [...filtered].sort((a, b) => b.name.localeCompare(a.name, undefined, { sensitivity: "base" }));
  }
  return filtered;
}

/** Returns sorted unique collection tags present across the given items. */
export function selectionCollections(items: readonly LibraryItem[]): string[] {
  const unique = new Map<string, string>();
  for (const item of items) {
    for (const raw of item.collections) {
      const clean = raw.trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!unique.has(lower)) unique.set(lower, clean);
    }
  }
  return Array.from(unique.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
}

export type CollectionDelta = {
  tokenUpdates: { id: string; collections: string[] }[];
  mapUpdates: { id: string; collections: string[] }[];
  sceneUpdates: { id: string; collections: string[] }[];
};

function mergeCollectionTag(existing: readonly string[], add: string | null, remove: string | null): string[] | null {
  let next = [...existing];
  let changed = false;
  if (add) {
    const clean = add.trim();
    const lower = clean.toLowerCase();
    if (clean && !next.some((c) => c.trim().toLowerCase() === lower)) {
      next.push(clean);
      changed = true;
    }
  }
  if (remove) {
    const lower = remove.trim().toLowerCase();
    const filtered = next.filter((c) => c.trim().toLowerCase() !== lower);
    if (filtered.length !== next.length) {
      next = filtered;
      changed = true;
    }
  }
  return changed ? next : null;
}

/** Computes non-destructive per-item collection updates for adding or removing a single tag. */
export function bulkCollectionChanges(
  items: readonly LibraryItem[],
  delta: { add?: string | null; remove?: string | null },
): CollectionDelta {
  const add = delta.add ?? null;
  const remove = delta.remove ?? null;
  const tokenUpdates: { id: string; collections: string[] }[] = [];
  const mapUpdates: { id: string; collections: string[] }[] = [];
  const sceneUpdates: { id: string; collections: string[] }[] = [];

  for (const item of items) {
    if (item.kind === "border") continue;
    const next = mergeCollectionTag(item.collections, add, remove);
    if (!next) continue;
    if (item.kind === "token") tokenUpdates.push({ id: item.id, collections: next });
    else if (item.kind === "map") mapUpdates.push({ id: item.id, collections: next });
    else sceneUpdates.push({ id: item.id, collections: next });
  }
  return { tokenUpdates, mapUpdates, sceneUpdates };
}

/** Scales existing variant transforms when resizing a token so image framing stays intact. */
export function resizedTokenFit(token: TokenSummary, squares: number): TokenFit {
  const scaleX = token.width > 0 ? token.width / squares : 1;
  const scaleY = token.height > 0 ? token.height / squares : 1;
  const scale: Matrix = [scaleX, 0, 0, 0, scaleY, 0, 0, 0, 1];
  return {
    width: squares,
    height: squares,
    fits: token.variants.map((variant) => ({
      variantId: variant.id,
      transform: multiply(variant.transform, scale),
      ...(variant.sourceTransform !== undefined
        ? { sourceTransform: multiply(variant.sourceTransform, scale) }
        : {}),
    })),
  };
}

/**
 * Returns the shared border ID if every variant across `tokens` uses the same
 * border (`null` when none are bordered), or `undefined` if empty or mixed.
 */
export function commonTokenBorderId(tokens: readonly TokenSummary[]): string | null | undefined {
  if (tokens.length === 0) return undefined;
  let common: string | null | undefined;
  for (const token of tokens) {
    for (const variant of token.variants) {
      const current = variant.borderId || null;
      if (common === undefined) common = current;
      else if (common !== current) return undefined;
    }
  }
  return common;
}

/** Builds a TokenFit that strips borders from all bordered variants of `token`, or null if none have one. */
export function unborderedTokenFit(token: TokenSummary): TokenFit | null {
  if (!token.variants.some((variant) => Boolean(variant.borderId))) return null;
  return {
    width: token.width,
    height: token.height,
    fits: token.variants.map((variant) => {
      if (!variant.borderId) {
        return { variantId: variant.id, transform: variant.transform };
      }
      const sourceTransform = variant.sourceTransform ?? variant.transform;
      return {
        variantId: variant.id,
        imageId: fromHex(variant.sourceImageId ?? variant.imageId),
        transform: sourceTransform,
        sourceTransform,
        borderId: null,
      };
    }),
  };
}

export type DeleteSummary = {
  tokens: number;
  maps: number;
  scenes: number;
  borders: number;
  placements: number;
  affectedScenes: number;
};

/** Summarizes the impact of deleting the selected items for confirmation copy. */
export function bulkDeleteSummary(
  items: readonly LibraryItem[],
  tokenUsage: (tokenId: string) => TokenUsage,
): DeleteSummary {
  let tokens = 0;
  let maps = 0;
  let scenes = 0;
  let borders = 0;
  let placements = 0;
  let affectedScenes = 0;
  const selectedSceneIds = new Set(items.filter((i) => i.kind === "scene").map((i) => i.id));

  for (const item of items) {
    if (item.kind === "token") {
      tokens += 1;
      const usage = tokenUsage(item.id);
      placements += usage.placements;
      affectedScenes += usage.scenes;
    } else if (item.kind === "map") {
      maps += 1;
      affectedScenes += item.sceneCount;
    } else if (item.kind === "border") {
      borders += 1;
    } else {
      scenes += 1;
      if (!selectedSceneIds.has(item.id)) continue;
      placements += item.scene.placedCount ?? 0;
    }
  }
  return { tokens, maps, scenes, borders, placements, affectedScenes };
}

/** Selects the contiguous range between anchorKey and targetKey within orderedKeys. */
export function rangeSelectKeys(
  orderedKeys: readonly string[],
  anchorKey: string | null,
  targetKey: string,
  existing: ReadonlySet<string>,
): Set<string> {
  const next = new Set(existing);
  const targetIndex = orderedKeys.indexOf(targetKey);
  if (targetIndex === -1) return next;
  const anchorIndex = anchorKey ? orderedKeys.indexOf(anchorKey) : -1;
  if (anchorIndex === -1) {
    next.add(targetKey);
    return next;
  }
  const [from, to] = anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex];
  for (let i = from; i <= to; i++) {
    next.add(orderedKeys[i]);
  }
  return next;
}

/** Computes a transform that fits an image of `size` inside a `squares × squares` footprint. */
export function autoFitTokenTransform(size: Size | null, squares: number = DEFAULT_SQUARES): Matrix {
  if (!size || !(size.width > 0) || !(size.height > 0)) return IDENTITY;
  const area = footprintRect(squares);
  const fitted = fit(size, area);
  return fittedTransform({ ...fitted, x: fitted.x + area.x, y: fitted.y + area.y }, squares);
}

/** Measures the pixel dimensions of an image blob in the browser, or null if unsupported. */
export async function measureImage(blob: Blob): Promise<Size | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size.width > 0 && size.height > 0 ? size : null;
    } catch {
      return null;
    }
  }
  if (typeof Image === "undefined" || typeof URL.createObjectURL !== "function") return null;
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(
          img.naturalWidth > 0 && img.naturalHeight > 0
            ? { width: img.naturalWidth, height: img.naturalHeight }
            : null,
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    } catch {
      resolve(null);
    }
  });
}
