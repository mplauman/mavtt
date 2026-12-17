/**
 * Drag data type of a scene dragged from the Asset Rail; the data is the
 * scene's id. Kept apart from desktop file drops, which carry `Files`.
 */
export const SCENE_DRAG_TYPE = "application/x-mavtt-scene";

/** Longest scene or token name, in characters; matches the backend. */
export const MAX_ASSET_NAME_CHARS = 64;

/** Whether a drag carries a scene from the Asset Rail. */
export const isSceneDrag = (data: DataTransfer | null | undefined) =>
  data?.types.includes(SCENE_DRAG_TYPE) ?? false;

/** The id of the scene a drop carries, or `null` if it carries none. */
export function droppedScene(data: DataTransfer | null | undefined): string | null {
  const id = data?.getData(SCENE_DRAG_TYPE) ?? "";
  return /^[1-9][0-9]*$/.test(id) ? id : null;
}

/** An asset's name from its image's file name: without the extension, and short enough to send. */
export function assetName(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, "").trim();
  return Array.from(base).slice(0, MAX_ASSET_NAME_CHARS).join("").trim();
}
