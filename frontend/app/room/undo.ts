import type { Point } from "../map/camera";

export type Spot = Point | null;

export type Step = { placedId: string; tokenId: string; before: Spot; after: Spot };

export type History = { undo: Step[]; redo: Step[] };

export const EMPTY: History = { undo: [], redo: [] };

const same = (a: Spot, b: Spot) => a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y);

export function record(history: History, step: Step): History {
  if (same(step.before, step.after)) return history;
  return { undo: [...history.undo, step], redo: [] };
}

export type Change = { placedId: string; tokenId: string; from: Spot; to: Spot };

export type Outcome = { history: History; change: Change | null };

export function undo(history: History, spot: (placedId: string) => Spot): Outcome {
  const step = history.undo.at(-1);
  if (!step) return { history, change: null };
  if (!same(spot(step.placedId), step.after)) return { history: { ...history, undo: [] }, change: null };
  return {
    history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] },
    change: { placedId: step.placedId, tokenId: step.tokenId, from: step.after, to: step.before },
  };
}

export function redo(history: History, spot: (placedId: string) => Spot): Outcome {
  const step = history.redo.at(-1);
  if (!step) return { history, change: null };
  if (!same(spot(step.placedId), step.before)) return { history: { ...history, redo: [] }, change: null };
  return {
    history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) },
    change: { placedId: step.placedId, tokenId: step.tokenId, from: step.before, to: step.after },
  };
}
