import { expect, test } from "vitest";

import {
  type Camera,
  MAX_SCALE,
  MIN_SCALE,
  type Point,
  cameraCenter,
  centerOn,
  centerVoid,
  fit,
  flyCamera,
  mapToScreen,
  pan,
  pinch,
  screenToMap,
  wheelFactor,
  zoomAt,
  zoomByPixel,
} from "./camera";

const toScreen = (c: Camera, p: Point): Point => ({ x: p.x * c.scale + c.x, y: p.y * c.scale + c.y });

test("fit shrinks a large image to the view and centres it", () => {
  expect(fit({ width: 4000, height: 2000 }, { width: 1000, height: 1000 })).toEqual({
    x: 0,
    y: 250,
    scale: 0.25,
  });
});

test("fit does not enlarge a small image", () => {
  expect(fit({ width: 200, height: 100 }, { width: 1000, height: 1000 })).toEqual({
    x: 400,
    y: 450,
    scale: 1,
  });
});

test("pan moves by the screen offset", () => {
  expect(pan({ x: 10, y: 20, scale: 2 }, 5, -5)).toEqual({ x: 15, y: 15, scale: 2 });
});

test("zoomAt keeps the point under the cursor fixed", () => {
  const camera = { x: 30, y: -40, scale: 0.5 };
  const cursor = { x: 300, y: 200 };
  const mapPoint = { x: (cursor.x - camera.x) / camera.scale, y: (cursor.y - camera.y) / camera.scale };

  const zoomed = zoomAt(camera, cursor, 3);

  expect(zoomed.scale).toBeCloseTo(1.5);
  const after = toScreen(zoomed, mapPoint);
  expect(after.x).toBeCloseTo(cursor.x);
  expect(after.y).toBeCloseTo(cursor.y);
});

test("zoomAt clamps the scale and still keeps the cursor fixed", () => {
  const camera = { x: 0, y: 0, scale: 1 };
  const cursor = { x: 100, y: 100 };

  const tooFar = zoomAt(camera, cursor, 1000);
  expect(tooFar.scale).toBe(MAX_SCALE);
  expect(toScreen(tooFar, cursor)).toEqual(cursor);

  expect(zoomAt(camera, cursor, 0.0001).scale).toBe(MIN_SCALE);
});

test("wheelFactor zooms in on scroll up and out on scroll down", () => {
  expect(wheelFactor(-100)).toBeGreaterThan(1);
  expect(wheelFactor(100)).toBeLessThan(1);
  expect(wheelFactor(100) * wheelFactor(-100)).toBeCloseTo(1);
});

test("pinch follows the fingers' midpoint and spread", () => {
  const camera = { x: 0, y: 0, scale: 1 };
  const from: [Point, Point] = [{ x: 100, y: 100 }, { x: 200, y: 100 }];
  const to: [Point, Point] = [{ x: 100, y: 200 }, { x: 300, y: 200 }];

  const result = pinch(camera, from, to);

  expect(result.scale).toBeCloseTo(2);
  const after = toScreen(result, { x: 150, y: 100 });
  expect(after.x).toBeCloseTo(200);
  expect(after.y).toBeCloseTo(200);
});

test("pinch with fingers on the same spot only pans", () => {
  const p = { x: 50, y: 50 };
  expect(pinch({ x: 0, y: 0, scale: 1 }, [p, p], [{ x: 60, y: 50 }, { x: 60, y: 50 }])).toEqual({
    x: 10,
    y: 0,
    scale: 1,
  });
});

test("centerVoid places the origin at the center of the view", () => {
  const cam = centerVoid({ width: 1000, height: 600 });
  expect(cam).toEqual({ x: 500, y: 300, scale: 1 });
  expect(mapToScreen(cam, { x: 0, y: 0 })).toEqual({ x: 500, y: 300 });
});

test("screenToMap and mapToScreen invert each other", () => {
  const cam = { x: 40, y: -25, scale: 2.5 };
  const mapPoint = { x: 123.4, y: 56.8 };
  const screenPoint = mapToScreen(cam, mapPoint);
  const roundTrip = screenToMap(cam, screenPoint);
  expect(roundTrip.x).toBeCloseTo(mapPoint.x);
  expect(roundTrip.y).toBeCloseTo(mapPoint.y);
});

test("cameraCenter and centerOn convert between camera offset and viewport center", () => {
  const view = { width: 1000, height: 600 };
  const cam = centerOn({ x: 200, y: -100, scale: 2 }, view);
  expect(cam).toEqual({ x: 100, y: 500, scale: 2 });
  expect(cameraCenter(cam, view)).toEqual({ x: 200, y: -100, scale: 2 });
});

test("flyCamera starts at from, dips scale mid-flight on long pans, and lands at target", () => {
  const view = { width: 1000, height: 600 };
  const from = centerOn({ x: 0, y: 0, scale: 2 }, view);
  const target = { x: 2000, y: 0, scale: 2 };

  expect(flyCamera(from, target, view, 0)).toEqual(from);

  const mid = flyCamera(from, target, view, 0.5);
  expect(mid.scale).toBeLessThan(2);
  expect(cameraCenter(mid, view).x).toBeCloseTo(1000);

  const end = flyCamera(from, target, view, 1);
  expect(end).toEqual(centerOn(target, view));
});

test("zoomByPixel changes the longest rendered dimension by deltaPx around the viewport center", () => {
  const image = { width: 1000, height: 500 };
  const view = { width: 400, height: 400 };
  const camera = { x: 100, y: 100, scale: 0.5 };
  const centerBefore = screenToMap(camera, { x: 200, y: 200 });

  const zoomedIn = zoomByPixel(camera, image, view, 1);
  expect(image.width * zoomedIn.scale).toBeCloseTo(501);
  expect(screenToMap(zoomedIn, { x: 200, y: 200 }).x).toBeCloseTo(centerBefore.x);
  expect(screenToMap(zoomedIn, { x: 200, y: 200 }).y).toBeCloseTo(centerBefore.y);

  const zoomedOut = zoomByPixel(zoomedIn, image, view, -1);
  expect(zoomedOut.scale).toBeCloseTo(camera.scale);
  expect(zoomedOut.x).toBeCloseTo(camera.x);
  expect(zoomedOut.y).toBeCloseTo(camera.y);
});

test("zoomByPixel uses the taller dimension for portrait images, clamps scale, and ignores zero inputs", () => {
  const portrait = { width: 400, height: 1000 };
  const view = { width: 400, height: 400 };

  const grown = zoomByPixel({ x: 0, y: 0, scale: 0.5 }, portrait, view, 1);
  expect(portrait.height * grown.scale).toBeCloseTo(501);

  const atMin = { x: 12, y: -8, scale: MIN_SCALE };
  expect(zoomByPixel(atMin, portrait, view, -1)).toEqual(atMin);

  const atMax = { x: 12, y: -8, scale: MAX_SCALE };
  expect(zoomByPixel(atMax, portrait, view, 1)).toEqual(atMax);

  expect(zoomByPixel(atMin, { width: 0, height: 0 }, view, 1)).toEqual(atMin);
  expect(zoomByPixel(atMin, portrait, view, 0)).toEqual(atMin);
});
