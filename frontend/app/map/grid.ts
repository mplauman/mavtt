import { type Camera, type Point, type Size, screenToMap } from "./camera";

export type Matrix = readonly [number, number, number, number, number, number, number, number, number];

export type Grid = { transform: Matrix; show: boolean; distance: number; unit: string };

export const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const DEFAULT_GRID: Grid = { transform: IDENTITY, show: false, distance: 5, unit: "ft" };

export const MIN_SPACING_PX = 6;
export const FULL_SPACING_PX = 16;
const MAX_LINES = 1000;

export function multiply(a: Matrix, b: Matrix): Matrix {
  const out: number[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      out.push(a[row * 3] * b[col] + a[row * 3 + 1] * b[3 + col] + a[row * 3 + 2] * b[6 + col]);
    }
  }
  return out as unknown as Matrix;
}

export function invert(m: Matrix): Matrix | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || det === 0) return null;
  return [
    A / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    C / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

export function apply(m: Matrix, p: Point): Point | null {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  if (!(w > 0)) return null;
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
}

export function cameraMatrix(camera: Camera): Matrix {
  return [camera.scale, 0, camera.x, 0, camera.scale, camera.y, 0, 0, 1];
}

export function gridToScreen(camera: Camera, transform: Matrix): Matrix {
  return multiply(cameraMatrix(camera), transform);
}

export function toMatrix(transform: readonly number[]): Matrix {
  return transform.length === 9 && transform.every(Number.isFinite)
    ? (transform.slice() as unknown as Matrix)
    : IDENTITY;
}

export type GridLines = {
  segments: [Point, Point][];
  alpha: number;
};

const NONE: GridLines = { segments: [], alpha: 0 };

export function gridLines(transform: Matrix, camera: Camera, image: Size, view: Size): GridLines {
  const toGrid = invert(transform);
  if (!toGrid) return NONE;

  const topLeft = screenToMap(camera, { x: 0, y: 0 });
  const bottomRight = screenToMap(camera, { x: view.width, y: view.height });
  const left = Math.max(0, topLeft.x);
  const top = Math.max(0, topLeft.y);
  const right = Math.min(image.width, bottomRight.x);
  const bottom = Math.min(image.height, bottomRight.y);
  if (!(left < right && top < bottom)) return NONE;

  const quad: Point[] = [];
  for (const corner of [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ]) {
    const p = apply(toGrid, corner);
    if (!p) return NONE;
    quad.push(p);
  }

  const toScreen = gridToScreen(camera, transform);
  const center = apply(toGrid, { x: (left + right) / 2, y: (top + bottom) / 2 });
  if (!center) return NONE;
  const alpha = fade(spacing(toScreen, center));
  if (alpha === 0) return NONE;

  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const [minX, maxX] = [Math.min(...xs), Math.max(...xs)];
  const [minY, maxY] = [Math.min(...ys), Math.max(...ys)];
  const firstX = Math.ceil(minX);
  const firstY = Math.ceil(minY);
  if (Math.floor(maxX) - firstX >= MAX_LINES || Math.floor(maxY) - firstY >= MAX_LINES) {
    return NONE;
  }

  const segments: [Point, Point][] = [];
  const add = (a: Point, b: Point) => {
    const clipped = clipToConvex(a, b, quad);
    if (!clipped) return;
    const from = apply(toScreen, clipped[0]);
    const to = apply(toScreen, clipped[1]);
    if (from && to) segments.push([from, to]);
  };
  for (let x = firstX; x <= maxX; x++) add({ x, y: minY }, { x, y: maxY });
  for (let y = firstY; y <= maxY; y++) add({ x: minX, y }, { x: maxX, y });
  return { segments, alpha };
}

function spacing(toScreen: Matrix, at: Point): number {
  const origin = apply(toScreen, at);
  const across = apply(toScreen, { x: at.x + 1, y: at.y });
  const down = apply(toScreen, { x: at.x, y: at.y + 1 });
  if (!origin || !across || !down) return 0;
  return Math.min(
    Math.hypot(across.x - origin.x, across.y - origin.y),
    Math.hypot(down.x - origin.x, down.y - origin.y),
  );
}

function fade(px: number): number {
  if (!(px >= MIN_SPACING_PX)) return 0;
  return Math.min(1, (px - MIN_SPACING_PX) / (FULL_SPACING_PX - MIN_SPACING_PX));
}

export function clipToConvex(a: Point, b: Point, polygon: Point[]): [Point, Point] | null {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i];
    const q = polygon[(i + 1) % polygon.length];
    area += p.x * q.y - q.x * p.y;
  }
  if (area === 0) return null;
  const winding = Math.sign(area);

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let enter = 0;
  let leave = 1;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i];
    const q = polygon[(i + 1) % polygon.length];
    const inside = (x: number, y: number) => winding * ((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x));
    const start = inside(a.x, a.y);
    const change = inside(b.x, b.y) - start;
    if (change === 0) {
      if (start < 0) return null;
      continue;
    }
    const t = -start / change;
    if (change > 0) enter = Math.max(enter, t);
    else leave = Math.min(leave, t);
    if (enter >= leave) return null;
  }
  const at = (t: number): Point => ({ x: a.x + dx * t, y: a.y + dy * t });
  return [at(enter), at(leave)];
}
