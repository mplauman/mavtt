import { alignedTransform } from "../map/align";
import { type Camera, type Point, type Size } from "../map/camera";
import { IDENTITY, type Matrix } from "../map/grid";

export const PREVIEW_PX = 384;

export type TokenSize = { label: string; squares: number };

const squaresLabel = (squares: number) => (squares === 0.5 ? "½" : String(squares));

export const sizeLabel = (width: number, height: number) => `${squaresLabel(width)}×${squaresLabel(height)}`;

export const SIZES: readonly TokenSize[] = [0.5, 1, 2, 3, 4].map((squares) => ({
  label: sizeLabel(squares, squares),
  squares,
}));

const MAX_SQUARES = Math.max(...SIZES.map((size) => size.squares));

export const PREVIEW_SQUARE_PX = PREVIEW_PX / MAX_SQUARES;

export const DEFAULT_SQUARES = 1;

export function footprintRect(squares: number): Point & Size {
  const side = squares * PREVIEW_SQUARE_PX;
  const at = (PREVIEW_PX - side) / 2;
  return { x: at, y: at, width: side, height: side };
}

export function fittedTransform(camera: Camera, squares: number): Matrix {
  return alignedTransform(camera, PREVIEW_SQUARE_PX, footprintRect(squares));
}

export type Sizing<T> = {
  image: T;
  squares: number;
  transform: Matrix;
  skipped: boolean;
  borderId?: string | null;
  baked?: { image: Blob; transform: Matrix };
};

export type SizeRule = "each" | "fixed" | "shared";

export type TokenDrop<T> = {
  items: Sizing<T>[];
  index: number;
  size: SizeRule;
  startSquares: number;
};

export function startSizing<T>(images: T[], fixedSquares?: number, defaultBorderId?: string | null): TokenDrop<T> {
  const squares = fixedSquares ?? DEFAULT_SQUARES;
  return {
    items: images.map((image) => ({
      image,
      squares,
      transform: IDENTITY,
      skipped: false,
      ...(defaultBorderId !== undefined ? { borderId: defaultBorderId } : {}),
    })),
    index: 0,
    size: fixedSquares === undefined ? "each" : "fixed",
    startSquares: squares,
  };
}

export function startResizing<T>(
  fits: { image: T; transform: Matrix; borderId?: string | null }[],
  squares: number,
): TokenDrop<T> {
  return {
    items: fits.map(({ image, transform, borderId }) => ({
      image,
      squares,
      transform,
      skipped: false,
      ...(borderId !== undefined ? { borderId } : {}),
    })),
    index: 0,
    size: "shared",
    startSquares: squares,
  };
}

export function setBorder<T>(drop: TokenDrop<T>, borderId: string | null): TokenDrop<T> {
  return {
    ...drop,
    items: drop.items.map((item, i) => (i === drop.index ? { ...item, borderId } : item)),
  };
}

export function setSize<T>(drop: TokenDrop<T>, squares: number): TokenDrop<T> {
  if (drop.size === "fixed") return drop;
  const changes = (i: number) => drop.size === "shared" || i === drop.index;
  return { ...drop, items: drop.items.map((item, i) => (changes(i) ? { ...item, squares } : item)) };
}

export const canSkip = <T>(drop: TokenDrop<T>) => drop.size !== "shared" && drop.items.length > 1;

export function advanceSizing<T>(drop: TokenDrop<T>, transform: Matrix, skip = false): TokenDrop<T> {
  return {
    ...drop,
    items: drop.items.map((item, i) => (i === drop.index ? { ...item, transform, skipped: skip } : item)),
    index: drop.index + 1,
  };
}

export const isLastToken = <T>(drop: TokenDrop<T>) => drop.index === drop.items.length - 1;
export const isSized = <T>(drop: TokenDrop<T>) => drop.index >= drop.items.length;

export function keptTokens<T>(drop: TokenDrop<T>): Sizing<T>[] {
  return drop.items.filter((item) => !item.skipped);
}
