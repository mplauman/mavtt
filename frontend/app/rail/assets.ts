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
