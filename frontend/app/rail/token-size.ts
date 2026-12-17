/**
 * Sizing dropped tokens before they are shared, kept apart from the dialog
 * and the renderer (see docs/decisions/2026-12-17-token-size.md).
 *
 * The dialog frames the token's footprint, a square of whole grid squares
 * `SQUARE_PX` wide, in the middle of a fixed-size preview, and the user pans
 * and zooms the image under it. The camera they end on then says how the
 * image fits its footprint.
 */
import { SQUARE_PX, alignedTransform } from "../map/align";
import { type Camera, type Point, type Size } from "../map/camera";
import { IDENTITY, type Matrix } from "../map/grid";

/** Width and height of the sizing preview, in screen pixels. */
export const PREVIEW_PX = 384;

/** A choice of footprint: `squares` × `squares`. */
export type TokenSize = { label: string; squares: number };

/** "½" for half a square, otherwise the number. */
const squaresLabel = (squares: number) => (squares === 0.5 ? "½" : String(squares));

/** A footprint as people write it, e.g. "2×2". */
export const sizeLabel = (width: number, height: number) => `${squaresLabel(width)}×${squaresLabel(height)}`;

/** The sizes offered in the dialog. */
export const SIZES: readonly TokenSize[] = [0.5, 1, 2, 3, 4].map((squares) => ({
  label: sizeLabel(squares, squares),
  squares,
}));

/** The size every dropped token starts at. */
export const DEFAULT_SQUARES = 1;

/** Where the footprint is framed in the preview, in screen pixels. */
export function footprintRect(squares: number): Point & Size {
  const side = squares * SQUARE_PX;
  const at = (PREVIEW_PX - side) / 2;
  return { x: at, y: at, width: side, height: side };
}

/** How an image seen through `camera` fits a framed footprint of `squares`. */
export function fittedTransform(camera: Camera, squares: number): Matrix {
  return alignedTransform(camera, SQUARE_PX, footprintRect(squares));
}

/** One dropped image and how it will be shared. */
export type Sizing<T> = { image: T; squares: number; transform: Matrix; skipped: boolean };

/** A drop being stepped through, one image at a time. */
export type TokenDrop<T> = {
  items: Sizing<T>[];
  /** The image being sized; `items.length` once every image is done. */
  index: number;
};

/** A drop of `images`, each at the default size, at the first one. */
export function startSizing<T>(images: T[]): TokenDrop<T> {
  return {
    items: images.map((image) => ({ image, squares: DEFAULT_SQUARES, transform: IDENTITY, skipped: false })),
    index: 0,
  };
}

/** Sets the footprint of the image being sized. */
export function setSize<T>(drop: TokenDrop<T>, squares: number): TokenDrop<T> {
  return { ...drop, items: drop.items.map((item, i) => (i === drop.index ? { ...item, squares } : item)) };
}

/**
 * Moves past the image being sized, keeping it with `transform`, or leaving
 * it out if `skip`.
 */
export function advanceSizing<T>(drop: TokenDrop<T>, transform: Matrix, skip = false): TokenDrop<T> {
  return {
    items: drop.items.map((item, i) => (i === drop.index ? { ...item, transform, skipped: skip } : item)),
    index: drop.index + 1,
  };
}

export const isLastToken = <T>(drop: TokenDrop<T>) => drop.index === drop.items.length - 1;
export const isSized = <T>(drop: TokenDrop<T>) => drop.index >= drop.items.length;

/** The images that weren't skipped, in the order they were dropped. */
export function keptTokens<T>(drop: TokenDrop<T>): Sizing<T>[] {
  return drop.items.filter((item) => !item.skipped);
}
