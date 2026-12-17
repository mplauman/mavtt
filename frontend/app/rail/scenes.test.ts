import { expect, test } from "vitest";

import { SCENE_DRAG_TYPE, droppedScene, isSceneDrag, assetName } from "./scenes";

const transfer = (types: string[], data: Record<string, string> = {}) =>
  ({ types, getData: (type: string) => data[type] ?? "" }) as unknown as DataTransfer;

test("asset names come from file names, without the extension", () => {
  expect(assetName("Goblin Caves.png")).toBe("Goblin Caves");
  expect(assetName("  town.square.webp ")).toBe("town.square");
  expect(assetName("no-extension")).toBe("no-extension");
  expect(assetName(".png")).toBe("");
});

test("asset names are cut to 64 characters", () => {
  expect(assetName(`${"é".repeat(70)}.jpg`)).toBe("é".repeat(64));
  // Cutting never leaves trailing space.
  expect(assetName(`${"x".repeat(63)} tail.png`)).toBe("x".repeat(63));
});

test("tells scene drags from file drags", () => {
  expect(isSceneDrag(transfer([SCENE_DRAG_TYPE]))).toBe(true);
  expect(isSceneDrag(transfer(["Files"]))).toBe(false);
  expect(isSceneDrag(null)).toBe(false);
});

test("reads the dropped scene's id, if it is one", () => {
  expect(droppedScene(transfer([SCENE_DRAG_TYPE], { [SCENE_DRAG_TYPE]: "12" }))).toBe("12");
  expect(droppedScene(transfer([SCENE_DRAG_TYPE], { [SCENE_DRAG_TYPE]: "0" }))).toBeNull();
  expect(droppedScene(transfer([SCENE_DRAG_TYPE], { [SCENE_DRAG_TYPE]: "x1" }))).toBeNull();
  expect(droppedScene(transfer(["Files"]))).toBeNull();
});
