import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";

export type AssetKind = "token" | "scene" | "map" | "border";

export type SearchItem = {
  kind: AssetKind;
  id: string;
  name: string;
  thumbId: string;
  collections: readonly string[];
};

const TYPE_TERMS: Record<AssetKind, readonly string[]> = {
  token: ["token", "tokens"],
  scene: ["scene", "scenes"],
  map: ["map", "maps"],
  border: ["border", "borders"],
};

const TYPE_LABELS: Record<AssetKind, string> = {
  token: "Token",
  scene: "Scene",
  map: "Map",
  border: "Border",
};

export const assetTypeLabel = (kind: AssetKind): string => TYPE_LABELS[kind];

export function collectSearchItems({
  tokens = [],
  scenes = [],
  maps = [],
}: {
  tokens?: readonly TokenSummary[];
  scenes?: readonly SceneSummary[];
  maps?: readonly MapSummary[];
}): SearchItem[] {
  return [
    ...tokens.map((token) => ({
      kind: "token" as const,
      id: token.id,
      name: token.name || "Untitled token",
      thumbId: token.variants[0]?.imageId ?? "",
      collections: token.collections,
    })),
    ...scenes.map((scene) => ({
      kind: "scene" as const,
      id: scene.id,
      name: scene.name || "Untitled scene",
      thumbId: scene.mapId,
      collections: scene.collections,
    })),
    ...maps.map((map) => ({
      kind: "map" as const,
      id: map.id,
      name: map.name || "Untitled map",
      thumbId: map.id,
      collections: map.collections,
    })),
  ];
}

function isBoundary(text: string, index: number): boolean {
  if (index === 0) return true;
  const prev = text[index - 1];
  return prev === " " || prev === "-" || prev === "_";
}

/** Score how well a single lowercased term matches a lowercased candidate string (0 = no match). */
function scoreField(term: string, candidate: string): number {
  if (!term || !candidate) return 0;
  if (candidate === term) return 100;
  if (candidate.startsWith(term)) return 85;
  const index = candidate.indexOf(term);
  if (index >= 0) return isBoundary(candidate, index) ? 75 : 65;
  if (term.length < 2) return 0;

  let queryIndex = 0;
  let firstMatch = -1;
  let lastMatch = -1;
  let consecutive = 0;
  let boundaries = 0;

  for (let i = 0; i < candidate.length && queryIndex < term.length; i++) {
    if (candidate[i] === term[queryIndex]) {
      if (firstMatch === -1) firstMatch = i;
      if (lastMatch === i - 1) consecutive++;
      if (isBoundary(candidate, i)) boundaries++;
      lastMatch = i;
      queryIndex++;
    }
  }

  if (queryIndex < term.length) return 0;
  const gaps = lastMatch - firstMatch + 1 - term.length;
  return Math.max(10, Math.min(55, 35 + consecutive * 5 + boundaries * 5 - gaps * 2));
}

function scoreItem(terms: readonly string[], item: SearchItem): number {
  const nameLower = item.name.toLowerCase();
  const collectionsLower = item.collections.map((c) => c.trim().toLowerCase()).filter(Boolean);
  const typeTerms = TYPE_TERMS[item.kind];

  let total = 0;
  for (const term of terms) {
    const nameScore = scoreField(term, nameLower) * 3;
    let collectionScore = 0;
    for (const tag of collectionsLower) {
      collectionScore = Math.max(collectionScore, scoreField(term, tag) * 2);
    }
    let typeScore = 0;
    for (const typeTerm of typeTerms) {
      typeScore = Math.max(typeScore, scoreField(term, typeTerm));
    }

    const best = Math.max(nameScore, collectionScore, typeScore);
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

export function searchAssets(items: readonly SearchItem[], query: string): SearchItem[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...items];

  const terms = trimmed.split(/\s+/);
  const ranked: { item: SearchItem; score: number }[] = [];
  for (const item of items) {
    const score = scoreItem(terms, item);
    if (score > 0) ranked.push({ item, score });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.name.localeCompare(b.item.name, undefined, { sensitivity: "base" });
  });

  return ranked.map((entry) => entry.item);
}
