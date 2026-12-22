import { expect, test } from "vitest";

import { SQUARE_PX } from "./align";
import { gridOverlay } from "./grid-overlay";

test("grid lines start at the top-left corner by default", () => {
  expect(gridOverlay().backgroundPosition).toBe("0px 0px, 0px 0px, -1px 0px, 0px -1px");
  expect(gridOverlay().backgroundSize).toBe(`${SQUARE_PX}px ${SQUARE_PX}px`);
});

test("grid lines can pass through another corner", () => {
  expect(gridOverlay({ x: 180, y: 36 }).backgroundPosition).toBe("180px 36px, 180px 36px, 179px 36px, 180px 35px");
});

test("grid lines can use a different square size", () => {
  expect(gridOverlay({ x: 0, y: 0 }, 96).backgroundSize).toBe("96px 96px");
});
