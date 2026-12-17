import { fromBinary } from "@bufbuild/protobuf";

import { TokenUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { IMAGE_TYPES, type UploadError, putImage } from "../map/upload";

/** Largest accepted token image; matches the backend (docs/decisions/2026-12-17-token-upload.md). */
export const MAX_TOKEN_BYTES = 10 * 1024 * 1024;

export type TokenUploadResult =
  | { ok: true; id: Uint8Array; hasToken: boolean }
  | { ok: false; error: UploadError };

/**
 * Hands `image` to the room without showing it to anyone, and returns its id
 * for `Room.createToken` and whether the room already has a token for it.
 */
export async function uploadToken(image: Blob): Promise<TokenUploadResult> {
  const result = await putImage("/api/token", image, MAX_TOKEN_BYTES);
  if (!result.ok) return result;
  const reply = fromBinary(TokenUploadedSchema, result.body);
  return { ok: true, id: reply.imageId, hasToken: reply.hasToken };
}

/** An uploaded image with no token yet, and the id the room gave it. */
export type FreshImage = { image: File; id: Uint8Array };

/**
 * Uploads the images among `files`, in order, and returns those the room has
 * no token for yet, or why an upload failed, stopping at the first failure.
 */
export async function uploadTokens(
  files: File[],
): Promise<{ ok: true; fresh: FreshImage[] } | { ok: false; error: UploadError }> {
  const images = files.filter((f) => IMAGE_TYPES.includes(f.type));
  if (images.length === 0 && files.length > 0) return { ok: false, error: "unsupported" };
  const fresh: FreshImage[] = [];
  for (const image of images) {
    const result = await uploadToken(image);
    if (!result.ok) return result;
    if (!result.hasToken) fresh.push({ image, id: result.id });
  }
  return { ok: true, fresh };
}
