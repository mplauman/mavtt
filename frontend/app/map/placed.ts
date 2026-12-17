/**
 * Where placed tokens are drawn, kept apart from the renderer (see
 * docs/decisions/2026-12-17-placed-tokens.md).
 *
 * A placed token stores the middle of its footprint in map pixels. Its size
 * comes from the map's grid when drawn: image pixels go to footprint space
 * through the inverse of the token's own transform, footprint space to grid
 * space by centring the footprint on the grid point under that spot, and grid
 * space to map pixels through the grid's transform.
 */
import { type Point } from "./camera";
import { type Matrix, apply, invert, multiply } from "./grid";

/** What drawing a token needs to know about it. */
export type TokenShape = { width: number; height: number; transform: Matrix };

/** The matrix taking a placed token's image pixels to map pixels, or `null` if it can't be drawn. */
export function placedMatrix(grid: Matrix, token: TokenShape, at: Point): Matrix | null {
  const toGrid = invert(grid);
  const toFootprint = invert(token.transform);
  if (!toGrid || !toFootprint) return null;
  const center = apply(toGrid, at);
  if (!center) return null;
  const offset: Matrix = [1, 0, center.x - token.width / 2, 0, 1, center.y - token.height / 2, 0, 0, 1];
  return multiply(grid, multiply(offset, toFootprint));
}

/**
 * Whether `point`, in map pixels, falls on the footprint of a token placed at
 * `at`: the squares it covers, whatever its art spills over.
 */
export function onFootprint(grid: Matrix, token: TokenShape, at: Point, point: Point): boolean {
  const toGrid = invert(grid);
  const center = toGrid && apply(toGrid, at);
  const target = toGrid && apply(toGrid, point);
  if (!center || !target) return false;
  return Math.abs(target.x - center.x) <= token.width / 2 && Math.abs(target.y - center.y) <= token.height / 2;
}

/** A 2D affine transform as PixiJS sets it on a display object. */
export type AffineParts = {
  x: number;
  y: number;
  scale: Point;
  rotation: number;
  skew: Point;
};

/**
 * `m` split into position, scale, rotation and skew, as PixiJS's
 * `Matrix.decompose` does, or `null` if `m` has perspective, which a sprite
 * can't show.
 */
export function affineParts(m: Matrix): AffineParts | null {
  if (m[6] !== 0 || m[7] !== 0 || !(m[8] !== 0)) return null;
  const [a, c, tx, b, d, ty] = m.slice(0, 6).map((v) => v / m[8]);
  const skewX = -Math.atan2(-c, d);
  const skewY = Math.atan2(b, a);
  const turn = Math.abs(skewX + skewY);
  const rotates = turn < 0.00001 || Math.abs(2 * Math.PI - turn) < 0.00001;
  return {
    x: tx,
    y: ty,
    scale: { x: Math.hypot(a, b), y: Math.hypot(c, d) },
    rotation: rotates ? skewY : 0,
    skew: rotates ? { x: 0, y: 0 } : { x: skewX, y: skewY },
  };
}
