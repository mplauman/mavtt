import type { Point, Size } from "./camera";

export type FogPoint = { x: number; y: number };

export type FogStroke = {
  id: string;
  reveal: boolean;
  radius: number;
  points: FogPoint[];
};

export type FogState = {
  filled: boolean;
  strokes: FogStroke[];
};

export const EMPTY_FOG: FogState = { filled: false, strokes: [] };

export const DEFAULT_FOG_RADIUS = 64;
export const MIN_FOG_RADIUS = 16;
export const MAX_FOG_RADIUS = 512;
export const FOG_RADIUS_STEP = 1.25;

export function clampFogRadius(radius: number): number {
  if (!Number.isFinite(radius)) return DEFAULT_FOG_RADIUS;
  return Math.round(Math.min(MAX_FOG_RADIUS, Math.max(MIN_FOG_RADIUS, radius)));
}

export function stepFogRadius(radius: number, direction: -1 | 1): number {
  const next = direction > 0 ? radius * FOG_RADIUS_STEP : radius / FOG_RADIUS_STEP;
  const clamped = clampFogRadius(next);
  if (clamped === radius) {
    return clampFogRadius(radius + direction);
  }
  return clamped;
}

function pointToSegmentDistanceSq(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const px = p.x - a.x;
    const py = p.y - a.y;
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  const px = p.x - projX;
  const py = p.y - projY;
  return px * px + py * py;
}

function rdp(points: readonly FogPoint[], toleranceSq: number, out: FogPoint[]): void {
  if (points.length <= 2) {
    out.push(...points);
    return;
  }
  const first = points[0];
  const last = points[points.length - 1];
  let maxDistSq = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const distSq = pointToSegmentDistanceSq(points[i], first, last);
    if (distSq > maxDistSq) {
      maxDistSq = distSq;
      index = i;
    }
  }
  if (maxDistSq > toleranceSq) {
    const left: FogPoint[] = [];
    const right: FogPoint[] = [];
    rdp(points.slice(0, index + 1), toleranceSq, left);
    rdp(points.slice(index), toleranceSq, right);
    out.push(...left.slice(0, -1), ...right);
  } else {
    out.push(first, last);
  }
}

/** Simplify a polyline with Ramer-Douglas-Peucker, preserving endpoints. */
export function simplifyPath(points: readonly FogPoint[], tolerance: number): FogPoint[] {
  if (points.length <= 2 || tolerance <= 0) return points.map((p) => ({ x: p.x, y: p.y }));
  const out: FogPoint[] = [];
  rdp(points, tolerance * tolerance, out);
  return out;
}

export function strokeHitsPoint(stroke: FogStroke, point: Point): boolean {
  const rSq = stroke.radius * stroke.radius;
  const { points } = stroke;
  if (points.length === 0) return false;
  if (points.length === 1) {
    const dx = point.x - points[0].x;
    const dy = point.y - points[0].y;
    return dx * dx + dy * dy <= rSq;
  }
  for (let i = 0; i < points.length - 1; i++) {
    if (pointToSegmentDistanceSq(point, points[i], points[i + 1]) <= rSq) {
      return true;
    }
  }
  return false;
}

export function isPointCovered(fog: FogState, point: Point): boolean {
  for (let i = fog.strokes.length - 1; i >= 0; i--) {
    const stroke = fog.strokes[i];
    if (strokeHitsPoint(stroke, point)) {
      return !stroke.reveal;
    }
  }
  return fog.filled;
}

/**
 * Returns true if the token footprint (center and 4 corners) is completely covered by fog.
 * Partially uncovered footprints remain visible so the fog layer occludes only the covered portion.
 */
export function isFootprintCovered(fog: FogState, corners: readonly Point[]): boolean {
  if (corners.length === 0) return false;
  if (!fog.filled && fog.strokes.length === 0) return false;
  const cx = corners.reduce((sum, p) => sum + p.x, 0) / corners.length;
  const cy = corners.reduce((sum, p) => sum + p.y, 0) / corners.length;
  if (!isPointCovered(fog, { x: cx, y: cy })) return false;
  return corners.every((corner) => isPointCovered(fog, corner));
}

/**
 * Returns non-overlapping screen-space rectangles covering the viewport outside `map`,
 * so `fog.filled` extends infinitely into the void without double-darkening the map.
 */
export function outerFogRects(view: Size, map: Point & Size): (Point & Size)[] {
  if (view.width <= 0 || view.height <= 0) return [];
  const left = Math.max(0, Math.min(view.width, map.x));
  const top = Math.max(0, Math.min(view.height, map.y));
  const right = Math.max(0, Math.min(view.width, map.x + map.width));
  const bottom = Math.max(0, Math.min(view.height, map.y + map.height));
  if (right <= left || bottom <= top) {
    return [{ x: 0, y: 0, width: view.width, height: view.height }];
  }
  const rects: (Point & Size)[] = [];
  if (top > 0) rects.push({ x: 0, y: 0, width: view.width, height: top });
  if (bottom < view.height) rects.push({ x: 0, y: bottom, width: view.width, height: view.height - bottom });
  const midHeight = bottom - top;
  if (left > 0) rects.push({ x: 0, y: top, width: left, height: midHeight });
  if (right < view.width) rects.push({ x: right, y: top, width: view.width - right, height: midHeight });
  return rects;
}

export function sameFogState(a: FogState, b: FogState): boolean {
  if (a.filled !== b.filled || a.strokes.length !== b.strokes.length) return false;
  return a.strokes.every((s, i) => {
    const o = b.strokes[i];
    return (
      s.id === o.id &&
      s.reveal === o.reveal &&
      s.radius === o.radius &&
      s.points.length === o.points.length &&
      s.points.every((p, j) => p.x === o.points[j].x && p.y === o.points[j].y)
    );
  });
}
