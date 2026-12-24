import type { Point } from "../map/camera";

export type Spot = (Point & { hidden?: boolean }) | null;

export type Edit = { placedId: string; tokenId: string; variantId: string; before: Spot; after: Spot };

export type Step = Edit[];

export type History = { undo: Step[]; redo: Step[] };

export const EMPTY: History = { undo: [], redo: [] };

const same = (a: Spot, b: Spot) =>
  a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y && (a.hidden ?? false) === (b.hidden ?? false));

export function record(history: History, step: Step): History {
  const edits = step.filter((edit) => !same(edit.before, edit.after));
  if (edits.length === 0) return history;
  return { undo: [...history.undo, edits], redo: [] };
}

export type Change = { placedId: string; tokenId: string; variantId: string; from: Spot; to: Spot };

export type Outcome = { history: History; changes: Change[] };

export function undo(history: History, spot: (placedId: string) => Spot): Outcome {
  const step = history.undo.at(-1);
  if (!step) return { history, changes: [] };
  if (!step.every((edit) => same(spot(edit.placedId), edit.after))) {
    return { history: { ...history, undo: [] }, changes: [] };
  }
  return {
    history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] },
    changes: step.map(({ before, after, ...edit }) => ({ ...edit, from: after, to: before })),
  };
}

export function redo(history: History, spot: (placedId: string) => Spot): Outcome {
  const step = history.redo.at(-1);
  if (!step) return { history, changes: [] };
  if (!step.every((edit) => same(spot(edit.placedId), edit.before))) {
    return { history: { ...history, redo: [] }, changes: [] };
  }
  return {
    history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) },
    changes: step.map(({ before, after, ...edit }) => ({ ...edit, from: before, to: after })),
  };
}
