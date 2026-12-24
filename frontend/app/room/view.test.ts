import { beforeEach, expect, test } from "vitest";

import {
  DEFAULT_VIEW,
  canEditFog,
  canSeeHidden,
  isGmView,
  loadView,
  parseView,
  saveView,
} from "./view";

beforeEach(() => localStorage.clear());

test("defaults to player view and remembers the saved view", () => {
  expect(loadView()).toBe(DEFAULT_VIEW);
  expect(loadView()).toBe("player");
  saveView("gm");
  expect(loadView()).toBe("gm");
  saveView("player");
  expect(loadView()).toBe("player");
});

test("falls back to player view for unknown stored values", () => {
  expect(parseView(null)).toBe("player");
  expect(parseView("")).toBe("player");
  expect(parseView("observer")).toBe("player");
  localStorage.setItem("mavtt:view", "admin");
  expect(loadView()).toBe("player");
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
  expect(loadView(broken)).toBe("player");
  expect(() => saveView("gm", broken)).not.toThrow();
});

test("reports view capabilities", () => {
  expect(isGmView("player")).toBe(false);
  expect(canSeeHidden("player")).toBe(false);
  expect(canEditFog("player")).toBe(false);

  expect(isGmView("gm")).toBe(true);
  expect(canSeeHidden("gm")).toBe(true);
  expect(canEditFog("gm")).toBe(true);
});
