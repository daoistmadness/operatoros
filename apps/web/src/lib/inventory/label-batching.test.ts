import { describe, expect, it } from "bun:test";
import {
  createInventoryLabelBatchPlan,
  splitInventoryLabelBatch,
  InventoryLabelBatchPlanError,
} from "./label-batching";

describe("inventory label batch planning", () => {
  it("preserves order and repeats while applying the starting slot only to the first batch", () => {
    const items = Array.from({ length: 620 }, (_, index) => ({
      id: `id-${index % 7}`,
      asset_code: `CODE-${index % 7}`,
    }));
    const plan = createInventoryLabelBatchPlan(items, 12, 4);

    expect(plan.batches.map(({ items: batch, startingIndex }) => [batch.length, startingIndex])).toEqual([
      [296, 4],
      [300, 0],
      [24, 0],
    ]);
    expect(plan.totalLabels).toBe(items.length);
    expect(plan.totalPages).toBe(52);
    expect(plan.remainingSlotsOnFinalPage).toBe(0);
    expect(plan.batches.flatMap(({ items: batch }) => batch)).toEqual(items);
  });

  it("splits below the 300-ID maximum to honor the serialized history manifest", () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      id: `asset-${index}-${"x".repeat(2_800)}`,
      asset_code: `CODE-${index}`,
    }));
    const plan = createInventoryLabelBatchPlan(items, 12, 0);

    expect(plan.batches.length).toBeGreaterThan(1);
    expect(plan.batches.every(({ items: batch }) =>
      new TextEncoder().encode(JSON.stringify(batch.map(({ id, asset_code }) => [id, asset_code]))).byteLength <= 32 * 1024,
    )).toBe(true);
    expect(plan.batches.flatMap(({ items: batch }) => batch)).toEqual(items);
  });

  it("uses the same asset maximum across registered sheet capacities", () => {
    for (const capacity of [12, 30, 24, 39]) {
      const items = Array.from({ length: 601 }, (_, index) => ({ id: `asset-${index}`, asset_code: `CODE-${index}` }));
      const plan = createInventoryLabelBatchPlan(items, capacity, 0);
      expect(plan.batches.flatMap(({ items: batch }) => batch)).toEqual(items);
      expect(plan.batches.every(({ items: batch }) => batch.length <= 300)).toBe(true);
      expect(plan.totalPages).toBe(plan.batches.reduce((pages, batch) => pages + batch.pageCount, 0));
    }
  });

  it("rejects a single item that cannot fit the history manifest", () => {
    expect(() => createInventoryLabelBatchPlan([
      { id: "x".repeat(33_000), asset_code: "CODE" },
    ], 12, 0)).toThrow(InventoryLabelBatchPlanError);
  });

  it("rejects plans beyond the persisted 300-page bound", () => {
    const items = Array.from({ length: 3_601 }, (_, index) => ({ id: `asset-${index}`, asset_code: `CODE-${index}` }));
    expect(() => createInventoryLabelBatchPlan(items, 12, 0)).toThrow(/300-sheet limit/);
  });

  it("replans an oversized PDF batch without changing order or reusing the first sheet slot", () => {
    const items = Array.from({ length: 200 }, (_, index) => ({ id: `asset-${index}`, asset_code: `CODE-${index}` }));
    const initial = createInventoryLabelBatchPlan(items, 12, 4);
    const smaller = splitInventoryLabelBatch(initial.batches, 0, 12);

    expect(smaller.map(({ items: batch, startingIndex }) => [batch.length, startingIndex])).toEqual([
      [100, 4],
      [100, 0],
    ]);
    expect(smaller.flatMap(({ items: batch }) => batch)).toEqual(items);
  });
});
