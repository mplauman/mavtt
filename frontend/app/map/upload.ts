import { fromBinary } from "@bufbuild/protobuf";

import { MapUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { mapUploadUrl, mapUrl } from "../api";

export const MAX_MAP_BYTES = 50 * 1024 * 1024;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export type UploadError = "too-large" | "unsupported" | "error";

export type UploadResult =
  | { ok: true; id: Uint8Array; hasScene: boolean }
  | { ok: false; error: UploadError };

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

export async function uploadMap(image: Blob, name = ""): Promise<UploadResult> {
  const result = await putImage(mapUploadUrl(name), image, MAX_MAP_BYTES);
  if (!result.ok) return result;
  const reply = fromBinary(MapUploadedSchema, result.body);
  return { ok: true, id: reply.map?.id ?? new Uint8Array(), hasScene: reply.hasScene };
}

export async function fetchMap(id: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(mapUrl(id), { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.blob();
}
