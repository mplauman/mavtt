import { describe, expect, test } from "vitest";

import { makeBorder, makeGrid, makeMap, makeScene, makeToken } from "@/test/fixtures";
import { IDENTITY } from "../map/grid";
import { fromHex } from "../room/room";
import {
  autoFitTokenTransform,
  buildLibraryItems,
  bulkCollectionChanges,
  bulkDeleteSummary,
  commonTokenBorderId,
  filterLibraryItems,
  rangeSelectKeys,
  resizedTokenFit,
  selectionCollections,
  unborderedTokenFit,
} from "./library";

const TOKENS = [
  makeToken({
    id: "1",
    name: "Goblin",
    width: 1,
    height: 1,
    variants: [
      { id: "10", imageId: "aa", transform: [100, 0, 0, 0, 100, 0, 0, 0, 1] },
      { id: "11", imageId: "bb", transform: [80, 0, 10, 0, 80, 10, 0, 0, 1] },
    ],
    collections: ["Monsters", "Forest"],
  }),
  makeToken({
    id: "2",
    name: "Dragon",
    width: 2,
    height: 2,
    collections: [],
  }),
];

const MAPS = [
  makeMap({ id: "m1", name: "Tavern", grid: makeGrid(), collections: ["Town"] }),
  makeMap({ id: "m2", name: "Cave", grid: makeGrid(), collections: [] }),
];

const SCENES = [
  makeScene({ id: "s1", name: "Tavern Night", mapId: "m1", collections: ["Town"], placedCount: 3 }),
  makeScene({ id: "s2", name: "Empty Room", mapId: "m1", collections: [], placedCount: 0 }),
];

const BORDERS = [
  makeBorder({ id: "b1", name: "Gold Ring", maskMode: "flood" }),
  makeBorder({ id: "b2", name: "Silver Circle", maskMode: "circle" }),
];

const usage = (tokenId: string) =>
  tokenId === "1" ? { placements: 2, scenes: 1 } : { placements: 0, scenes: 0 };

describe("buildLibraryItems & filterLibraryItems", () => {
  const items = buildLibraryItems({ tokens: TOKENS, maps: MAPS, scenes: SCENES, borders: BORDERS, tokenUsage: usage });

  test("builds unified items with usage and variant subtitles", () => {
    expect(items.map((i) => [i.kind, i.name, i.subtitle, i.unused])).toEqual([
      ["token", "Goblin", "1×1 · 2 variants", false],
      ["token", "Dragon", "2×2", true],
      ["map", "Tavern", "2 scenes", false],
      ["map", "Cave", "No scenes", true],
      ["scene", "Tavern Night", "3 tokens", false],
      ["scene", "Empty Room", "Empty", true],
      ["border", "Gold Ring", "Auto mask", false],
      ["border", "Silver Circle", "Circle mask", false],
    ]);
  });

  test("filters by kind, status, collection, query, and sort", () => {
    expect(filterLibraryItems(items, { kind: "token" }).map((i) => i.name)).toEqual(["Goblin", "Dragon"]);
    expect(filterLibraryItems(items, { kind: "border" }).map((i) => i.name)).toEqual([
      "Gold Ring",
      "Silver Circle",
    ]);
    expect(filterLibraryItems(items, { status: "untagged" }).map((i) => i.name)).toEqual([
      "Dragon",
      "Cave",
      "Empty Room",
      "Gold Ring",
      "Silver Circle",
    ]);
    expect(filterLibraryItems(items, { status: "unused" }).map((i) => i.name)).toEqual([
      "Dragon",
      "Cave",
      "Empty Room",
    ]);
    expect(filterLibraryItems(items, { collection: "town" }).map((i) => i.name)).toEqual([
      "Tavern",
      "Tavern Night",
    ]);
    expect(filterLibraryItems(items, { query: "gob", sort: "name-asc" }).map((i) => i.name)).toEqual(["Goblin"]);
    expect(filterLibraryItems(items, { query: "border" }).map((i) => i.name)).toEqual([
      "Gold Ring",
      "Silver Circle",
    ]);
    expect(filterLibraryItems(items, { kind: "token", sort: "name-asc" }).map((i) => i.name)).toEqual([
      "Dragon",
      "Goblin",
    ]);
    expect(filterLibraryItems(items, { kind: "token", sort: "name-desc" }).map((i) => i.name)).toEqual([
      "Goblin",
      "Dragon",
    ]);
  });
});

describe("bulkCollectionChanges", () => {
  const items = buildLibraryItems({ tokens: TOKENS, maps: MAPS, scenes: SCENES, tokenUsage: usage });

  test("adds a tag non-destructively while preserving existing tags", () => {
    const delta = bulkCollectionChanges(items.slice(0, 3), { add: "Session 4" });
    expect(delta.tokenUpdates).toEqual([
      { id: "1", collections: ["Monsters", "Forest", "Session 4"] },
      { id: "2", collections: ["Session 4"] },
    ]);
    expect(delta.mapUpdates).toEqual([{ id: "m1", collections: ["Town", "Session 4"] }]);
    expect(delta.sceneUpdates).toEqual([]);
  });

  test("skips items that already have the tag case-insensitively", () => {
    const delta = bulkCollectionChanges([items[0]], { add: "monsters" });
    expect(delta.tokenUpdates).toEqual([]);
  });

  test("removes a tag case-insensitively only from items that have it", () => {
    const delta = bulkCollectionChanges(items, { remove: "town" });
    expect(delta.tokenUpdates).toEqual([]);
    expect(delta.mapUpdates).toEqual([{ id: "m1", collections: [] }]);
    expect(delta.sceneUpdates).toEqual([{ id: "s1", collections: [] }]);
  });

  test("selectionCollections lists sorted unique tags across selection", () => {
    expect(selectionCollections([items[0], items[2], items[4]])).toEqual(["Forest", "Monsters", "Town"]);
  });
});

