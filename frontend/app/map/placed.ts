import { type Point } from "./camera";
import { type Matrix, apply, clipToConvex, invert, multiply } from "./grid";

export type TokenShape = { width: number; height: number; transform: Matrix };

export function placedMatrix(grid: Matrix, token: TokenShape, at: Point): Matrix | null {
  const toGrid = invert(grid);
  const toFootprint = invert(token.transform);
  if (!toGrid || !toFootprint) return null;
  const center = apply(toGrid, at);
  if (!center) return null;
  const offset: Matrix = [1, 0, center.x - token.width / 2, 0, 1, center.y - token.height / 2, 0, 0, 1];
  return multiply(grid, multiply(offset, toFootprint));
}

export function onFootprint(grid: Matrix, token: TokenShape, at: Point, point: Point): boolean {
  const toGrid = invert(grid);
  const center = toGrid && apply(toGrid, at);
  const target = toGrid && apply(toGrid, point);
  if (!center || !target) return false;
  return Math.abs(target.x - center.x) <= token.width / 2 && Math.abs(target.y - center.y) <= token.height / 2;
}

export function footprintCorners(grid: Matrix, token: TokenShape, at: Point): Point[] | null {
  const toGrid = invert(grid);
  const center = toGrid && apply(toGrid, at);
  if (!center) return null;
  const corners: Point[] = [];
  for (const [dx, dy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    const corner = apply(grid, { x: center.x + (dx * token.width) / 2, y: center.y + (dy * token.height) / 2 });
    if (!corner) return null;
    corners.push(corner);
  }
  return corners;
}

export function touchesRect(polygon: Point[], from: Point, to: Point): boolean {
  const rect = [
    { x: from.x, y: from.y },
    { x: to.x, y: from.y },
    { x: to.x, y: to.y },
    { x: from.x, y: to.y },
  ];
  const [left, right] = [Math.min(from.x, to.x), Math.max(from.x, to.x)];
  const [top, bottom] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
  if (polygon.some((p) => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom)) return true;
  return rect.some((corner, i) => clipToConvex(corner, rect[(i + 1) % rect.length], polygon) !== null);
}

export type AffineParts = {
  x: number;
  y: number;
  scale: Point;
  rotation: number;
  skew: Point;
};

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
