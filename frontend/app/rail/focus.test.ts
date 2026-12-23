import { beforeEach, expect, test } from "vitest";

import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";
import {
  DEFAULT_FOCUS,
  FOCUS_KEY,
  availableCollections,
  filterByCollection,
  filterTokens,
  focusLabel,
  loadFocus,
  resolveFocus,
  saveFocus,
} from "./focus";

const token = (id: string, collections: string[] = []): TokenSummary => ({
  id,
  name: `Token ${id}`,
  width: 1,
  height: 1,
  variants: [{ id: `v-${id}`, imageId: `img-${id}`, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1] }],
  collections,
});

const scene = (id: string, collections: string[] = []): SceneSummary => ({
  id,
  name: `Scene ${id}`,
  mapId: `map-${id}`,
  collections,
});

const map = (id: string, collections: string[] = []): MapSummary => ({
  id,
  name: `Map ${id}`,
  grid: { transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" },
  collections,
});

beforeEach(() => {
  localStorage.clear();
});

test("focus defaults to all and persists across saves", () => {
  expect(loadFocus()).toEqual(DEFAULT_FOCUS);

  saveFocus({ kind: "in-scene" });
  expect(loadFocus()).toEqual({ kind: "in-scene" });

  saveFocus({ kind: "collection", name: "Monsters" });
  expect(loadFocus()).toEqual({ kind: "collection", name: "Monsters" });
});

test("unreadable or invalid saved focus falls back to all", () => {
  localStorage.setItem(FOCUS_KEY, "not json");
  expect(loadFocus()).toEqual(DEFAULT_FOCUS);

  localStorage.setItem(FOCUS_KEY, JSON.stringify({ kind: "collection", name: "   " }));
  expect(loadFocus()).toEqual(DEFAULT_FOCUS);

  localStorage.setItem(FOCUS_KEY, JSON.stringify({ kind: "unknown" }));
  expect(loadFocus()).toEqual(DEFAULT_FOCUS);
});

test("availableCollections counts unique tokens per collection sorted case-insensitively", () => {
  const tokens = [
    token("1", ["Undead", "Boss"]),
    token("2", ["undead", "NPC"]),
    token("3", ["Boss", "boss"]),
    token("4", []),
  ];

  expect(availableCollections(tokens)).toEqual([
    { name: "Boss", count: 2 },
    { name: "NPC", count: 1 },
    { name: "Undead", count: 2 },
  ]);
});

test("filterTokens filters by all, in-scene, and collection", () => {
  const tokens = [
    token("1", ["Monsters"]),
    token("2", ["NPCs"]),
    token("3", ["Monsters", "Boss"]),
  ];
  const inScene = new Set(["2", "3"]);

  expect(filterTokens(tokens, { kind: "all" }, inScene).map((t) => t.id)).toEqual(["1", "2", "3"]);
  expect(filterTokens(tokens, { kind: "in-scene" }, inScene).map((t) => t.id)).toEqual(["2", "3"]);
  expect(filterTokens(tokens, { kind: "collection", name: "monsters" }, inScene).map((t) => t.id)).toEqual(["1", "3"]);
});

test("filterTokens and resolveFocus fall back to all when a saved collection disappears", () => {
  const tokens = [token("1", ["NPCs"]), token("2", [])];
  const missing = { kind: "collection", name: "Monsters" } as const;

  expect(resolveFocus(missing, tokens)).toEqual(DEFAULT_FOCUS);
  expect(filterTokens(tokens, missing, new Set()).map((t) => t.id)).toEqual(["1", "2"]);
});

test("focusLabel formats each focus kind", () => {
  expect(focusLabel({ kind: "all" })).toBe("All");
  expect(focusLabel({ kind: "in-scene" })).toBe("In Scene");
  expect(focusLabel({ kind: "collection", name: "Monsters" })).toBe("Monsters");
});

test("availableCollections, resolveFocus, and filterByCollection include scenes and maps", () => {
  const tokens = [token("1", ["Monsters"])];
  const scenes = [scene("10", ["Act 1", "Monsters"]), scene("11", [])];
  const maps = [map("m1", ["Act 1"]), map("m2", ["Dungeons"])];

  expect(availableCollections(tokens, scenes, maps)).toEqual([
    { name: "Act 1", count: 2 },
    { name: "Dungeons", count: 1 },
    { name: "Monsters", count: 2 },
  ]);
  expect(resolveFocus({ kind: "collection", name: "dungeons" }, tokens, scenes, maps)).toEqual({
    kind: "collection",
    name: "Dungeons",
  });
  expect(filterByCollection(scenes, { kind: "collection", name: "act 1" }).map((s) => s.id)).toEqual(["10"]);
  expect(filterByCollection(maps, { kind: "collection", name: "act 1" }).map((m) => m.id)).toEqual(["m1"]);
  expect(filterByCollection(scenes, { kind: "in-scene" }).map((s) => s.id)).toEqual(["10", "11"]);
});
