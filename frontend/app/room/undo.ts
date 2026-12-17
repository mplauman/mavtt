/**
 * This page's undo and redo stacks, kept apart from the connection (see
 * docs/decisions/2026-12-17-undo.md).
 *
 * Each step is a change this page made to a placed token: where it was
 * before and after, `null` while it isn't placed. A move goes from one spot
 * to another, and placing goes from `null`. Undoing a step puts back
 * `before`, but only while things are still as the step left them (`after`);
 * redoing puts back `after`, only while things are as the undo left them
 * (`before`). Otherwise someone else has changed them since, and that step and
 * every older one on its stack are dropped.
 */
import type { Point } from "../map/camera";

/** Where a placed token is, or `null` while it isn't placed. */
export type Spot = Point | null;

/** A change to placed token `placedId`, a placement of token `tokenId`, from `before` to `after`. */
export type Step = { placedId: string; tokenId: string; before: Spot; after: Spot };

export type History = { undo: Step[]; redo: Step[] };

export const EMPTY: History = { undo: [], redo: [] };

const same = (a: Spot, b: Spot) => a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y);

/** `history` with `step` done: undoable, and nothing left to redo. A step that changes nothing isn't kept. */
export function record(history: History, step: Step): History {
  if (same(step.before, step.after)) return history;
  return { undo: [...history.undo, step], redo: [] };
}

/**
 * A change to make to undo or redo a step: placed token `placedId` goes from
 * `from` to `to`, so it is placed when `from` is `null` and removed when `to` is.
 */
export type Change = { placedId: string; tokenId: string; from: Spot; to: Spot };

/** What undoing or redoing leads to: the history after it, and the change to make, if any. */
export type Outcome = { history: History; change: Change | null };

/**
 * Undoes the latest step, given where each placed token now is (`spot`).
 */
export function undo(history: History, spot: (placedId: string) => Spot): Outcome {
  const step = history.undo.at(-1);
  if (!step) return { history, change: null };
  if (!same(spot(step.placedId), step.after)) return { history: { ...history, undo: [] }, change: null };
  return {
    history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] },
    change: { placedId: step.placedId, tokenId: step.tokenId, from: step.after, to: step.before },
  };
}

/** Redoes the latest undone step, like `undo`. */
export function redo(history: History, spot: (placedId: string) => Spot): Outcome {
  const step = history.redo.at(-1);
  if (!step) return { history, change: null };
  if (!same(spot(step.placedId), step.before)) return { history: { ...history, redo: [] }, change: null };
  return {
    history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) },
    change: { placedId: step.placedId, tokenId: step.tokenId, from: step.before, to: step.after },
  };
}
