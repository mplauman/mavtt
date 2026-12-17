import { fromBinary } from "@bufbuild/protobuf";

import { MapUploadedSchema } from "../../gen/mavtt/v1/room_pb";

/** Largest accepted map; matches the backend (docs/decisions/2026-12-12-map-upload-revised.md). */
export const MAX_MAP_BYTES = 50 * 1024 * 1024;

/** Image types the backend accepts as maps and tokens. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export type UploadError = "too-large" | "unsupported" | "error";

export type UploadResult =
  | { ok: true; id: Uint8Array; hasScene: boolean }
  | { ok: false; error: UploadError };

/**
 * PUTs `image` to `url` unless it is over `maxBytes`, and returns the
 * response body, or why it failed.
 */
export async function putImage(
  url: string,
  image: Blob,
  maxBytes: number,
): Promise<{ ok: true; body: Uint8Array } | { ok: false; error: UploadError }> {
  if (image.size > maxBytes) {
    return { ok: false, error: "too-large" };
  }
  try {
    const response = await fetch(url, { method: "PUT", body: image });
    switch (response.status) {
      case 200:
        return { ok: true, body: new Uint8Array(await response.arrayBuffer()) };
      case 413:
        return { ok: false, error: "too-large" };
      case 415:
        return { ok: false, error: "unsupported" };
      default:
        return { ok: false, error: "error" };
    }
  } catch {
    return { ok: false, error: "error" };
  }
}

/**
 * Hands `image` to the room without showing it to anyone, and returns its id
 * for `Room.createScene` and whether the room already has a scene for it.
 */
export async function uploadMap(image: Blob): Promise<UploadResult> {
  const result = await putImage("/api/map", image, MAX_MAP_BYTES);
  if (!result.ok) return result;
  const reply = fromBinary(MapUploadedSchema, result.body);
  return { ok: true, id: reply.map?.id ?? new Uint8Array(), hasScene: reply.hasScene };
}

/** Fetches the map image with the given id (lowercase hex). */
export async function fetchMap(id: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(`/api/map/${id}`, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.blob();
}
