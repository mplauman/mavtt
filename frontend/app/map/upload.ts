/** Largest accepted map; matches the backend (docs/decisions/2026-12-12-map-upload-revised.md). */
export const MAX_MAP_BYTES = 50 * 1024 * 1024;

export type UploadResult = "ok" | "too-large" | "unsupported" | "error";

/** Replaces the room's map with `image`. */
export async function uploadMap(image: Blob): Promise<UploadResult> {
  if (image.size > MAX_MAP_BYTES) {
    return "too-large";
  }
  try {
    const response = await fetch("/api/map", { method: "PUT", body: image });
    switch (response.status) {
      case 204:
        return "ok";
      case 413:
        return "too-large";
      case 415:
        return "unsupported";
      default:
        return "error";
    }
  } catch {
    return "error";
  }
}

/** Fetches the map image with the given id (lowercase hex). */
export async function fetchMap(id: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(`/api/map/${id}`, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.blob();
}
