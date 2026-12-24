import { expect, test } from "vitest";

import { TEST_SQUARES } from "@/test/fixtures";
import { IDENTITY, type Matrix, apply } from "./grid";
import { affineParts, footprintCorners, onFootprint, placedMatrix, touchesRect } from "./placed";

const SQUARES = TEST_SQUARES;

const GOBLIN = { width: 1, height: 1, transform: [120, 0, 40, 0, 120, 40, 0, 0, 1] as Matrix };

const close = (p: { x: number; y: number } | null, x: number, y: number) => {
  expect(p?.x).toBeCloseTo(x);
  expect(p?.y).toBeCloseTo(y);
};

test("a token's footprint is centred on its spot, one square per square", () => {
  const m = placedMatrix(SQUARES, GOBLIN, { x: 135, y: 145 })!;

  close(apply(m, { x: 40, y: 40 }), 110, 120);
  close(apply(m, { x: 160, y: 160 }), 160, 170);
});

test("a larger token covers more squares", () => {
  const ogre = { width: 2, height: 2, transform: [60, 0, 40, 0, 60, 40, 0, 0, 1] as Matrix };
  const m = placedMatrix(SQUARES, ogre, { x: 135, y: 145 })!;

  close(apply(m, { x: 40, y: 40 }), 85, 95);
  close(apply(m, { x: 160, y: 160 }), 185, 195);
});

test("tokens follow the grid's size, not the image's", () => {
  const bigSquares: Matrix = [100, 0, 0, 0, 100, 0, 0, 0, 1];
  const m = placedMatrix(bigSquares, GOBLIN, { x: 500, y: 500 })!;
  close(apply(m, { x: 40, y: 40 }), 450, 450);
  close(apply(m, { x: 160, y: 160 }), 550, 550);
});

test("unusable transforms can't be drawn", () => {
  const flat: Matrix = [1, 2, 0, 2, 4, 0, 0, 0, 1];
  expect(placedMatrix(flat, GOBLIN, { x: 0, y: 0 })).toBeNull();
  expect(placedMatrix(SQUARES, { ...GOBLIN, transform: flat }, { x: 0, y: 0 })).toBeNull();
});

test("affine parts split scale and position", () => {
  expect(affineParts([2, 0, 5, 0, 3, 7, 0, 0, 1])).toEqual({
    x: 5,
    y: 7,
    scale: { x: 2, y: 3 },
    rotation: 0,
    skew: { x: 0, y: 0 },
  });
});

test("affine parts find a rotation", () => {
  const turn = Math.PI / 6;
  const parts = affineParts([2 * Math.cos(turn), -2 * Math.sin(turn), 0, 2 * Math.sin(turn), 2 * Math.cos(turn), 0, 0, 0, 1])!;
  expect(parts.rotation).toBeCloseTo(turn);
  expect(parts.scale.x).toBeCloseTo(2);
  expect(parts.scale.y).toBeCloseTo(2);
  expect(parts.skew).toEqual({ x: 0, y: 0 });
});

test("perspective can't be shown as affine parts", () => {
  expect(affineParts([1, 0, 0, 0, 1, 0, 0.001, 0, 1])).toBeNull();
  expect(affineParts(IDENTITY)).not.toBeNull();
});

test("a token is grabbed by its footprint, sized by the grid", () => {
  const ogre = { width: 2, height: 2, transform: IDENTITY };
  const at = { x: 135, y: 145 };
  expect(onFootprint(SQUARES, ogre, at, at)).toBe(true);
  expect(onFootprint(SQUARES, ogre, at, { x: 85, y: 195 })).toBe(true);
  expect(onFootprint(SQUARES, ogre, at, { x: 84, y: 145 })).toBe(false);
  expect(onFootprint(SQUARES, ogre, at, { x: 135, y: 196 })).toBe(false);
});

test("nothing is on the footprint of a token under a grid that can't be inverted", () => {
  const flat: Matrix = [0, 0, 0, 0, 0, 0, 0, 0, 1];
  expect(onFootprint(flat, GOBLIN, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(false);
});

test("a footprint's corners are its squares' corners on the map", () => {
  expect(footprintCorners(SQUARES, { ...GOBLIN, width: 2 }, { x: 60, y: 45 })).toEqual([
    { x: 10, y: 20 },
    { x: 110, y: 20 },
    { x: 110, y: 70 },
    { x: 10, y: 70 },
  ]);
  expect(footprintCorners([0, 0, 0, 0, 0, 0, 0, 0, 1], GOBLIN, { x: 0, y: 0 })).toBeNull();
});

const SQUARE = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

test("a rectangle touches a footprint it covers, overlaps, crosses or sits inside", () => {
  expect(touchesRect(SQUARE, { x: -5, y: -5 }, { x: 15, y: 15 })).toBe(true);
  expect(touchesRect(SQUARE, { x: 8, y: 8 }, { x: 20, y: 20 })).toBe(true);
  expect(touchesRect(SQUARE, { x: -5, y: 4 }, { x: 15, y: 6 })).toBe(true);
  expect(touchesRect(SQUARE, { x: 4, y: 4 }, { x: 6, y: 6 })).toBe(true);
  // Dragged up and to the left.
  expect(touchesRect(SQUARE, { x: 20, y: 20 }, { x: 8, y: 8 })).toBe(true);
  expect(touchesRect(SQUARE, { x: 11, y: 0 }, { x: 20, y: 20 })).toBe(false);
});

test("a rectangle touches a turned footprint only where it reaches it", () => {
  const diamond = [
    { x: 5, y: 0 },
    { x: 10, y: 5 },
    { x: 5, y: 10 },
    { x: 0, y: 5 },
  ];
  expect(touchesRect(diamond, { x: 0, y: 0 }, { x: 2, y: 2 })).toBe(false);
  expect(touchesRect(diamond, { x: 0, y: 0 }, { x: 4, y: 4 })).toBe(true);
});
