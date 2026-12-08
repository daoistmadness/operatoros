import { INVENTORY_LABEL_SELECTION_MAX_ITEMS } from "@operatoros/contracts/inventory";

export const INVENTORY_LABEL_BATCH_MAX_ASSETS = 300;
export const INVENTORY_LABEL_BATCH_MAX_MANIFEST_BYTES = 32 * 1024;
export const INVENTORY_LABEL_BATCH_MAX_PAGES = 300;

export interface InventoryLabelManifestItem {
  id: string;
  asset_code: string;
}

export interface InventoryLabelBatch {
  index: number;
  items: InventoryLabelManifestItem[];
  startingIndex: number;
  pageCount: number;
}

export interface InventoryLabelBatchPlan {
  batches: InventoryLabelBatch[];
  totalLabels: number;
  totalPages: number;
  remainingSlotsOnFinalPage: number;
}

export function splitInventoryLabelBatch(
  batches: readonly InventoryLabelBatch[],
  batchIndex: number,
  slotsPerPage: number,
): InventoryLabelBatch[] {
  const batch = batches[batchIndex];
  if (!batch || batch.items.length < 2) {
    throw new InventoryLabelBatchPlanError("This batch cannot be split into smaller PDFs.", "PLAN_TOO_LARGE");
  }
  const splitAt = Math.ceil(batch.items.length / 2);
  const firstItems = batch.items.slice(0, splitAt);
  const secondItems = batch.items.slice(splitAt);
  const replacement = [
    { index: batchIndex, items: firstItems, startingIndex: batch.startingIndex, pageCount: Math.ceil((firstItems.length + batch.startingIndex) / slotsPerPage) },
    { index: batchIndex + 1, items: secondItems, startingIndex: 0, pageCount: Math.ceil(secondItems.length / slotsPerPage) },
  ];
  const result = [...batches.slice(0, batchIndex), ...replacement, ...batches.slice(batchIndex + 1)]
    .map((entry, index) => ({ ...entry, index }));
  if (result.reduce((total, entry) => total + entry.pageCount, 0) > INVENTORY_LABEL_BATCH_MAX_PAGES) {
    throw new InventoryLabelBatchPlanError("Splitting this batch would exceed the supported 300-sheet limit.", "PLAN_TOO_LARGE");
  }
  return result;
}

export class InventoryLabelBatchPlanError extends Error {
  constructor(message: string, readonly code: "INVALID_GEOMETRY" | "MANIFEST_ITEM_TOO_LARGE" | "PLAN_TOO_LARGE") {
    super(message);
    this.name = "InventoryLabelBatchPlanError";
  }
}

/**
 * Make a finite, ordered print plan. Non-final batches end on a sheet boundary
 * whenever the ID and history-manifest limits allow it. Every PDF starts with
 * its own fresh, server-issued preview token.
 */
export function createInventoryLabelBatchPlan(
  items: readonly InventoryLabelManifestItem[],
  slotsPerPage: number,
  startingIndex: number,
  maxAssetsPerBatch = INVENTORY_LABEL_BATCH_MAX_ASSETS,
): InventoryLabelBatchPlan {
  if (!Number.isInteger(slotsPerPage) || slotsPerPage < 1 ||
    !Number.isInteger(startingIndex) || startingIndex < 0 || startingIndex >= slotsPerPage ||
    !Number.isInteger(maxAssetsPerBatch) || maxAssetsPerBatch < 1 || maxAssetsPerBatch > INVENTORY_LABEL_BATCH_MAX_ASSETS) {
    throw new InventoryLabelBatchPlanError("Template capacity or starting slot is invalid.", "INVALID_GEOMETRY");
  }
  if (items.length > INVENTORY_LABEL_SELECTION_MAX_ITEMS) {
    throw new InventoryLabelBatchPlanError("Narrow the selection to no more than 11,700 assets.", "PLAN_TOO_LARGE");
  }

  const batches: InventoryLabelBatch[] = [];
  let offset = 0;
  let totalPages = 0;
  while (offset < items.length) {
    const remaining = items.length - offset;
    const maxCount = Math.min(remaining, maxAssetsPerBatch);
    let manifestCount = 0;
    let manifestLength = 2; // JSON array brackets
    for (let index = 0; index < maxCount; index++) {
      const pairLength = new TextEncoder().encode(JSON.stringify([items[offset + index]!.id, items[offset + index]!.asset_code])).byteLength;
      const nextLength = manifestLength + (index > 0 ? 1 : 0) + pairLength;
      if (nextLength > INVENTORY_LABEL_BATCH_MAX_MANIFEST_BYTES) break;
      manifestLength = nextLength;
      manifestCount++;
    }
    if (manifestCount === 0) {
      throw new InventoryLabelBatchPlanError(
        `Asset ${items[offset]!.asset_code} alone exceeds the 32 KiB history manifest limit.`,
        "MANIFEST_ITEM_TOO_LARGE",
      );
    }

    const isFirst = batches.length === 0;
    const batchStartingIndex = isFirst ? startingIndex : 0;
    let count = Math.min(maxCount, manifestCount);
    if (count < remaining) {
      const firstSheetCapacity = slotsPerPage - batchStartingIndex;
      const alignedCount = count >= firstSheetCapacity
        ? firstSheetCapacity + Math.floor((count - firstSheetCapacity) / slotsPerPage) * slotsPerPage
        : 0;
      if (alignedCount > 0) count = alignedCount;
      else if (!isFirst && count >= slotsPerPage) count = Math.floor(count / slotsPerPage) * slotsPerPage;
    }

    const batchItems = items.slice(offset, offset + count);
    const pageCount = Math.ceil((batchItems.length + batchStartingIndex) / slotsPerPage);
    totalPages += pageCount;
    if (totalPages > INVENTORY_LABEL_BATCH_MAX_PAGES) {
      throw new InventoryLabelBatchPlanError(
        "The plan exceeds the supported 300-sheet limit. Narrow the selection or choose another template.",
        "PLAN_TOO_LARGE",
      );
    }
    batches.push({ index: batches.length, items: batchItems, startingIndex: batchStartingIndex, pageCount });
    offset += count;
  }

  const finalBatch = batches.at(-1);
  const finalBatchUsedSlots = finalBatch ? finalBatch.items.length + finalBatch.startingIndex : 0;
  return {
    batches,
    totalLabels: items.length,
    totalPages,
    remainingSlotsOnFinalPage: finalBatch ? finalBatch.pageCount * slotsPerPage - finalBatchUsedSlots : 0,
  };
}
