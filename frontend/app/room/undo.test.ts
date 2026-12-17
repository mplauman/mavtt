import { expect, test } from "vitest";

import type { Point } from "../map/camera";
import { EMPTY, type Step, record, redo, undo } from "./undo";

const A = { x: 0, y: 0 };
const B = { x: 10, y: 0 };
const C = { x: 20, y: 0 };

const first: Step = { placedId: "1", before: A, after: B };
const second: Step = { placedId: "1", before: B, after: C };

const at = (spots: Record<string, Point>) => (id: string) => spots[id];

test("undoes the latest step, then redoes it", () => {
  const done = record(record(EMPTY, first), second);

  const undone = undo(done, at({ "1": C }));
  expect(undone.move).toEqual({ placedId: "1", to: B });
  expect(undone.history).toEqual({ undo: [first], redo: [second] });

  const redone = redo(undone.history, at({ "1": B }));
  expect(redone.move).toEqual({ placedId: "1", to: C });
  expect(redone.history).toEqual({ undo: [first, second], redo: [] });
});

test("a new step clears what could be redone", () => {
  const undone = undo(record(EMPTY, first), at({ "1": B })).history;
  expect(record(undone, { placedId: "2", before: A, after: C })).toEqual({
    undo: [{ placedId: "2", before: A, after: C }],
    redo: [],
  });
});

test("a drag that ends where it began isn't a step", () => {
  expect(record(EMPTY, { placedId: "1", before: A, after: A })).toBe(EMPTY);
});

test("undo stops at a token someone else has moved since, dropping older steps", () => {
  const done = record(record(record(EMPTY, { placedId: "2", before: A, after: B }), first), second);

  const undone = undo(done, at({ "1": A, "2": B }));
  expect(undone.move).toBeNull();
  expect(undone.history).toEqual({ undo: [], redo: [] });
});

test("redo stops at a token someone else has moved since", () => {
  const undone = undo(record(EMPTY, first), at({ "1": B })).history;
  const redone = redo(undone, at({ "1": C }));
  expect(redone.move).toBeNull();
  expect(redone.history).toEqual({ undo: [], redo: [] });
});

test("a token no longer placed can't be undone", () => {
  expect(undo(record(EMPTY, first), at({})).move).toBeNull();
});

test("nothing to undo or redo changes nothing", () => {
  expect(undo(EMPTY, at({}))).toEqual({ history: EMPTY, move: null });
  expect(redo(EMPTY, at({}))).toEqual({ history: EMPTY, move: null });
});
