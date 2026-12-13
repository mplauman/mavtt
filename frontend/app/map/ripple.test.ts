import { expect, test } from "vitest";

import { RIPPLE_DURATION_MS, activeRipples, rippleRings } from "./ripple";

test("rippleRings returns expanding, fading rings across the duration", () => {
  expect(rippleRings(-1)).toEqual([]);
  expect(rippleRings(RIPPLE_DURATION_MS)).toEqual([]);

  const early = rippleRings(50);
  expect(early).toHaveLength(1);
  expect(early[0].radius).toBeGreaterThan(6);
  expect(early[0].alpha).toBeLessThan(1);

  const mid = rippleRings(RIPPLE_DURATION_MS / 2);
  expect(mid).toHaveLength(2);
  expect(mid[0].radius).toBeGreaterThan(early[0].radius);
  expect(mid[0].radius).toBeGreaterThan(mid[1].radius);
  expect(mid[0].alpha).toBeLessThan(early[0].alpha);
});

test("activeRipples drops finished ripples", () => {
  const ripples = [
    { id: 1, x: 0, y: 0, startedAt: 100 },
    { id: 2, x: 10, y: 20, startedAt: 1000 },
  ];
  expect(activeRipples(ripples, 100 + RIPPLE_DURATION_MS)).toEqual([
    { id: 2, x: 10, y: 20, startedAt: 1000 },
  ]);
});
