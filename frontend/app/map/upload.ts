import { fromBinary } from "@bufbuild/protobuf";

import { MapUploadedSchema } from "../../gen/mavtt/v1/room_pb";

/** Largest accepted map; matches the backend (docs/decisions/2026-12-12-map-upload-revised.md). */
export const MAX_MAP_BYTES = 50 * 1024 * 1024;

export type UploadError = "too-large" | "unsupported" | "error";

export type UploadResult =
  | { ok: true; id: Uint8Array; hasScene: boolean }
  | { ok: false; error: UploadError };

const failed = (error: UploadError): UploadResult => ({ ok: false, error });

/**
 * Hands `image` to the room without showing it to anyone, and returns its id
 * for `Room.createScene` and whether the room already has a scene for it.
 */
export async function uploadMap(image: Blob): Promise<UploadResult> {
  if (image.size > MAX_MAP_BYTES) {
    return failed("too-large");
  }
  try {
    const response = await fetch("/api/map", { method: "PUT", body: image });
    switch (response.status) {
      case 200: {
        const reply = fromBinary(MapUploadedSchema, new Uint8Array(await response.arrayBuffer()));
        return { ok: true, id: reply.map?.id ?? new Uint8Array(), hasScene: reply.hasScene };
      }
      case 413:
        return failed("too-large");
      case 415:
        return failed("unsupported");
      default:
        return failed("error");
    }
  } catch {
    return failed("error");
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
