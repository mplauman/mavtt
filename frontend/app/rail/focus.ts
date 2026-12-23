import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";

export const FOCUS_KEY = "mavtt:rail-focus";

export type RailFocus =
  | { kind: "all" }
  | { kind: "in-scene" }
  | { kind: "collection"; name: string };

export const DEFAULT_FOCUS: RailFocus = { kind: "all" };

export type CollectionCount = {
  name: string;
  count: number;
};

export function loadFocus(storage: Storage = localStorage): RailFocus {
  try {
    const raw = storage.getItem(FOCUS_KEY);
    if (!raw) return DEFAULT_FOCUS;
    const saved: unknown = JSON.parse(raw);
    if (typeof saved !== "object" || saved === null) return DEFAULT_FOCUS;
    const { kind, name } = saved as Record<string, unknown>;
    if (kind === "all") return { kind: "all" };
    if (kind === "in-scene") return { kind: "in-scene" };
    if (kind === "collection" && typeof name === "string" && name.trim().length > 0) {
      return { kind: "collection", name: name.trim() };
    }
    return DEFAULT_FOCUS;
  } catch {
    return DEFAULT_FOCUS;
  }
}

export function saveFocus(focus: RailFocus, storage: Storage = localStorage): void {
  try {
    storage.setItem(FOCUS_KEY, JSON.stringify(focus));
  } catch {
  }
}

export function availableCollections(
  tokens: readonly TokenSummary[],
  scenes: readonly SceneSummary[] = [],
  maps: readonly MapSummary[] = [],
): CollectionCount[] {
  const counts = new Map<string, CollectionCount>();
  for (const asset of [...tokens, ...scenes, ...maps]) {
    const seen = new Set<string>();
    for (const raw of asset.collections) {
      const name = raw.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const existing = counts.get(key);
      if (existing) existing.count += 1;
      else counts.set(key, { name, count: 1 });
    }
  }
  return Array.from(counts.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

export function resolveFocus(
  focus: RailFocus,
  tokens: readonly TokenSummary[],
  scenes: readonly SceneSummary[] = [],
  maps: readonly MapSummary[] = [],
): RailFocus {
  if (focus.kind !== "collection") return focus;
  const target = focus.name.toLowerCase();
  const match = availableCollections(tokens, scenes, maps).find((c) => c.name.toLowerCase() === target);
  return match ? { kind: "collection", name: match.name } : DEFAULT_FOCUS;
}

export function filterTokens(
  tokens: readonly TokenSummary[],
  focus: RailFocus,
  inSceneTokenIds: ReadonlySet<string>,
  scenes: readonly SceneSummary[] = [],
  maps: readonly MapSummary[] = [],
): TokenSummary[] {
  const effective = resolveFocus(focus, tokens, scenes, maps);
  if (effective.kind === "all") return [...tokens];
  if (effective.kind === "in-scene") return tokens.filter((t) => inSceneTokenIds.has(t.id));
  const target = effective.name.toLowerCase();
  return tokens.filter((t) => t.collections.some((c) => c.trim().toLowerCase() === target));
}

export function filterByCollection<T extends { collections: readonly string[] }>(
  items: readonly T[],
  focus: RailFocus,
): T[] {
  if (focus.kind !== "collection") return [...items];
  const target = focus.name.toLowerCase();
  return items.filter((item) => item.collections.some((c) => c.trim().toLowerCase() === target));
}

export function focusLabel(focus: RailFocus): string {
  if (focus.kind === "all") return "All";
  if (focus.kind === "in-scene") return "In Scene";
  return focus.name;
}
