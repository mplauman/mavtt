import { expect, test } from "vitest";

import { type Grid } from "./grid";
import { rulerLabel, squaresBetween } from "./ruler";

// 50 px squares from (10, 20), each 5 ft.
const SQUARES: Grid = { transform: [50, 0, 10, 0, 50, 20, 0, 0, 1], show: false, distance: 5, unit: "ft" };

test("measures straight lines in grid squares", () => {
  expect(squaresBetween(SQUARES, { x: 10, y: 20 }, { x: 160, y: 20 })).toBe(3);
  expect(squaresBetween(SQUARES, { x: 10, y: 20 }, { x: 160, y: 220 })).toBe(5);
});

test("follows a rotated grid", () => {
  // Squares 100 px across, turned a quarter.
  const turned: Grid = { ...SQUARES, transform: [0, -100, 0, 100, 0, 0, 0, 0, 1] };
  expect(squaresBetween(turned, { x: 0, y: 0 }, { x: 0, y: 250 })).toBeCloseTo(2.5);
});

test("labels the length in the grid's unit, to one decimal place", () => {
  expect(rulerLabel(SQUARES, { from: { x: 10, y: 20 }, to: { x: 160, y: 20 } })).toBe("15 ft");
  expect(rulerLabel(SQUARES, { from: { x: 10, y: 20 }, to: { x: 60, y: 70 } })).toBe("7.1 ft");
  expect(rulerLabel(SQUARES, { from: { x: 10, y: 20 }, to: { x: 10, y: 20 } })).toBe("0 ft");
  const leagues: Grid = { ...SQUARES, distance: 10, unit: "leagues" };
  expect(rulerLabel(leagues, { from: { x: 10, y: 20 }, to: { x: 10, y: 50020 } })).toBe("10,000 leagues");
});

test("can't measure without a usable grid", () => {
  const flat: Grid = { ...SQUARES, transform: [0, 0, 0, 0, 0, 0, 0, 0, 1] };
  expect(rulerLabel(flat, { from: { x: 0, y: 0 }, to: { x: 1, y: 1 } })).toBeNull();
});
