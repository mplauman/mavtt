import { expect, test } from "vitest";

import {
  advanceBatch,
  isBatchDone,
  isLastBatchItem,
  keptBatchItems,
  updateCurrent,
} from "./batch";

type Entry = { id: string; value: number; skipped: boolean };

test("updateCurrent only modifies the active item and preserves extra batch fields", () => {
  const items: Entry[] = [
    { id: "a", value: 1, skipped: false },
    { id: "b", value: 2, skipped: false },
  ];
  const batch = { items, index: 1, tag: "keep-me" };

  const updated = updateCurrent(batch, (item) => ({ ...item, value: 99 }));
  expect(updated.tag).toBe("keep-me");
  expect(updated.items.map((item) => item.value)).toEqual([1, 99]);
});

test("advanceBatch steps through items, reports last/done, and filters skipped items", () => {
  const items: Entry[] = [
    { id: "a", value: 0, skipped: false },
    { id: "b", value: 0, skipped: false },
    { id: "c", value: 0, skipped: false },
  ];
  let batch = { items, index: 0 };

  expect(isLastBatchItem(batch)).toBe(false);
  expect(isBatchDone(batch)).toBe(false);

  batch = advanceBatch(batch, (item) => ({ ...item, value: 10 }));
  batch = advanceBatch(batch, (item) => ({ ...item, value: 20, skipped: true }));
  expect(isLastBatchItem(batch)).toBe(true);
  expect(isBatchDone(batch)).toBe(false);

  batch = advanceBatch(batch, (item) => ({ ...item, value: 30 }));
  expect(isBatchDone(batch)).toBe(true);
  expect(keptBatchItems(batch)).toEqual([
    { id: "a", value: 10, skipped: false },
    { id: "c", value: 30, skipped: false },
  ]);
});
