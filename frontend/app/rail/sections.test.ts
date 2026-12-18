import { expect, test } from "vitest";

import { DEFAULT_SECTIONS, loadSections, saveSections } from "./sections";

test("sections start with only tokens open", () => {
  localStorage.clear();
  expect(loadSections()).toEqual({ scenes: false, maps: false, tokens: true });
});

test("saved sections are read back", () => {
  saveSections({ scenes: true, maps: true, tokens: false });
  expect(loadSections()).toEqual({ scenes: true, maps: true, tokens: false });
});

test("unreadable or partial saves fall back to the defaults", () => {
  localStorage.setItem("mavtt:rail-sections", "not json");
  expect(loadSections()).toEqual(DEFAULT_SECTIONS);
  localStorage.setItem("mavtt:rail-sections", JSON.stringify({ maps: true, tokens: "yes" }));
  expect(loadSections()).toEqual({ ...DEFAULT_SECTIONS, maps: true });
});
