import { fromBinary } from "@bufbuild/protobuf";

import { BorderUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { borderImageUrl, borderUploadUrl } from "../api";
import type { Size } from "../map/camera";
import { type Matrix, apply, invert, multiply } from "../map/grid";
import { type UploadError, putImage } from "../map/upload";
import type { BorderMaskMode, BorderSummary } from "../room/types";
import { MAX_TOKEN_BYTES } from "./tokens";

export const DEFAULT_BAKE_MAX_DIM = 1024;
const MRU_BORDER_KEY = "mavtt:mru-border";
const MRU_NONE_VALUE = "none";

export type PixelData = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

export type TrimBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BorderUploadResult =
  | { ok: true; id: Uint8Array; hasBorder: boolean }
  | { ok: false; error: UploadError };

/** Uploads a border image to `/api/border` and returns its content-addressed ID. */
export async function uploadBorder(image: Blob): Promise<BorderUploadResult> {
  const result = await putImage(borderUploadUrl(), image, MAX_TOKEN_BYTES);
  if (!result.ok) return result;
  const reply = fromBinary(BorderUploadedSchema, result.body);
  return { ok: true, id: reply.imageId, hasBorder: reply.hasBorder };
}

/** Fetches a stored border image or mask blob by its hex image ID. */
export async function fetchBorderImage(id: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(borderImageUrl(id), { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.blob();
}

/**
 * Reads the most recently used border ID from `localStorage`.
 * Returns `undefined` when unset, `null` when explicitly set to no border, or the border ID string.
 */
export function getMruBorderId(): string | null | undefined {
  try {
    if (typeof localStorage === "undefined") return undefined;
    const raw = localStorage.getItem(MRU_BORDER_KEY);
    if (raw === null) return undefined;
    return raw === MRU_NONE_VALUE ? null : raw;
  } catch {
    return undefined;
  }
}

/** Persists the most recently used border ID (or `null` for explicit no-border) to `localStorage`. */
export function setMruBorderId(id: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(MRU_BORDER_KEY, id ?? MRU_NONE_VALUE);
  } catch {
    // Ignore storage errors (e.g. private browsing or restricted environments).
  }
}

/**
 * Resolves the default border ID using the MRU preference in `localStorage`,
 * falling back to the first available border when unset or missing.
 */
export function resolveDefaultBorderId(borders: readonly BorderSummary[]): string | null {
  const mru = getMruBorderId();
  if (mru === null) return null;
  if (mru !== undefined && borders.some((b) => b.id === mru)) return mru;
  return borders[0]?.id ?? null;
}

/**
 * Derives an interior cutout mask from a border overlay by flood-filling from the
 * perimeter through transparent pixels (`alpha <= alphaThreshold`).
 *
 * Interior transparent pixels and fully opaque pixels are marked inside (`alpha = 255`).
 * Translucent pixels (`alphaThreshold < alpha < 255`) are marked inside only when
 * 8-adjacent to an interior transparent pixel, preventing haloing on inner edges
 * without bleeding portrait pixels through outer drop shadows.
 */
export function deriveFloodFillMask(image: PixelData, alphaThreshold = 16): PixelData {
  const { width, height, data } = image;
  if (width <= 0 || height <= 0) {
    return { width: Math.max(0, width), height: Math.max(0, height), data: new Uint8ClampedArray(0) };
  }

  const total = width * height;
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const idx = y * width + x;
    if (exterior[idx] || data[idx * 4 + 3] > alphaThreshold) return;
    exterior[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < width; x++) {
    trySeed(x, 0);
    trySeed(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(0, y);
    trySeed(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) trySeed(x - 1, y);
    if (x + 1 < width) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y + 1 < height) trySeed(x, y + 1);
  }

  const out = new Uint8ClampedArray(total * 4);
  const isInteriorTransparent = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return false;
    const nIdx = y * width + x;
    return !exterior[nIdx] && data[nIdx * 4 + 3] <= alphaThreshold;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (exterior[idx]) continue;

      const alpha = data[idx * 4 + 3];
      let inside = alpha <= alphaThreshold || alpha === 255;

      if (!inside) {
        // 1px inner-edge feathering into translucent border pixels adjacent to interior transparency.
        for (let dy = -1; dy <= 1 && !inside; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx !== 0 || dy !== 0) && isInteriorTransparent(x + dx, y + dy)) {
              inside = true;
              break;
            }
          }
        }
      }

      if (inside) {
        const offset = idx * 4;
        out[offset] = 255;
        out[offset + 1] = 255;
        out[offset + 2] = 255;
        out[offset + 3] = 255;
      }
    }
  }

  return { width, height, data: out };
}

