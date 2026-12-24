import type { Point } from "../map/camera";
import { type FogState, type FogStroke, sameFogState } from "../map/fog";

export type Spot = (Point & { hidden?: boolean }) | null;

export type Edit = { placedId: string; tokenId: string; variantId: string; before: Spot; after: Spot };

export type TokenStep = Edit[];

export type FogStrokeStep = { kind: "fog-stroke"; stroke: FogStroke; present: boolean };

export type FogResetStep = { kind: "fog-reset"; before: FogState; after: FogState };

export type Step = TokenStep | FogStrokeStep | FogResetStep;

export type History = { undo: Step[]; redo: Step[] };

export const EMPTY: History = { undo: [], redo: [] };

const same = (a: Spot, b: Spot) =>
  a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y && (a.hidden ?? false) === (b.hidden ?? false));

export function record(history: History, step: TokenStep): History {
  const edits = step.filter((edit) => !same(edit.before, edit.after));
  if (edits.length === 0) return history;
  return { undo: [...history.undo, edits], redo: [] };
}

export function recordFogStroke(history: History, stroke: FogStroke): History {
  return { undo: [...history.undo, { kind: "fog-stroke", stroke, present: true }], redo: [] };
}

export function recordFogReset(history: History, before: FogState, after: FogState): History {
  if (sameFogState(before, after)) return history;
  return { undo: [...history.undo, { kind: "fog-reset", before, after }], redo: [] };
}

export type Change = { placedId: string; tokenId: string; variantId: string; from: Spot; to: Spot };

export type FogChange =
  | { kind: "fog-stroke"; stroke: FogStroke; present: boolean }
  | { kind: "fog-reset"; from: FogState; to: FogState };

export type Outcome = { history: History; changes: Change[]; fog?: FogChange };

export function undo(
  history: History,
  spot: (placedId: string) => Spot,
  fog?: () => FogState,
): Outcome {
  const step = history.undo.at(-1);
  if (!step) return { history, changes: [] };
  if (!Array.isArray(step)) {
    if (!fog) return { history: { ...history, undo: [] }, changes: [] };
    const current = fog();
    if (step.kind === "fog-stroke") {
      const has = current.strokes.some((s) => s.id === step.stroke.id);
      if (has !== step.present) return { history: { ...history, undo: [] }, changes: [] };
      return {
        history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] },
        changes: [],
        fog: { kind: "fog-stroke", stroke: step.stroke, present: !step.present },
      };
    }
    if (!sameFogState(current, step.after)) {
      return { history: { ...history, undo: [] }, changes: [] };
    }
    return {
      history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] },
      changes: [],
      fog: { kind: "fog-reset", from: step.after, to: step.before },
    };
  }
  if (!step.every((edit) => same(spot(edit.placedId), edit.after))) {
    return { history: { ...history, undo: [] }, changes: [] };
  }
  return {
    history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] },
    changes: step.map(({ before, after, ...edit }) => ({ ...edit, from: after, to: before })),
  };
}

export function redo(
  history: History,
  spot: (placedId: string) => Spot,
  fog?: () => FogState,
): Outcome {
  const step = history.redo.at(-1);
  if (!step) return { history, changes: [] };
  if (!Array.isArray(step)) {
    if (!fog) return { history: { ...history, redo: [] }, changes: [] };
    const current = fog();
    if (step.kind === "fog-stroke") {
      const has = current.strokes.some((s) => s.id === step.stroke.id);
      if (has !== !step.present) return { history: { ...history, redo: [] }, changes: [] };
      return {
        history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) },
        changes: [],
        fog: { kind: "fog-stroke", stroke: step.stroke, present: step.present },
      };
    }
    if (!sameFogState(current, step.before)) {
      return { history: { ...history, redo: [] }, changes: [] };
    }
    return {
      history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) },
      changes: [],
      fog: { kind: "fog-reset", from: step.before, to: step.after },
    };
  }
  if (!step.every((edit) => same(spot(edit.placedId), edit.before))) {
    return { history: { ...history, redo: [] }, changes: [] };
  }
  return {
    history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) },
    changes: step.map(({ before, after, ...edit }) => ({ ...edit, from: before, to: after })),
  };
}
