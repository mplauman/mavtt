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

/** Adjusts camera scale so the image's longest rendered side changes by `deltaPx` screen pixels around the viewport center. */
export function zoomByPixel(camera: Camera, image: Size, view: Size, deltaPx: number): Camera {
  const maxDim = Math.max(image.width, image.height);
  if (maxDim <= 0 || camera.scale <= 0 || deltaPx === 0) return camera;
  const targetScale = clampScale(camera.scale + deltaPx / maxDim);
  if (targetScale === camera.scale) return camera;
  return zoomAt(camera, { x: view.width / 2, y: view.height / 2 }, targetScale / camera.scale);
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

export const FLIGHT_DURATION_MS = 700;

export function cameraCenter(camera: Camera, view: Size): Camera {
  const center = screenToMap(camera, { x: view.width / 2, y: view.height / 2 });
  return { x: center.x, y: center.y, scale: camera.scale };
}

export function centerOn(target: Camera, view: Size): Camera {
  const scale = clampScale(target.scale);
  return {
    x: view.width / 2 - target.x * scale,
    y: view.height / 2 - target.y * scale,
    scale,
  };
}

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function flyCamera(from: Camera, target: Camera, view: Size, progress: number): Camera {
  const t = Math.min(1, Math.max(0, progress));
  if (t <= 0) return from;
  if (t >= 1 || view.width <= 0 || view.height <= 0) return centerOn(target, view);

  const p0 = screenToMap(from, { x: view.width / 2, y: view.height / 2 });
  const p1 = { x: target.x, y: target.y };
  const s0 = clampScale(from.scale);
  const s1 = clampScale(target.scale);

  const ease = easeInOutCubic(t);
  const p = { x: p0.x + (p1.x - p0.x) * ease, y: p0.y + (p1.y - p0.y) * ease };

  const u0 = Math.log(s0);
  const u1 = Math.log(s1);
  const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const minSide = Math.min(view.width, view.height);
  const overviewScale = dist > 0 ? clampScale(minSide / (dist * 1.25)) : Math.min(s0, s1);
  const dip = Math.max(0, Math.min(u0, u1) - Math.log(overviewScale));
  const scale = clampScale(Math.exp(u0 + (u1 - u0) * ease - dip * Math.sin(Math.PI * t)));

  return centerOn({ x: p.x, y: p.y, scale }, view);
}
