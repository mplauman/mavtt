import { expect, test } from "vitest";

import {
  SCALES,
  advance,
  alignedTransform,
  cameraFor,
  isDone,
  isLast,
  isValidDistance,
  isValidUnit,
  kept,
  scaleOf,
  setCurrent,
  setScale,
  setShow,
  startDrop,
  startEdit,
} from "./align";
import { apply, gridToScreen } from "./grid";

test("the aligned transform puts grid lines where the dialog draws them", () => {
  const camera = { x: 30, y: -12, scale: 0.4 };
  const toScreen = gridToScreen(camera, alignedTransform(camera, 48));

  expect(apply(toScreen, { x: 0, y: 0 })).toEqual({ x: 0.5, y: 0.5 });
  const corner = apply(toScreen, { x: 3, y: 2 });
  expect(corner?.x).toBeCloseTo(3 * 48 + 0.5);
  expect(corner?.y).toBeCloseTo(2 * 48 + 0.5);
});

test("the aligned transform can start the grid at another corner", () => {
  const camera = { x: 30, y: -12, scale: 0.4 };
  const toScreen = gridToScreen(camera, alignedTransform(camera, 48, { x: 100, y: 200 }));

  const corner = apply(toScreen, { x: 1, y: 1 });
  expect(corner?.x).toBeCloseTo(100 + 48 + 0.5);
  expect(corner?.y).toBeCloseTo(200 + 48 + 0.5);
});

test("a closer zoom means smaller squares on the map", () => {
  expect(alignedTransform({ x: 0, y: 0, scale: 2 }, 48)[0]).toBe(24);
  expect(alignedTransform({ x: 0, y: 0, scale: 0.5 }, 48)[0]).toBe(96);
});

test("a drop starts at its first image, which becomes current, grids hidden in play", () => {
  const drop = startDrop(["a", "b"]);
  expect(drop.index).toBe(0);
  expect(drop.items.map((i) => i.current)).toEqual([true, false]);
  expect(drop.items.every((i) => !i.grid.show && !i.skipped)).toBe(true);
});

test("show grid applies to the image being aligned", () => {
  const drop = setShow(advance(startDrop(["a", "b"]), [2, 0, 0, 0, 2, 0, 0, 0, 1]), true);
  expect(drop.items.map((i) => i.grid.show)).toEqual([false, true]);
});

test("at most one image is made current", () => {
  let drop = advance(startDrop(["a", "b", "c"]), [2, 0, 0, 0, 2, 0, 0, 0, 1]);
  drop = setCurrent(drop, true);
  expect(drop.items.map((i) => i.current)).toEqual([false, true, false]);

  drop = setCurrent(drop, false);
  expect(drop.items.map((i) => i.current)).toEqual([false, false, false]);
});

test("stepping keeps each image's transform, leaves skipped ones out, and ends after the last", () => {
  const first = [2, 0, 0, 0, 2, 0, 0, 0, 1] as const;
  const second = [3, 0, 0, 0, 3, 0, 0, 0, 1] as const;
  let drop = startDrop(["a", "b", "c"]);
  drop = advance(drop, first);
  drop = advance(drop, second, true);
  expect(isLast(drop)).toBe(true);
  expect(isDone(drop)).toBe(false);
  drop = advance(drop, second);

  expect(isDone(drop)).toBe(true);
  expect(kept(drop).map((i) => [i.image, i.grid.transform])).toEqual([
    ["a", first],
    ["c", second],
  ]);
});

test("images start at 5ft squares, and the scale applies to the image being aligned", () => {
  let drop = startDrop(["a", "b"]);
  expect(drop.items.map((i) => scaleOf(i.grid)?.label)).toEqual(["5ft", "5ft"]);

  drop = setScale(advance(drop, [2, 0, 0, 0, 2, 0, 0, 0, 1]), SCALES[1]);

  expect(drop.items.map((i) => [i.grid.distance, i.grid.unit])).toEqual([
    [5, "ft"],
    [10, "ft"],
  ]);
});

test("a scale that isn't offered has no label", () => {
  const [item] = startDrop(["a"]).items;
  expect(scaleOf({ ...item.grid, distance: 3, unit: "leagues" })).toBeUndefined();
});

test("the camera an aligned transform came from can be found again", () => {
  const camera = { x: 30, y: -12, scale: 0.4 };
  const found = cameraFor(alignedTransform(camera, 48, { x: 100, y: 200 }), 48, { x: 100, y: 200 });

  expect(found?.x).toBeCloseTo(30);
  expect(found?.y).toBeCloseTo(-12);
  expect(found?.scale).toBeCloseTo(0.4);
});

test("transforms no camera could give have no camera", () => {
  expect(cameraFor([48, 1, 0, 0, 48, 0, 0, 0, 1])).toBeNull();
  expect(cameraFor([48, 0, 0, 0, 24, 0, 0, 0, 1])).toBeNull();
  expect(cameraFor([0, 0, 0, 0, 0, 0, 0, 0, 1])).toBeNull();
});

test("editing starts from the map's grid, without making it current", () => {
  const grid = { transform: [2, 0, 0, 0, 2, 0, 0, 0, 1] as const, show: true, distance: 10, unit: "ft" };
  expect(startEdit("map", grid)).toEqual({ items: [{ image: "map", grid, current: false, skipped: false }], index: 0 });
});

test("custom distance and unit validation matches backend rules", () => {
  expect(isValidDistance(1)).toBe(true);
  expect(isValidDistance(2.5)).toBe(true);
  expect(isValidDistance(0)).toBe(false);
  expect(isValidDistance(-5)).toBe(false);
  expect(isValidDistance(Number.NaN)).toBe(false);
  expect(isValidDistance(Number.POSITIVE_INFINITY)).toBe(false);

  expect(isValidUnit("'")).toBe(true);
  expect(isValidUnit("m")).toBe(true);
  expect(isValidUnit("a".repeat(16))).toBe(true);
  expect(isValidUnit("a".repeat(17))).toBe(false);
});

test("custom scale updates distance and unit", () => {
  const drop = setScale(startDrop(["a"]), { distance: 1.5, unit: "m" });
  expect(drop.items[0].grid.distance).toBe(1.5);
  expect(drop.items[0].grid.unit).toBe("m");
  expect(scaleOf(drop.items[0].grid)).toBeUndefined();
});
