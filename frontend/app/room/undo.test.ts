import { expect, test } from "vitest";

import { EMPTY, type Spot, type TokenStep, record, recordFogReset, recordFogStroke, redo, undo } from "./undo";
import type { FogState, FogStroke } from "../map/fog";

const A = { x: 0, y: 0 };
const B = { x: 10, y: 0 };
const C = { x: 20, y: 0 };

const move = (before: Spot, after: Spot, placedId = "1"): TokenStep => [{ placedId, tokenId: "7", variantId: "1", before, after }];
const first = move(A, B);
const second = move(B, C);

const at = (spots: Record<string, Spot>) => (id: string) => spots[id] ?? null;

test("undoes the latest step, then redoes it", () => {
  const done = record(record(EMPTY, first), second);

  const undone = undo(done, at({ "1": C }));
  expect(undone.changes).toEqual([{ placedId: "1", tokenId: "7", variantId: "1", from: C, to: B }]);
  expect(undone.history).toEqual({ undo: [first], redo: [second] });

  const redone = redo(undone.history, at({ "1": B }));
  expect(redone.changes).toEqual([{ placedId: "1", tokenId: "7", variantId: "1", from: B, to: C }]);
  expect(redone.history).toEqual({ undo: [first, second], redo: [] });
});

test("undoing a placement removes it, and redoing puts it back", () => {
  const placed = record(EMPTY, move(null, A));

  const undone = undo(placed, at({ "1": A }));
  expect(undone.changes).toEqual([{ placedId: "1", tokenId: "7", variantId: "1", from: A, to: null }]);

  const redone = redo(undone.history, at({}));
  expect(redone.changes).toEqual([{ placedId: "1", tokenId: "7", variantId: "1", from: null, to: A }]);
});

test("a step can change several tokens at once", () => {
  const removed = record(EMPTY, [...move(A, null, "1"), ...move(B, null, "2")]);

  const undone = undo(removed, at({}));
  expect(undone.changes).toEqual([
    { placedId: "1", tokenId: "7", variantId: "1", from: null, to: A },
    { placedId: "2", tokenId: "7", variantId: "1", from: null, to: B },
  ]);
});

test("a step stops if any of its tokens has changed since", () => {
  const removed = record(EMPTY, [...move(A, null, "1"), ...move(B, null, "2")]);
  expect(undo(removed, at({ "2": C })).changes).toEqual([]);
});

test("a new step clears what could be redone", () => {
  const undone = undo(record(EMPTY, first), at({ "1": B })).history;
  expect(record(undone, move(A, C, "2"))).toEqual({ undo: [move(A, C, "2")], redo: [] });
});

test("edits that change nothing aren't kept", () => {
  expect(record(EMPTY, move(A, { ...A }))).toBe(EMPTY);
  expect(record(EMPTY, [...move(A, { ...A }), ...move(A, B, "2")])).toEqual({ undo: [move(A, B, "2")], redo: [] });
});

test("undo stops at a token someone else has changed since, dropping older steps", () => {
  const done = record(record(record(EMPTY, move(A, B, "2")), first), second);

  const undone = undo(done, at({ "1": A, "2": B }));
  expect(undone.changes).toEqual([]);
  expect(undone.history).toEqual({ undo: [], redo: [] });
});

test("redo stops at a token someone else has changed since", () => {
  const undone = undo(record(EMPTY, first), at({ "1": B })).history;
  const redone = redo(undone, at({ "1": C }));
  expect(redone.changes).toEqual([]);
  expect(redone.history).toEqual({ undo: [], redo: [] });
});

test("a token no longer placed can't have its move undone", () => {
  expect(undo(record(EMPTY, first), at({})).changes).toEqual([]);
});

test("a placement someone has since moved isn't removed", () => {
  expect(undo(record(EMPTY, move(null, A)), at({ "1": B })).changes).toEqual([]);
});

test("nothing to undo or redo changes nothing", () => {
  expect(undo(EMPTY, at({}))).toEqual({ history: EMPTY, changes: [] });
  expect(redo(EMPTY, at({}))).toEqual({ history: EMPTY, changes: [] });
});

test("toggling hidden on a token undoes and redoes, stopping if changed since", () => {
  const visible = { ...A, hidden: false };
  const hidden = { ...A, hidden: true };
  const step = record(EMPTY, move(visible, hidden));

  const undone = undo(step, at({ "1": hidden }));
  expect(undone.changes).toEqual([{ placedId: "1", tokenId: "7", variantId: "1", from: hidden, to: visible }]);

  const redone = redo(undone.history, at({ "1": visible }));
  expect(redone.changes).toEqual([{ placedId: "1", tokenId: "7", variantId: "1", from: visible, to: hidden }]);

  expect(undo(step, at({ "1": visible })).changes).toEqual([]);
  expect(undo(step, at({ "1": { ...B, hidden: true } })).changes).toEqual([]);
});

test("fog strokes and fog resets undo and redo, stopping if fog changed since", () => {
  const stroke: FogStroke = { id: "1", reveal: false, radius: 32, points: [{ x: 0, y: 0 }] };
  const s1 = recordFogStroke(EMPTY, stroke);
  const current1: FogState = { filled: false, strokes: [stroke] };

  const undoneStroke = undo(s1, at({}), () => current1);
  expect(undoneStroke.fog).toEqual({ kind: "fog-stroke", stroke, present: false });

  const redoneStroke = redo(undoneStroke.history, at({}), () => ({ filled: false, strokes: [] }));
  expect(redoneStroke.fog).toEqual({ kind: "fog-stroke", stroke, present: true });

  // Stale stroke (already removed by someone else) stops undo.
  expect(undo(s1, at({}), () => ({ filled: false, strokes: [] })).fog).toBeUndefined();

  const afterReset: FogState = { filled: true, strokes: [] };
  const s2 = recordFogReset(s1, current1, afterReset);
  const undoneReset = undo(s2, at({}), () => afterReset);
  expect(undoneReset.fog).toEqual({ kind: "fog-reset", from: afterReset, to: current1 });

  const redoneReset = redo(undoneReset.history, at({}), () => current1);
  expect(redoneReset.fog).toEqual({ kind: "fog-reset", from: current1, to: afterReset });
});
