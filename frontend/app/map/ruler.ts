import { type Point } from "./camera";
import { type Grid, apply, invert } from "./grid";

export type Ruler = { from: Point; to: Point };

export function squaresBetween(grid: Grid, from: Point, to: Point): number | null {
  const toGrid = invert(grid.transform);
  const a = toGrid && apply(toGrid, from);
  const b = toGrid && apply(toGrid, to);
  if (!a || !b) return null;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function rulerLabel(grid: Grid, ruler: Ruler): string | null {
  const squares = squaresBetween(grid, ruler.from, ruler.to);
  if (squares === null) return null;
  const length = Math.round(squares * grid.distance * 10) / 10;
  return `${length.toLocaleString("en", { maximumFractionDigits: 1 })} ${grid.unit}`;
}
