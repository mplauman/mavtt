import { expect, test } from "vitest";

import { SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, assetName, droppedId, guessTokenName, isDrag } from "./assets";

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
  expect(assetName(`${"x".repeat(63)} tail.png`)).toBe("x".repeat(63));
});

test("guesses capitalized English token names from filenames", () => {
  expect(guessTokenName("goblin-archer.png")).toBe("Goblin Archer");
  expect(guessTokenName("goblin_archer.webp")).toBe("Goblin Archer");
  expect(guessTokenName("GOBLIN_ARCHER.png")).toBe("Goblin Archer");
  expect(guessTokenName("goblinArcher.png")).toBe("Goblin Archer");
  expect(guessTokenName("GoblinArcher.png")).toBe("Goblin Archer");
  expect(guessTokenName("NPCGuard.png")).toBe("Npc Guard");
  expect(guessTokenName("knight_of_the_realm.png")).toBe("Knight of the Realm");
  expect(guessTokenName("the-goblin-king.jpg")).toBe("The Goblin King");
  expect(guessTokenName("lord.of.rings.png")).toBe("Lord of Rings");
  expect(guessTokenName(".png")).toBe("");
  expect(guessTokenName(`${"a-".repeat(40)}tail.png`).length).toBeLessThanOrEqual(64);
});

test("tells asset drags apart from each other and from file drags", () => {
  expect(isDrag(transfer([SCENE_DRAG_TYPE]), SCENE_DRAG_TYPE)).toBe(true);
  expect(isDrag(transfer([TOKEN_DRAG_TYPE]), SCENE_DRAG_TYPE)).toBe(false);
  expect(isDrag(transfer(["Files"]), TOKEN_DRAG_TYPE)).toBe(false);
  expect(isDrag(null, SCENE_DRAG_TYPE)).toBe(false);
});

test("reads the dropped asset's id, if it is one", () => {
  expect(droppedId(transfer([SCENE_DRAG_TYPE], { [SCENE_DRAG_TYPE]: "12" }), SCENE_DRAG_TYPE)).toBe("12");
  expect(droppedId(transfer([TOKEN_DRAG_TYPE], { [TOKEN_DRAG_TYPE]: "3" }), TOKEN_DRAG_TYPE)).toBe("3");
  expect(droppedId(transfer([SCENE_DRAG_TYPE], { [SCENE_DRAG_TYPE]: "0" }), SCENE_DRAG_TYPE)).toBeNull();
  expect(droppedId(transfer([SCENE_DRAG_TYPE], { [SCENE_DRAG_TYPE]: "x1" }), SCENE_DRAG_TYPE)).toBeNull();
  expect(droppedId(transfer(["Files"]), SCENE_DRAG_TYPE)).toBeNull();
});
