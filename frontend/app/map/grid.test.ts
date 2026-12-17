import { expect, test } from "vitest";

import {
  FULL_SPACING_PX,
  IDENTITY,
  type Matrix,
  MIN_SPACING_PX,
  apply,
  clipToConvex,
  gridLines,
  gridToScreen,
  invert,
  multiply,
  toMatrix,
} from "./grid";

/** Squares 50 px wide, starting 10 px right and 20 px down. */
const SQUARES: Matrix = [50, 0, 10, 0, 50, 20, 0, 0, 1];
const camera = { x: 100, y: 200, scale: 2 };

const close = (actual: readonly number[], expected: readonly number[]) =>
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i]));

test("applies a transform to a point", () => {
  expect(apply(SQUARES, { x: 2, y: 3 })).toEqual({ x: 110, y: 170 });
  expect(apply([1, 0, 0, 0, 1, 0, 0, 0, 2], { x: 4, y: 6 })).toEqual({ x: 2, y: 3 });
});

test("points at or behind the horizon have no position", () => {
  const perspective: Matrix = [1, 0, 0, 0, 1, 0, 0, 1, 0];
  expect(apply(perspective, { x: 1, y: 0 })).toBeNull();
  expect(apply(perspective, { x: 1, y: -1 })).toBeNull();
});

test("multiplying applies the right-hand matrix first", () => {
  const scale: Matrix = [2, 0, 0, 0, 2, 0, 0, 0, 1];
  const shift: Matrix = [1, 0, 5, 0, 1, 7, 0, 0, 1];
  expect(apply(multiply(shift, scale), { x: 1, y: 1 })).toEqual({ x: 7, y: 9 });
  expect(apply(multiply(scale, shift), { x: 1, y: 1 })).toEqual({ x: 12, y: 16 });
});

test("inverts a transform", () => {
  const skewed: Matrix = [3, 1, 4, 0.5, 2, -1, 0.001, 0.002, 1];
  close(multiply(skewed, invert(skewed)!), IDENTITY);
  expect(invert([1, 2, 0, 2, 4, 0, 0, 0, 1])).toBeNull();
});

test("grid to screen is the transform, then the camera", () => {
  // Grid (1, 1) is map (60, 70), drawn at (100 + 120, 200 + 140).
  expect(apply(gridToScreen(camera, SQUARES), { x: 1, y: 1 })).toEqual({ x: 220, y: 340 });
});

test("reads transforms from the wire, falling back to identity", () => {
  expect(toMatrix([...SQUARES])).toEqual(SQUARES);
  expect(toMatrix([])).toEqual(IDENTITY);
  expect(toMatrix([1, 2, 3])).toEqual(IDENTITY);
  expect(toMatrix([NaN, 0, 0, 0, 1, 0, 0, 0, 1])).toEqual(IDENTITY);
});

test("clips a segment to a convex polygon in either winding", () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];
  const expected = [
    { x: 0, y: 5 },
    { x: 10, y: 5 },
  ];
  expect(clipToConvex({ x: -5, y: 5 }, { x: 20, y: 5 }, square)).toEqual(expected);
  expect(clipToConvex({ x: -5, y: 5 }, { x: 20, y: 5 }, [...square].reverse())).toEqual(expected);
  expect(clipToConvex({ x: -5, y: 20 }, { x: 20, y: 20 }, square)).toBeNull();
});

test("draws a line at every whole grid number across the visible map", () => {
  // A 200×100 map drawn at natural size, all on screen.
  const lines = gridLines(SQUARES, { x: 0, y: 0, scale: 1 }, { width: 200, height: 100 }, { width: 400, height: 400 });
  expect(lines.alpha).toBe(1);
  // Vertical lines at map x = 10, 60, 110, 160; horizontal at y = 20, 70.
  expect(lines.segments).toEqual([
    [{ x: 10, y: 0 }, { x: 10, y: 100 }],
    [{ x: 60, y: 0 }, { x: 60, y: 100 }],
    [{ x: 110, y: 0 }, { x: 110, y: 100 }],
    [{ x: 160, y: 0 }, { x: 160, y: 100 }],
    [{ x: 0, y: 20 }, { x: 200, y: 20 }],
    [{ x: 0, y: 70 }, { x: 200, y: 70 }],
  ]);
});

test("draws only the lines on screen, in screen pixels", () => {
  // Zoomed in 2× on the map's top-left corner: map (0..100, 0..50) is visible.
  const lines = gridLines(SQUARES, { x: 0, y: 0, scale: 2 }, { width: 200, height: 100 }, { width: 200, height: 100 });
  expect(lines.segments).toEqual([
    [{ x: 20, y: 0 }, { x: 20, y: 100 }],
    [{ x: 120, y: 0 }, { x: 120, y: 100 }],
    [{ x: 0, y: 40 }, { x: 200, y: 40 }],
  ]);
});

test("fades lines out as squares shrink on screen", () => {
  const image = { width: 1000, height: 1000 };
  const view = { width: 100, height: 100 };
  const at = (px: number) => gridLines(IDENTITY, { x: 0, y: 0, scale: px }, image, view);
  expect(at(MIN_SPACING_PX - 1).segments).toEqual([]);
  expect(at((MIN_SPACING_PX + FULL_SPACING_PX) / 2).alpha).toBeCloseTo(0.5);
  expect(at(FULL_SPACING_PX).alpha).toBe(1);
});

test("draws nothing when the map is off screen", () => {
  const lines = gridLines(SQUARES, { x: 1000, y: 0, scale: 1 }, { width: 200, height: 100 }, { width: 400, height: 400 });
  expect(lines.segments).toEqual([]);
});

test("draws nothing where the visible map crosses the horizon", () => {
  // w = 1 - x / 100 reaches zero halfway across the 200 px map.
  const toGrid: Matrix = [1, 0, 0, 0, 1, 0, -0.01, 0, 1];
  const transform = invert(toGrid)!;
  const lines = gridLines(transform, { x: 0, y: 0, scale: 1 }, { width: 200, height: 100 }, { width: 400, height: 400 });
  expect(lines.segments).toEqual([]);
});

test("follows a rotated grid, clipped to the map", () => {
  // Squares 20 px wide, turned 45°, centred on the 100×100 map.
  const c = Math.SQRT1_2 * 20;
  const rotated: Matrix = [c, -c, 50, c, c, 50, 0, 0, 1];
  const lines = gridLines(rotated, { x: 0, y: 0, scale: 1 }, { width: 100, height: 100 }, { width: 100, height: 100 });
  expect(lines.segments.length).toBeGreaterThan(0);
  for (const [a, b] of lines.segments) {
    for (const p of [a, b]) {
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x).toBeLessThanOrEqual(100 + 1e-9);
      expect(p.y).toBeGreaterThanOrEqual(-1e-9);
      expect(p.y).toBeLessThanOrEqual(100 + 1e-9);
    }
  }
  // The grid line through the centre runs corner to corner.
  expect(lines.segments).toContainEqual([
    expect.objectContaining({ x: expect.closeTo(0), y: expect.closeTo(0) }),
    expect.objectContaining({ x: expect.closeTo(100), y: expect.closeTo(100) }),
  ]);
});
