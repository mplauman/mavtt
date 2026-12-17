/**
 * Lining up dropped maps under a fixed grid before they are shared, kept
 * apart from the dialog and the renderer.
 *
 * The dialog draws grid lines every `SQUARE_PX` screen pixels from the
 * preview's top-left corner, and the user pans and zooms the map under them.
 * The camera they end on then says where the grid lies on the map.
 */
import { type Camera, type Point } from "./camera";
import { DEFAULT_GRID, type Grid, type Matrix } from "./grid";

/** Size of the alignment grid's squares, in screen pixels. */
export const SQUARE_PX = 48;

/** Lines are drawn 1 px wide from each square's edge; their centre is half a pixel in. */
const LINE_CENTER_PX = 0.5;

/**
 * The grid transform for an image seen through `camera` under a grid whose
 * lines start at screen point `corner`: grid point `g` is drawn at screen
 * point `corner + g * squarePx + 0.5`.
 */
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

/** One dropped image and how it will be shared. */
export type Alignment<T> = {
  image: T;
  grid: Grid;
  /** Whether everyone switches to its scene; true on at most one image. */
  current: boolean;
  /** Left out of the drop. */
  skipped: boolean;
};

/** A drop being stepped through, one image at a time. */
export type Drop<T> = {
  items: Alignment<T>[];
  /** The image being aligned; `items.length` once every image is done. */
  index: number;
};

/** A choice of what one grid square measures. */
export type Scale = { label: string; distance: number; unit: string };

/** The scales offered in the dialog; the first is the default. */
export const SCALES: readonly Scale[] = [
  { label: "5ft", distance: 5, unit: "ft" },
  { label: "10ft", distance: 10, unit: "ft" },
];

/** How each dropped image starts: with its grid shown, at the first scale. */
const START_GRID: Grid = { ...DEFAULT_GRID, show: false, distance: SCALES[0].distance, unit: SCALES[0].unit };

/** The offered scale `grid` measures, if any. */
export function scaleOf(grid: Grid): Scale | undefined {
  return SCALES.find((s) => s.distance === grid.distance && s.unit === grid.unit);
}

/** A drop of `images`, at the first one, which is the one made current. */
export function startDrop<T>(images: T[]): Drop<T> {
  return {
    items: images.map((image, i) => ({ image, grid: START_GRID, current: i === 0, skipped: false })),
    index: 0,
  };
}

const update = <T>(drop: Drop<T>, change: (item: Alignment<T>, i: number) => Alignment<T>): Drop<T> => ({
  ...drop,
  items: drop.items.map(change),
});

/** Sets whether the image being aligned shows its grid. */
export function setShow<T>(drop: Drop<T>, show: boolean): Drop<T> {
  return update(drop, (item, i) => (i === drop.index ? { ...item, grid: { ...item.grid, show } } : item));
}

/** Sets what one square of the image being aligned measures. */
export function setScale<T>(drop: Drop<T>, scale: Scale): Drop<T> {
  return update(drop, (item, i) =>
    i === drop.index ? { ...item, grid: { ...item.grid, distance: scale.distance, unit: scale.unit } } : item,
  );
}

/** Sets whether the image being aligned becomes current, unsetting every other one. */
export function setCurrent<T>(drop: Drop<T>, current: boolean): Drop<T> {
  return update(drop, (item, i) => ({ ...item, current: i === drop.index ? current : current ? false : item.current }));
}

/**
 * Moves past the image being aligned, keeping it with `transform`, or
 * leaving it out if `skip`.
 */
export function advance<T>(drop: Drop<T>, transform: Matrix, skip = false): Drop<T> {
  const next = update(drop, (item, i) =>
    i === drop.index ? { ...item, grid: { ...item.grid, transform }, skipped: skip } : item,
  );
  return { ...next, index: drop.index + 1 };
}

export const isLast = <T>(drop: Drop<T>) => drop.index === drop.items.length - 1;
export const isDone = <T>(drop: Drop<T>) => drop.index >= drop.items.length;

/** The images that weren't skipped, in the order they were dropped. */
export function kept<T>(drop: Drop<T>): Alignment<T>[] {
  return drop.items.filter((item) => !item.skipped);
}
