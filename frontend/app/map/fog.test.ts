import { expect, test } from "vitest";

import {
  DEFAULT_FOG_RADIUS,
  EMPTY_FOG,
  type FogState,
  MAX_FOG_RADIUS,
  MIN_FOG_RADIUS,
  clampFogRadius,
  isFootprintCovered,
  isPointCovered,
  outerFogRects,
  sameFogState,
  simplifyPath,
  stepFogRadius,
} from "./fog";

test("clampFogRadius and stepFogRadius stay within bounds", () => {
  expect(clampFogRadius(Number.NaN)).toBe(DEFAULT_FOG_RADIUS);
  expect(clampFogRadius(1)).toBe(MIN_FOG_RADIUS);
  expect(clampFogRadius(1000)).toBe(MAX_FOG_RADIUS);

  const bigger = stepFogRadius(DEFAULT_FOG_RADIUS, 1);
  expect(bigger).toBeGreaterThan(DEFAULT_FOG_RADIUS);
  expect(stepFogRadius(MAX_FOG_RADIUS, 1)).toBe(MAX_FOG_RADIUS);
  expect(stepFogRadius(MIN_FOG_RADIUS, -1)).toBe(MIN_FOG_RADIUS);
});

test("simplifyPath removes colinear interior points and preserves corners", () => {
  const line = [
    { x: 0, y: 0 },
    { x: 10, y: 0.2 },
    { x: 20, y: -0.1 },
    { x: 30, y: 0 },
  ];
  expect(simplifyPath(line, 1)).toEqual([
    { x: 0, y: 0 },
    { x: 30, y: 0 },
  ]);

  const corner = [
    { x: 0, y: 0 },
    { x: 15, y: 20 },
    { x: 30, y: 0 },
  ];
  expect(simplifyPath(corner, 1)).toEqual(corner);
});

test("isPointCovered evaluates strokes in order over base fog_filled", () => {
  const fog: FogState = {
    filled: false,
    strokes: [
      { id: "1", reveal: false, radius: 20, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
      { id: "2", reveal: true, radius: 10, points: [{ x: 50, y: 0 }] },
    ],
  };

  expect(isPointCovered(EMPTY_FOG, { x: 10, y: 0 })).toBe(false);
  expect(isPointCovered(fog, { x: 10, y: 10 })).toBe(true);
  expect(isPointCovered(fog, { x: 50, y: 0 })).toBe(false);
  expect(isPointCovered(fog, { x: 50, y: 15 })).toBe(true);
  expect(isPointCovered(fog, { x: 200, y: 0 })).toBe(false);
});

test("isFootprintCovered requires center and all corners to be covered", () => {
  const fog: FogState = {
    filled: true,
    strokes: [{ id: "1", reveal: true, radius: 15, points: [{ x: 100, y: 100 }] }],
  };
  expect(
    isFootprintCovered(fog, [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 0, y: 20 },
    ]),
  ).toBe(true);
  expect(
    isFootprintCovered(fog, [
      { x: 90, y: 90 },
      { x: 150, y: 90 },
      { x: 150, y: 150 },
      { x: 90, y: 150 },
    ]),
  ).toBe(false);
});

test("sameFogState compares filled flag and strokes", () => {
  const a: FogState = { filled: true, strokes: [{ id: "1", reveal: true, radius: 16, points: [{ x: 1, y: 2 }] }] };
  const b: FogState = { filled: true, strokes: [{ id: "1", reveal: true, radius: 16, points: [{ x: 1, y: 2 }] }] };
  const c: FogState = { filled: false, strokes: a.strokes };
  expect(sameFogState(a, b)).toBe(true);
  expect(sameFogState(a, c)).toBe(false);
});

test("outerFogRects tiles viewport exterior around map without overlapping map bounds", () => {
  expect(outerFogRects({ width: 800, height: 600 }, { x: 100, y: 50, width: 400, height: 300 })).toEqual([
    { x: 0, y: 0, width: 800, height: 50 },
    { x: 0, y: 350, width: 800, height: 250 },
    { x: 0, y: 50, width: 100, height: 300 },
    { x: 500, y: 50, width: 300, height: 300 },
  ]);
  expect(outerFogRects({ width: 800, height: 600 }, { x: -100, y: -50, width: 1000, height: 800 })).toEqual([]);
  expect(outerFogRects({ width: 800, height: 600 }, { x: 900, y: 100, width: 200, height: 200 })).toEqual([
    { x: 0, y: 0, width: 800, height: 600 },
  ]);
});
