/**
 * The view onto the map, kept apart from the renderer (see
 * docs/decisions/2026-12-12-map-rendering.md). A map point `p` is drawn at
 * screen point `p * scale + (x, y)`.
 */
export type Camera = { x: number; y: number; scale: number };

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 20;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** Shows the whole image, centred, at most at its natural size. */
export function fit(image: Size, view: Size): Camera {
  const scale = clampScale(Math.min(1, view.width / image.width, view.height / image.height));
  return {
    x: (view.width - image.width * scale) / 2,
    y: (view.height - image.height * scale) / 2,
    scale,
  };
}

/** Centres `(0, 0)` in the viewport when no map is loaded yet. */
export function centerVoid(view: Size): Camera {
  return { x: view.width / 2, y: view.height / 2, scale: 1 };
}

/** Converts a screen-space point to map (or void) coordinates. */
export function screenToMap(camera: Camera, screen: Point): Point {
  return {
    x: (screen.x - camera.x) / camera.scale,
    y: (screen.y - camera.y) / camera.scale,
  };
}

/** Converts map (or void) coordinates to screen pixels. */
export function mapToScreen(camera: Camera, map: Point): Point {
  return {
    x: map.x * camera.scale + camera.x,
    y: map.y * camera.scale + camera.y,
  };
}

/** Moves the view by a screen-space offset. */
export function pan(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}

/** Zooms by `factor`, keeping the map point under `screen` in place. */
export function zoomAt(camera: Camera, screen: Point, factor: number): Camera {
  const scale = clampScale(camera.scale * factor);
  const applied = scale / camera.scale;
  return {
    x: screen.x - (screen.x - camera.x) * applied,
    y: screen.y - (screen.y - camera.y) * applied,
    scale,
  };
}

/** Zoom factor for a wheel event's vertical delta, in pixels. */
export function wheelFactor(deltaY: number): number {
  return Math.exp(-deltaY * 0.002);
}

/**
 * Follows two fingers moving from `from` to `to`: the view pans with their
 * midpoint and zooms with the distance between them.
 */
export function pinch(camera: Camera, from: [Point, Point], to: [Point, Point]): Camera {
  const before = midpoint(from);
  const after = midpoint(to);
  const spread = distance(from);
  const factor = spread === 0 ? 1 : distance(to) / spread;
  return zoomAt(pan(camera, after.x - before.x, after.y - before.y), after, factor);
}

const midpoint = ([a, b]: [Point, Point]): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = ([a, b]: [Point, Point]) => Math.hypot(a.x - b.x, a.y - b.y);
