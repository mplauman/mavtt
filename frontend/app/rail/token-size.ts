import { SQUARE_PX, alignedTransform } from "../map/align";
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

export const DEFAULT_SQUARES = 1;

export function footprintRect(squares: number): Point & Size {
  const side = squares * SQUARE_PX;
  const at = (PREVIEW_PX - side) / 2;
  return { x: at, y: at, width: side, height: side };
}

export function fittedTransform(camera: Camera, squares: number): Matrix {
  return alignedTransform(camera, SQUARE_PX, footprintRect(squares));
}

export type Sizing<T> = { image: T; squares: number; transform: Matrix; skipped: boolean };

export type TokenDrop<T> = {
  items: Sizing<T>[];
  index: number;
};

export function startSizing<T>(images: T[]): TokenDrop<T> {
  return {
    items: images.map((image) => ({ image, squares: DEFAULT_SQUARES, transform: IDENTITY, skipped: false })),
    index: 0,
  };
}

export function startResizing<T>(image: T, squares: number, transform: Matrix): TokenDrop<T> {
  return { items: [{ image, squares, transform, skipped: false }], index: 0 };
}

export function setSize<T>(drop: TokenDrop<T>, squares: number): TokenDrop<T> {
  return { ...drop, items: drop.items.map((item, i) => (i === drop.index ? { ...item, squares } : item)) };
}

export function advanceSizing<T>(drop: TokenDrop<T>, transform: Matrix, skip = false): TokenDrop<T> {
  return {
    items: drop.items.map((item, i) => (i === drop.index ? { ...item, transform, skipped: skip } : item)),
    index: drop.index + 1,
  };
}

export const isLastToken = <T>(drop: TokenDrop<T>) => drop.index === drop.items.length - 1;
export const isSized = <T>(drop: TokenDrop<T>) => drop.index >= drop.items.length;

export function keptTokens<T>(drop: TokenDrop<T>): Sizing<T>[] {
  return drop.items.filter((item) => !item.skipped);
}