/**
 * Derives an anti-aliased unit circle mask (`center = (0.5, 0.5)`, `radius = 0.5`
 * in normalized footprint space) mapped into pixel space via `transform`.
 */
export function deriveCircleMask(width: number, height: number, transform: Matrix): PixelData {
  if (width <= 0 || height <= 0) {
    return { width: Math.max(0, width), height: Math.max(0, height), data: new Uint8ClampedArray(0) };
  }

  const out = new Uint8ClampedArray(width * height * 4);
  const inv = invert(transform);
  if (!inv) return { width, height, data: out };

  const step = 0.5 * (Math.hypot(inv[0], inv[3]) + Math.hypot(inv[1], inv[4]));
  const halfStep = step * 0.5;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = apply(inv, { x: x + 0.5, y: y + 0.5 });
      if (!p) continue;
      const dist = Math.hypot(p.x - 0.5, p.y - 0.5);
      let alpha = 0;
      if (step <= 0) {
        alpha = dist <= 0.5 ? 255 : 0;
      } else if (dist <= 0.5 - halfStep) {
        alpha = 255;
      } else if (dist < 0.5 + halfStep) {
        alpha = Math.max(0, Math.min(255, Math.round(255 * ((0.5 + halfStep - dist) / step))));
      }
      if (alpha > 0) {
        const offset = (y * width + x) * 4;
        out[offset] = 255;
        out[offset + 1] = 255;
        out[offset + 2] = 255;
        out[offset + 3] = alpha;
      }
    }
  }

  return { width, height, data: out };
}

/**
 * Computes the tight bounding box of all pixels where either `overlay` or `mask`
 * has non-zero alpha. Returns `null` if all pixels are fully transparent.
 */
export function computeTrimBounds(overlay: PixelData, mask: PixelData): TrimBounds | null {
  const width = Math.min(overlay.width, mask.width);
  const height = Math.min(overlay.height, mask.height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const oAlpha = overlay.data[(y * overlay.width + x) * 4 + 3];
      const mAlpha = mask.data[(y * mask.width + x) * 4 + 3];
      if (oAlpha > 0 || mAlpha > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Computes the working canvas dimensions and footprint-to-work transform for baking
 * a border source image, scaling down only when `sourceSize` exceeds `maxDim`.
 */
export function borderWorkLayout(
  sourceSize: Size,
  sourceTransform: Matrix,
  maxDim = DEFAULT_BAKE_MAX_DIM,
): { width: number; height: number; workTransform: Matrix } {
  const srcW = Math.max(1, sourceSize.width);
  const srcH = Math.max(1, sourceSize.height);
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const scaleMatrix: Matrix = [width / srcW, 0, 0, 0, height / srcH, 0, 0, 0, 1];
  return {
    width,
    height,
    workTransform: multiply(scaleMatrix, sourceTransform),
  };
}

/** Adjusts a work-canvas transform after cropping to `trim`. */
export function trimmedTransform(workTransform: Matrix, trim: { x: number; y: number }): Matrix {
  return multiply([1, 0, -trim.x, 0, 1, -trim.y, 0, 0, 1], workTransform);
}

/**
 * Computes output dimensions, portrait canvas transform, and baked `Variant.transform`
 * for compositing a portrait with a border at `squares × squares` grid size.
 */
export function tokenBakeLayout(
  squares: number,
  borderSize: Size,
  borderTransform: Matrix,
  sourceTransform: Matrix,
  maxDim = DEFAULT_BAKE_MAX_DIM,
): { width: number; height: number; portraitToOut: Matrix; transform: Matrix } | null {
  if (!(squares > 0) || borderSize.width <= 0 || borderSize.height <= 0) return null;
  const invSource = invert(sourceTransform);
  if (!invSource) return null;

  const scale = Math.min(1, maxDim / Math.max(borderSize.width, borderSize.height));
  const width = Math.max(1, Math.round(borderSize.width * scale));
  const height = Math.max(1, Math.round(borderSize.height * scale));

  const gridToNorm: Matrix = [1 / squares, 0, 0, 0, 1 / squares, 0, 0, 0, 1];
  const borderToOut: Matrix = [width / borderSize.width, 0, 0, 0, height / borderSize.height, 0, 0, 0, 1];
  const transform = multiply(borderToOut, multiply(borderTransform, gridToNorm));
  const portraitToOut = multiply(transform, invSource);

  return { width, height, portraitToOut, transform };
}

type LoadedImage = {
  width: number;
  height: number;
  source: CanvasImageSource;
  close: () => void;
};

async function loadImageBlob(blob: Blob): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      source: bitmap,
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode image"));
      el.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      source: img,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function createCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  return { canvas, ctx };
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG"));
    }, "image/png");
  });
}

