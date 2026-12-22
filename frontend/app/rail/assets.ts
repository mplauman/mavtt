export const SCENE_DRAG_TYPE = "application/x-mavtt-scene";

export const TOKEN_DRAG_TYPE = "application/x-mavtt-token";

export const MAP_DRAG_TYPE = "application/x-mavtt-map";

export const MAX_ASSET_NAME_CHARS = 64;

export const isDrag = (data: DataTransfer | null | undefined, type: string) => data?.types.includes(type) ?? false;

export function droppedId(data: DataTransfer | null | undefined, type: string): string | null {
  const id = data?.getData(type) ?? "";
  return /^[1-9][0-9]*$/.test(id) ? id : null;
}

export function droppedMapId(data: DataTransfer | null | undefined): string | null {
  const id = data?.getData(MAP_DRAG_TYPE) ?? "";
  return /^[0-9a-f]{64}$/.test(id) ? id : null;
}

export function assetName(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, "").trim();
  return Array.from(base).slice(0, MAX_ASSET_NAME_CHARS).join("").trim();
}

const MINOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "in",
  "into",
  "nor",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

/** Convert a filename (kebab-case, snake_case, camelCase, PascalCase, etc.) into a capitalized English phrase. */
export function guessTokenName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]*$/, "").trim();
  if (!stem) return "";
  const separated = stem
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[-_.\s]+/g, " ")
    .trim();
  if (!separated) return "";
  const words = separated.split(" ");
  const phrased = words
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && index < words.length - 1 && MINOR_WORDS.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
  return Array.from(phrased).slice(0, MAX_ASSET_NAME_CHARS).join("").trim();
}
