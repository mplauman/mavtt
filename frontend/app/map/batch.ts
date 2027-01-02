export type BatchItem = { skipped: boolean };

export type Batch<Item extends BatchItem> = {
  items: Item[];
  index: number;
};

/** Replaces the item at the current batch index. */
export function updateCurrent<B extends Batch<BatchItem>>(
  batch: B,
  change: (item: B["items"][number]) => B["items"][number],
): B {
  return {
    ...batch,
    items: batch.items.map((item, i) => (i === batch.index ? change(item) : item)),
  };
}

/** Applies a patch to the current item and advances to the next item. */
export function advanceBatch<B extends Batch<BatchItem>>(
  batch: B,
  patch: (item: B["items"][number]) => B["items"][number],
): B {
  return {
    ...updateCurrent(batch, patch),
    index: batch.index + 1,
  };
}

/** Returns whether the batch is currently positioned on its final item. */
export const isLastBatchItem = <Item extends BatchItem>(batch: Batch<Item>): boolean =>
  batch.index === batch.items.length - 1;

/** Returns whether every item in the batch has been stepped through. */
export const isBatchDone = <Item extends BatchItem>(batch: Batch<Item>): boolean =>
  batch.index >= batch.items.length;

/** Returns the items in a batch that were not skipped. */
export function keptBatchItems<Item extends BatchItem>(batch: Batch<Item>): Item[] {
  return batch.items.filter((item) => !item.skipped);
}
