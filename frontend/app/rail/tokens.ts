import { fromBinary } from "@bufbuild/protobuf";

import { TokenUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { IMAGE_TYPES, type UploadError, putImage } from "../map/upload";
import { assetName } from "./scenes";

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

/**
 * Uploads the images among `files`, in order, and makes a token for each one
 * the room has no token for yet, named after its file. Stops at the first
 * failure and returns why, or `null` once every image is in.
 */
export async function addTokens(
  files: File[],
  createToken: (imageId: Uint8Array, name: string) => void,
): Promise<UploadError | null> {
  const images = files.filter((f) => IMAGE_TYPES.includes(f.type));
  if (images.length === 0) return files.length > 0 ? "unsupported" : null;
  for (const image of images) {
    const result = await uploadToken(image);
    if (!result.ok) return result.error;
    if (!result.hasToken) createToken(result.id, assetName(image.name));
  }
  return null;
}
