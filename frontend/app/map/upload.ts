/** Largest accepted map; matches the backend (docs/decisions/2026-12-12-map-upload.md). */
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

/** Fetches the room's current map, or `null` if there is none yet. */
export async function fetchMap(signal?: AbortSignal): Promise<Blob | null> {
  const response = await fetch("/api/map", { signal });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.blob();
}
