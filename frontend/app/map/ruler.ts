/**
 * The ruler's measuring, kept apart from the renderer.
 *
 * A ruler runs between two points in map pixels. Its length is measured in
 * grid space, where a square is one unit whatever its size, angle or
 * perspective on the map, then scaled by what a square measures. It doesn't
 * snap, so it measures the same whether or not the grid is shown.
 */
import { type Point } from "./camera";
import { type Grid, apply, invert } from "./grid";

/** A ruler from `from` to `to`, in map pixels. */
export type Ruler = { from: Point; to: Point };

/** How many grid squares lie between `from` and `to` in a straight line, or `null` if it can't be measured. */
export function squaresBetween(grid: Grid, from: Point, to: Point): number | null {
  const toGrid = invert(grid.transform);
  const a = toGrid && apply(toGrid, from);
  const b = toGrid && apply(toGrid, to);
  if (!a || !b) return null;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** The ruler's length in the grid's unit, to one decimal place, e.g. "12.5 ft"; `null` if it can't be measured. */
export function rulerLabel(grid: Grid, ruler: Ruler): string | null {
  const squares = squaresBetween(grid, ruler.from, ruler.to);
  if (squares === null) return null;
  const length = Math.round(squares * grid.distance * 10) / 10;
  return `${length.toLocaleString("en", { maximumFractionDigits: 1 })} ${grid.unit}`;
}
