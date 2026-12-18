import { fromBinary } from "@bufbuild/protobuf";

import { TokenUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { tokenUploadUrl } from "../api";
import { IMAGE_TYPES, type UploadError, putImage } from "../map/upload";

export const MAX_TOKEN_BYTES = 10 * 1024 * 1024;

export type TokenUploadResult =
  | { ok: true; id: Uint8Array; hasToken: boolean }
  | { ok: false; error: UploadError };

export async function uploadToken(image: Blob): Promise<TokenUploadResult> {
  const result = await putImage(tokenUploadUrl(), image, MAX_TOKEN_BYTES);
  if (!result.ok) return result;
  const reply = fromBinary(TokenUploadedSchema, result.body);
  return { ok: true, id: reply.imageId, hasToken: reply.hasToken };
}

export type FreshImage = { image: File; id: Uint8Array };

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
