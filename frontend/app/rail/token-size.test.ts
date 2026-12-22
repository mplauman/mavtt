import { expect, test } from "vitest";

import { IDENTITY, apply, gridToScreen } from "../map/grid";
import {
  PREVIEW_PX,
  PREVIEW_SQUARE_PX,
  SIZES,
  advanceSizing,
  canSkip,
  fittedTransform,
  footprintRect,
  isLastToken,
  isSized,
  keptTokens,
  setSize,
  sizeLabel,
  startResizing,
  startSizing,
} from "./token-size";

test("sizes read the way people write them", () => {
  expect(SIZES.map((s) => s.label)).toEqual(["½×½", "1×1", "2×2", "3×3", "4×4"]);
  expect(sizeLabel(2, 4)).toBe("2×4");
});

test("the footprint is framed in the middle of the preview, with the biggest filling it", () => {
  expect(footprintRect(2)).toEqual({
    x: PREVIEW_PX / 2 - PREVIEW_SQUARE_PX,
    y: PREVIEW_PX / 2 - PREVIEW_SQUARE_PX,
    width: 2 * PREVIEW_SQUARE_PX,
    height: 2 * PREVIEW_SQUARE_PX,
  });
  const biggest = SIZES[SIZES.length - 1]!.squares;
  expect(footprintRect(biggest)).toEqual({
    x: 0,
    y: 0,
    width: PREVIEW_PX,
    height: PREVIEW_PX,
  });
});

test("the fitted transform puts the footprint's corners on the frame's", () => {
  const camera = { x: 20, y: -40, scale: 0.25 };
  const rect = footprintRect(2);
  const toScreen = gridToScreen(camera, fittedTransform(camera, 2));

  const start = apply(toScreen, { x: 0, y: 0 });
  const end = apply(toScreen, { x: 2, y: 2 });
  expect(start?.x).toBeCloseTo(rect.x + 0.5);
  expect(start?.y).toBeCloseTo(rect.y + 0.5);
  expect(end?.x).toBeCloseTo(rect.x + rect.width + 0.5);
  expect(end?.y).toBeCloseTo(rect.y + rect.height + 0.5);
});

test("a drop steps through its images, at 1×1 until resized, leaving skipped ones out", () => {
  let drop = startSizing(["a", "b", "c"]);
  expect(drop.items.map((i) => i.squares)).toEqual([1, 1, 1]);

  drop = setSize(drop, 2);
  drop = advanceSizing(drop, IDENTITY);
  drop = advanceSizing(drop, IDENTITY, true);
  expect(isLastToken(drop)).toBe(true);
  drop = advanceSizing(drop, IDENTITY);

  expect(isSized(drop)).toBe(true);
  expect(keptTokens(drop).map((i) => [i.image, i.squares])).toEqual([
    ["a", 2],
    ["c", 1],
  ]);
});

test("new variants keep the token's size", () => {
  let drop = startSizing(["a", "b"], 2);
  drop = setSize(drop, 3);
  expect(drop.items.map((i) => i.squares)).toEqual([2, 2]);
  expect(canSkip(drop)).toBe(true);
});

test("resizing a token sizes every variant together, and skips none", () => {
  const fit = [2, 0, 0, 0, 2, 0, 0, 0, 1] as const;
  let drop = startResizing(
    [
      { image: "a", transform: fit },
      { image: "b", transform: IDENTITY },
    ],
    1,
  );
  expect(canSkip(drop)).toBe(false);
  drop = setSize(drop, 2);
  expect(drop.items.map((i) => [i.squares, i.transform])).toEqual([
    [2, fit],
    [2, IDENTITY],
  ]);
  expect(drop.startSquares).toBe(1);
});
