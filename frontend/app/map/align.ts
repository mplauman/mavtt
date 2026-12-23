import { type Camera, type Point } from "./camera";
import { DEFAULT_GRID, type Grid, type Matrix } from "./grid";

export const SQUARE_PX = 48;

const LINE_CENTER_PX = 0.5;

export function alignedTransform(
  camera: Camera,
  squarePx: number = SQUARE_PX,
  corner: Point = { x: 0, y: 0 },
): Matrix {
  const size = squarePx / camera.scale;
  return [
    size,
    0,
    (corner.x + LINE_CENTER_PX - camera.x) / camera.scale,
    0,
    size,
    (corner.y + LINE_CENTER_PX - camera.y) / camera.scale,
    0,
    0,
    1,
  ];
}

export function cameraFor(
  transform: Matrix,
  squarePx: number = SQUARE_PX,
  corner: Point = { x: 0, y: 0 },
): Camera | null {
  const [size, b, tx, d, e, ty, g, h, i] = transform;
  if (b !== 0 || d !== 0 || g !== 0 || h !== 0 || i !== 1 || size !== e || !(size > 0)) return null;
  const scale = squarePx / size;
  return { x: corner.x + LINE_CENTER_PX - tx * scale, y: corner.y + LINE_CENTER_PX - ty * scale, scale };
}

export type Alignment<T> = {
  image: T;
  grid: Grid;
  current: boolean;
  skipped: boolean;
};

export type Drop<T> = {
  items: Alignment<T>[];
  index: number;
};

export const MAX_UNIT_CHARS = 16;

export type Scale = { label: string; distance: number; unit: string };

export const SCALES: readonly Scale[] = [
  { label: "5ft", distance: 5, unit: "ft" },
  { label: "10ft", distance: 10, unit: "ft" },
];

const START_GRID: Grid = { ...DEFAULT_GRID, show: false, distance: SCALES[0].distance, unit: SCALES[0].unit };

export function scaleOf(grid: Grid): Scale | undefined {
  return SCALES.find((s) => s.distance === grid.distance && s.unit === grid.unit);
}

export function isValidDistance(distance: number): boolean {
  return Number.isFinite(distance) && distance > 0;
}

export function isValidUnit(unit: string): boolean {
  return [...unit].length <= MAX_UNIT_CHARS;
}

export function startDrop<T>(images: T[]): Drop<T> {
  return {
    items: images.map((image, i) => ({ image, grid: START_GRID, current: i === 0, skipped: false })),
    index: 0,
  };
}

export function startEdit<T>(image: T, grid: Grid): Drop<T> {
  return { items: [{ image, grid, current: false, skipped: false }], index: 0 };
}

const update = <T>(drop: Drop<T>, change: (item: Alignment<T>, i: number) => Alignment<T>): Drop<T> => ({
  ...drop,
  items: drop.items.map(change),
});

export function setShow<T>(drop: Drop<T>, show: boolean): Drop<T> {
  return update(drop, (item, i) => (i === drop.index ? { ...item, grid: { ...item.grid, show } } : item));
}

export function setScale<T>(drop: Drop<T>, scale: Pick<Scale, "distance" | "unit">): Drop<T> {
  return update(drop, (item, i) =>
    i === drop.index ? { ...item, grid: { ...item.grid, distance: scale.distance, unit: scale.unit } } : item,
  );
}

export function setCurrent<T>(drop: Drop<T>, current: boolean): Drop<T> {
  return update(drop, (item, i) => ({ ...item, current: i === drop.index ? current : current ? false : item.current }));
}

export function advance<T>(drop: Drop<T>, transform: Matrix, skip = false): Drop<T> {
  const next = update(drop, (item, i) =>
    i === drop.index ? { ...item, grid: { ...item.grid, transform }, skipped: skip } : item,
  );
  return { ...next, index: drop.index + 1 };
}

export const isLast = <T>(drop: Drop<T>) => drop.index === drop.items.length - 1;
export const isDone = <T>(drop: Drop<T>) => drop.index >= drop.items.length;

export function kept<T>(drop: Drop<T>): Alignment<T>[] {
  return drop.items.filter((item) => !item.skipped);
}
