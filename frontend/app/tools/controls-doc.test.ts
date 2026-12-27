import { expect, test } from "vitest";

import { CONTROLS_DOC } from "@/gen/controls";

import { parseControlsDoc } from "./../../scripts/controls-doc.mjs";

test("generated CONTROLS_DOC includes Keyboard and Other sections from docs/controls.md", () => {
  expect(CONTROLS_DOC.title).toBe("Controls");
  expect(CONTROLS_DOC.keyboard).toContainEqual({ key: "`` ` ``", action: "Fit map" });
  expect(CONTROLS_DOC.keyboard).toContainEqual({ key: "`?`", action: "Show controls" });
  expect(CONTROLS_DOC.other).toContainEqual({ label: "Double-click map", action: "Ping" });
});

test("parseControlsDoc throws when the ## Keyboard cheatsheet section is missing", () => {
  expect(() => parseControlsDoc("# Controls\n\n## Other\n\n- **Ping** — Double-click\n")).toThrow(
    /## Keyboard/,
  );
});

test("parseControlsDoc throws when ## Keyboard has no table rows", () => {
  expect(() =>
    parseControlsDoc("# Controls\n\n## Keyboard\n\n| Key | Action |\n| --- | --- |\n"),
  ).toThrow(/non-empty markdown table/);
});
