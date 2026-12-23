import { expect, test } from "vitest";

import type { Grid } from "../map/grid";
import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";
import { collectSearchItems, searchAssets } from "./search";

const GRID: Grid = { transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" };
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

const token = (id: string, name: string, collections: string[] = []): TokenSummary => ({
  id,
  name,
  width: 1,
  height: 1,
  variants: [{ id: `v-${id}`, imageId: `img-${id}`, transform: [...IDENTITY] }],
  collections,
});

const scene = (id: string, name: string, mapId = "map-1", collections: string[] = []): SceneSummary => ({
  id,
  name,
  mapId,
  collections,
});

const map = (id: string, name: string, collections: string[] = []): MapSummary => ({
  id,
  name,
  grid: GRID,
  collections,
});

test("collectSearchItems normalizes tokens, scenes, and maps with untitled fallbacks", () => {
  const items = collectSearchItems({
    tokens: [token("1", "Goblin", ["Monsters"]), token("2", "", [])],
    scenes: [scene("10", "Tavern", "m1"), scene("11", "", "m2")],
    maps: [map("m1", "Cave"), map("m2", "")],
  });

  expect(items).toEqual([
    { kind: "token", id: "1", name: "Goblin", thumbId: "img-1", collections: ["Monsters"] },
    { kind: "token", id: "2", name: "Untitled token", thumbId: "img-2", collections: [] },
    { kind: "scene", id: "10", name: "Tavern", thumbId: "m1", collections: [] },
    { kind: "scene", id: "11", name: "Untitled scene", thumbId: "m2", collections: [] },
    { kind: "map", id: "m1", name: "Cave", thumbId: "m1", collections: [] },
    { kind: "map", id: "m2", name: "Untitled map", thumbId: "m2", collections: [] },
  ]);
});

test("empty query returns all assets in order", () => {
  const items = collectSearchItems({
    tokens: [token("1", "Goblin")],
    scenes: [scene("10", "Tavern")],
    maps: [map("m1", "Cave")],
  });
  expect(searchAssets(items, "   ").map((i) => i.id)).toEqual(["1", "10", "m1"]);
});

test("matches scene and map collections", () => {
  const items = collectSearchItems({
    tokens: [token("1", "Goblin", ["Monsters"])],
    scenes: [scene("10", "Tavern", "m1", ["Towns"])],
    maps: [map("m1", "Cave", ["Dungeons"]), map("m2", "Forest Road")],
  });

  expect(searchAssets(items, "Towns").map((i) => i.id)).toEqual(["10"]);
  expect(searchAssets(items, "Dungeons").map((i) => i.id)).toEqual(["m1"]);
});

test("matches by name, fuzzy subsequence, asset type, and token collections", () => {
  const items = collectSearchItems({
    tokens: [
      token("1", "Goblin Scout", ["Monsters", "Forest"]),
      token("2", "Owlbear", ["Boss", "Forest"]),
    ],
    scenes: [scene("10", "Dungeon Level 1", "m1")],
    maps: [map("m1", "Dark Cavern")],
  });

  expect(searchAssets(items, "gbln").map((i) => i.id)).toEqual(["1"]);
  expect(searchAssets(items, "boss").map((i) => i.id)).toEqual(["2"]);
  expect(searchAssets(items, "forest").map((i) => i.id)).toEqual(["1", "2"]);
  expect(searchAssets(items, "scene").map((i) => i.id)).toEqual(["10"]);
  expect(searchAssets(items, "map").map((i) => i.id)).toEqual(["m1"]);
  expect(searchAssets(items, "forest boss").map((i) => i.id)).toEqual(["2"]);
  expect(searchAssets(items, "dgn").map((i) => i.id)).toEqual(["10"]);
});

test("ranks exact and name matches above collection and type matches", () => {
  const items = collectSearchItems({
    tokens: [
      token("1", "Orc", ["Goblin"]),
      token("2", "Goblin King", []),
      token("3", "Goblin", []),
    ],
    maps: [map("m1", "Goblin Warren")],
  });

  expect(searchAssets(items, "goblin").map((i) => i.id)).toEqual(["3", "2", "m1", "1"]);
});
