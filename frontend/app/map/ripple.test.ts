import { expect, test } from "vitest";

import {
  RIPPLE_DURATION_MS,
  activeRipples,
  averageLuminance,
  polarity,
  rippleRings,
  sampleFrame,
} from "./ripple";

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

const pixel = (r: number, g: number, b: number, a = 255) => [r, g, b, a];

test("averageLuminance measures pixels over the background", () => {
  expect(averageLuminance(pixel(255, 255, 255), 0)).toBeCloseTo(1);
  expect(averageLuminance(pixel(0, 0, 0), 0xffffff)).toBeCloseTo(0);
  expect(averageLuminance([...pixel(255, 255, 255), ...pixel(0, 0, 0)], 0)).toBeCloseTo(0.5);
  expect(averageLuminance(pixel(0, 0, 0, 0), 0xffffff)).toBeCloseTo(1);
  expect(averageLuminance(pixel(255, 255, 255, 128), 0)).toBeCloseTo(0.2158, 3);
  expect(averageLuminance([], 0xffffff)).toBeCloseTo(1);
  expect(averageLuminance(pixel(0, 255, 0), 0)).toBeCloseTo(0.7152);
});

test("polarity puts a light core on dark ground and a dark core on bright ground", () => {
  expect(polarity(averageLuminance([], 0x1e1e1e))).toBe("light");
  expect(polarity(0.45)).toBe("light");
  expect(polarity(0.46)).toBe("dark");
  expect(polarity(averageLuminance(pixel(240, 240, 240), 0))).toBe("dark");
});

test("sampleFrame covers the same screen area at any zoom, at a few pixels", () => {
  const near = sampleFrame({ x: 100, y: 50 }, 1);
  expect(near).toEqual({ x: 88, y: 38, size: 24, resolution: 8 / 24 });
  const far = sampleFrame({ x: 100, y: 50 }, 0.25);
  expect(far.size).toBe(96);
  expect(far.size * far.resolution).toBeCloseTo(8);
  const close = sampleFrame({ x: 100, y: 50 }, 10);
  expect(close.size).toBe(8);
  expect(close.resolution).toBe(1);
});
