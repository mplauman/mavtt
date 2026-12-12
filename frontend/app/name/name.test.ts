import { beforeEach, expect, test } from "vitest";

import { cleanName, loadName, saveName } from "./name";

beforeEach(() => localStorage.clear());

test("remembers the saved name", () => {
  expect(loadName()).toBe("");
  saveName("Grog");
  expect(loadName()).toBe("Grog");
});

test("copes with storage that refuses", () => {
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  } as unknown as Storage;
  expect(loadName(broken)).toBe("");
  expect(() => saveName("Grog", broken)).not.toThrow();
});

test("trims names and rejects blank ones", () => {
  expect(cleanName("  Grog ")).toBe("Grog");
  expect(cleanName("   ")).toBeNull();
});