function toImageData(pixels: PixelData): ImageData {
  const img = new ImageData(pixels.width, pixels.height);
  img.data.set(pixels.data);
  return img;
}

/**
 * Bakes a border source image into a trimmed PNG overlay, matching PNG mask,
 * and normalized footprint-to-pixel `transform`.
 */
export async function bakeBorder(
  source: Blob,
  sourceTransform: Matrix,
  maskMode: BorderMaskMode,
  maxDim = DEFAULT_BAKE_MAX_DIM,
): Promise<{ overlay: Blob; mask: Blob; transform: Matrix; width: number; height: number }> {
  const loaded = await loadImageBlob(source);
  try {
    const layout = borderWorkLayout({ width: loaded.width, height: loaded.height }, sourceTransform, maxDim);
    const work = createCanvas(layout.width, layout.height);
    work.ctx.drawImage(loaded.source, 0, 0, layout.width, layout.height);

    const overlayPixels = work.ctx.getImageData(0, 0, layout.width, layout.height);
    const maskPixels =
      maskMode === "circle"
        ? deriveCircleMask(layout.width, layout.height, layout.workTransform)
        : deriveFloodFillMask(overlayPixels);

    const trim = computeTrimBounds(overlayPixels, maskPixels) ?? {
      x: 0,
      y: 0,
      width: layout.width,
      height: layout.height,
    };

    const trimmedOverlay = createCanvas(trim.width, trim.height);
    trimmedOverlay.ctx.drawImage(work.canvas, trim.x, trim.y, trim.width, trim.height, 0, 0, trim.width, trim.height);

    const workMask = createCanvas(layout.width, layout.height);
    workMask.ctx.putImageData(toImageData(maskPixels), 0, 0);
    const trimmedMask = createCanvas(trim.width, trim.height);
    trimmedMask.ctx.drawImage(workMask.canvas, trim.x, trim.y, trim.width, trim.height, 0, 0, trim.width, trim.height);

    const [overlay, mask] = await Promise.all([canvasToPng(trimmedOverlay.canvas), canvasToPng(trimmedMask.canvas)]);
    return {
      overlay,
      mask,
      transform: trimmedTransform(layout.workTransform, trim),
      width: trim.width,
      height: trim.height,
    };
  } finally {
    loaded.close();
  }
}

/**
 * Composites a portrait image inside a border mask and under a border overlay,
 * returning the baked PNG blob and `Variant.transform` for `squares × squares`.
 */
export async function bakeToken(
  portrait: Blob,
  sourceTransform: Matrix,
  borderOverlay: Blob,
  borderMask: Blob,
  borderTransform: Matrix,
  squares: number,
  maxDim = DEFAULT_BAKE_MAX_DIM,
): Promise<{ image: Blob; transform: Matrix; width: number; height: number }> {
  const [portraitImg, overlayImg, maskImg] = await Promise.all([
    loadImageBlob(portrait),
    loadImageBlob(borderOverlay),
    loadImageBlob(borderMask),
  ]);
  try {
    const layout = tokenBakeLayout(
      squares,
      { width: overlayImg.width, height: overlayImg.height },
      borderTransform,
      sourceTransform,
      maxDim,
    );
    if (!layout) {
      throw new Error("Invalid token bake transform");
    }

    const out = createCanvas(layout.width, layout.height);
    const p = layout.portraitToOut;
    out.ctx.setTransform(p[0], p[3], p[1], p[4], p[2], p[5]);
    out.ctx.drawImage(portraitImg.source, 0, 0);

    out.ctx.setTransform(1, 0, 0, 1, 0, 0);
    out.ctx.globalCompositeOperation = "destination-in";
    out.ctx.drawImage(maskImg.source, 0, 0, layout.width, layout.height);

    out.ctx.globalCompositeOperation = "source-over";
    out.ctx.drawImage(overlayImg.source, 0, 0, layout.width, layout.height);

    const image = await canvasToPng(out.canvas);
    return { image, transform: layout.transform, width: layout.width, height: layout.height };
  } finally {
    portraitImg.close();
    overlayImg.close();
    maskImg.close();
  }
}