describe("resizedTokenFit", () => {
  test("scales variant transforms proportionally to preserve framing across sizes", () => {
    const fit = resizedTokenFit(TOKENS[0], 2);
    expect(fit.width).toBe(2);
    expect(fit.height).toBe(2);
    expect(fit.fits).toEqual([
      { variantId: "10", transform: [50, 0, 0, 0, 50, 0, 0, 0, 1] },
      { variantId: "11", transform: [40, 0, 10, 0, 40, 10, 0, 0, 1] },
    ]);
  });

  test("scales sourceTransform when present on bordered variants", () => {
    const bordered = makeToken({
      id: "3",
      name: "Knight",
      width: 1,
      height: 1,
      variants: [
        {
          id: "30",
          imageId: "cc",
          transform: [200, 0, 10, 0, 200, 10, 0, 0, 1],
          sourceImageId: "dd",
          sourceTransform: [100, 0, 5, 0, 100, 5, 0, 0, 1],
          borderId: "7",
        },
      ],
    });
    const fit = resizedTokenFit(bordered, 2);
    expect(fit.fits).toEqual([
      {
        variantId: "30",
        transform: [100, 0, 10, 0, 100, 10, 0, 0, 1],
        sourceTransform: [50, 0, 5, 0, 50, 5, 0, 0, 1],
      },
    ]);
  });
});

describe("commonTokenBorderId & unborderedTokenFit", () => {
  const unbordered = makeToken({
    id: "1",
    name: "Goblin",
    variants: [{ id: "10", imageId: "aa", transform: [100, 0, 0, 0, 100, 0, 0, 0, 1] }],
  });
  const borderedA = makeToken({
    id: "2",
    name: "Knight",
    width: 2,
    height: 2,
    variants: [
      {
        id: "20",
        imageId: "bb",
        transform: [200, 0, 0, 0, 200, 0, 0, 0, 1],
        sourceImageId: "cc",
        sourceTransform: [80, 0, 4, 0, 80, 4, 0, 0, 1],
        borderId: "7",
      },
    ],
  });
  const mixedVariants = makeToken({
    id: "3",
    name: "Wizard",
    variants: [
      {
        id: "30",
        imageId: "dd",
        transform: [200, 0, 0, 0, 200, 0, 0, 0, 1],
        sourceImageId: "ee",
        sourceTransform: [90, 0, 0, 0, 90, 0, 0, 0, 1],
        borderId: "7",
      },
      {
        id: "31",
        imageId: "ff",
        transform: [70, 0, 0, 0, 70, 0, 0, 0, 1],
      },
    ],
  });

  test("commonTokenBorderId detects shared border, all unbordered, and mixed states", () => {
    expect(commonTokenBorderId([])).toBeUndefined();
    expect(commonTokenBorderId([unbordered])).toBeNull();
    expect(commonTokenBorderId([borderedA])).toBe("7");
    expect(commonTokenBorderId([unbordered, borderedA])).toBeUndefined();
    expect(commonTokenBorderId([mixedVariants])).toBeUndefined();
  });

  test("unborderedTokenFit restores source image and transform only for bordered variants", () => {
    expect(unborderedTokenFit(unbordered)).toBeNull();
    expect(unborderedTokenFit(mixedVariants)).toEqual({
      width: 1,
      height: 1,
      fits: [
        {
          variantId: "30",
          imageId: fromHex("ee"),
          transform: [90, 0, 0, 0, 90, 0, 0, 0, 1],
          sourceTransform: [90, 0, 0, 0, 90, 0, 0, 0, 1],
          borderId: null,
        },
        {
          variantId: "31",
          transform: [70, 0, 0, 0, 70, 0, 0, 0, 1],
        },
      ],
    });
  });
});

describe("bulkDeleteSummary", () => {
  const items = buildLibraryItems({ tokens: TOKENS, maps: MAPS, scenes: SCENES, borders: BORDERS, tokenUsage: usage });

  test("summarizes counts across tokens, maps, scenes, and borders", () => {
    expect(bulkDeleteSummary([items[0], items[2], items[5], items[6]], usage)).toEqual({
      tokens: 1,
      maps: 1,
      scenes: 1,
      borders: 1,
      placements: 2,
      affectedScenes: 3,
    });
  });
});

describe("rangeSelectKeys", () => {
  test("selects contiguous range regardless of direction", () => {
    const keys = ["a", "b", "c", "d", "e"];
    expect([...rangeSelectKeys(keys, "b", "d", new Set(["b"]))]).toEqual(["b", "c", "d"]);
    expect([...rangeSelectKeys(keys, "d", "b", new Set(["d"]))]).toEqual(["d", "b", "c"]);
  });
});

describe("autoFitTokenTransform", () => {
  test("falls back to identity when size is null", () => {
    expect(autoFitTokenTransform(null, 1)).toEqual(IDENTITY);
  });

  test("produces an invertible transform for valid image dimensions", () => {
    const matrix = autoFitTokenTransform({ width: 200, height: 100 }, 1);
    expect(matrix[0]).toBeGreaterThan(0);
    expect(matrix[4]).toBe(matrix[0]);
    expect(matrix[8]).toBe(1);
  });
});
