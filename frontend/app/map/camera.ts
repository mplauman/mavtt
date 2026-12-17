export type Camera = { x: number; y: number; scale: number };

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 20;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

export function fit(image: Size, view: Size): Camera {
  const scale = clampScale(Math.min(1, view.width / image.width, view.height / image.height));
  return {
    x: (view.width - image.width * scale) / 2,
    y: (view.height - image.height * scale) / 2,
    scale,
  };
}

export function centerVoid(view: Size): Camera {
  return { x: view.width / 2, y: view.height / 2, scale: 1 };
}

export function screenToMap(camera: Camera, screen: Point): Point {
  return {
    x: (screen.x - camera.x) / camera.scale,
    y: (screen.y - camera.y) / camera.scale,
  };
}

export function mapToScreen(camera: Camera, map: Point): Point {
  return {
    x: map.x * camera.scale + camera.x,
    y: map.y * camera.scale + camera.y,
  };
}

export function pan(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}

export function zoomAt(camera: Camera, screen: Point, factor: number): Camera {
  const scale = clampScale(camera.scale * factor);
  const applied = scale / camera.scale;
  return {
    x: screen.x - (screen.x - camera.x) * applied,
    y: screen.y - (screen.y - camera.y) * applied,
    scale,
  };
}

export function wheelFactor(deltaY: number): number {
  return Math.exp(-deltaY * 0.002);
}

export function pinch(camera: Camera, from: [Point, Point], to: [Point, Point]): Camera {
  const before = midpoint(from);
  const after = midpoint(to);
  const spread = distance(from);
  const factor = spread === 0 ? 1 : distance(to) / spread;
  return zoomAt(pan(camera, after.x - before.x, after.y - before.y), after, factor);
}

const midpoint = ([a, b]: [Point, Point]): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = ([a, b]: [Point, Point]) => Math.hypot(a.x - b.x, a.y - b.y);
