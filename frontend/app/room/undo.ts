/**
 * This page's undo and redo stacks, kept apart from the connection (see
 * docs/decisions/2026-12-17-undo.md).
 *
 * Each step is a change this page made, with the state before and after it.
 * Undoing a step puts back `before`, but only while things are still as the
 * step left them (`after`); redoing puts back `after`, only while things are
 * as the undo left them (`before`). Otherwise someone else has changed them
 * since, and that step and every older one on its stack are dropped.
 */
import type { Point } from "../map/camera";

/** A whole drag of placed token `placedId`, from where it was to where it was dropped. */
export type Step = { placedId: string; before: Point; after: Point };

export type History = { undo: Step[]; redo: Step[] };

export const EMPTY: History = { undo: [], redo: [] };

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/** `history` with `step` done: undoable, and nothing left to redo. A drag that ends where it began isn't a step. */
export function record(history: History, step: Step): History {
  if (same(step.before, step.after)) return history;
  return { undo: [...history.undo, step], redo: [] };
}

/** What undoing or redoing leads to: the history after it, and the move to send, if any. */
export type Outcome = { history: History; move: { placedId: string; to: Point } | null };

/**
 * Undoes the latest step, given where each placed token now is (`at`, which
 * is `undefined` for tokens no longer placed).
 */
export function undo(history: History, at: (placedId: string) => Point | undefined): Outcome {
  const step = history.undo.at(-1);
  if (!step) return { history, move: null };
  const now = at(step.placedId);
  if (!now || !same(now, step.after)) return { history: { ...history, undo: [] }, move: null };
  return {
    history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] },
    move: { placedId: step.placedId, to: step.before },
  };
}

/** Redoes the latest undone step, like `undo`. */
export function redo(history: History, at: (placedId: string) => Point | undefined): Outcome {
  const step = history.redo.at(-1);
  if (!step) return { history, move: null };
  const now = at(step.placedId);
  if (!now || !same(now, step.before)) return { history: { ...history, redo: [] }, move: null };
  return {
    history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) },
    move: { placedId: step.placedId, to: step.after },
  };
}
