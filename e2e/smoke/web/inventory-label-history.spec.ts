import { expect, test } from "../../../apps/web/node_modules/@playwright/test";
import { getRegisteredLabelTemplates } from "../../../packages/contracts/src/inventory-labels";
import { loginForFeature } from "../../helpers/feature-login";

test("@inventory-label-history @release records PDF generation, physical confirmation, and replacement separately", async ({ page }, testInfo) => {
  await loginForFeature(page, { home: true });
  const suffix = Date.now();
  const asset = {
    id: `synthetic-label-asset-${suffix}`,
    asset_code: `SD-IT-${String(suffix).slice(-4)}`,
    school_unit_id: 1,
    school_unit_name: "Synthetic Browser Unit",
    current_unit_id: 1,
    current_unit_name: "Synthetic Browser Unit",
    category: "IT",
    category_name: "Peralatan TI",
    item_name: `Synthetic print history asset ${suffix}`,
    brand: null,
    model: null,
    serial_number: null,
    location: "Synthetic Browser Room",
    funding_source: "BOS",
    funding_source_name: "BOS (ARKAS)",
    budget_year: 2026,
    arkas_account_code: null,
    purchase_document_reference: null,
    acquisition_date: "2026-01-01",
    price: 1250000,
    condition: "BAIK" as const,
    status: "ACTIVE" as const,
    retired_at: null,
    retired_reason: null,
    notes: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
  const records: Array<Record<string, any>> = [];
  await page.route("**/api/inventory/school-units", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/inventory/assets*", (route) => route.fulfill({ json: { items: [asset], total: 1, limit: 50, offset: 0 } }));
  await page.route("**/api/inventory/labels/selection-manifest", async (route) => {
    const body = route.request().postDataJSON() as any;
    return route.fulfill({ json: {
      items: (body.scope === "IDS" ? body.asset_ids : [asset.id]).map((id: string) => ({ id, asset_code: asset.asset_code })),
      missing_asset_ids: [],
    } });
  });
  await page.route("**/api/inventory/master-data", (route) => route.fulfill({ json: {
    categories: [{ code: "IT", name: "Peralatan TI", is_active: true, sort_order: 0, can_delete: false }],
    funding_sources: [{ code: "BOS", name: "BOS (ARKAS)", is_active: true, sort_order: 0, can_delete: false }],
  } }));
  await page.route("**/api/inventory/summary*", (route) => route.fulfill({ json: {
    total_assets: 1,
    total_value: asset.price,
    active_count: 1,
    retired_count: 0,
    by_condition: { baik: 1, rusak_ringan: 0, rusak_berat: 0 },
    by_category: [{ category: "IT", category_name: "Peralatan TI", count: 1 }],
    by_funding: [{ funding_source: "BOS", funding_source_name: "BOS (ARKAS)", count: 1 }],
    by_unit: [{ unit_id: 1, unit_name: "Synthetic Browser Unit", count: 1 }],
  } }));
  await page.route("**/api/inventory/labels/templates", (route) => route.fulfill({ json: { items: getRegisteredLabelTemplates() } }));
  await page.route("**/api/inventory/labels/settings", (route) => route.fulfill({ json: {
    layout_version: "institutional-v1",
    header_mode: "LOGO_AND_NAME",
    updated_at: "2026-12-08T00:00:00.000Z",
  } }));
  await page.route("**/api/inventory/labels/preview", (route) => route.fulfill({ json: { fits: true, diagnostics: [], preview_token: "synthetic-preview-token" } }));
  await page.route("**/api/inventory/labels/preview-pdf", (route) => route.fulfill({
    status: 200,
    body: "%PDF-1.4 synthetic visual preview",
    headers: { "content-type": "application/pdf", "cache-control": "no-store" },
  }));
  await page.route("**/api/inventory/labels/history**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { items: records, next_cursor: null } });
    const id = new URL(request.url()).pathname.split("/").at(-2)!;
    const record = records.find((item) => item.id === id);
    if (!record) return route.fulfill({ status: 404, json: { detail: "Synthetic generation not found" } });
    record.physical_print_confirmed_at ??= new Date().toISOString();
    record.physical_print_confirmed_by ??= "synthetic-admin";
    return route.fulfill({ json: record });
  });
  await page.route("**/api/inventory/labels/pdf", async (route) => {
    const body = route.request().postDataJSON() as any;
    const id = `synthetic-generation-${records.length + 1}`;
    const record = {
      id,
      actor_id: "synthetic-admin",
      actor_role: "admin",
      generated_at: new Date().toISOString(),
      template_id: body.template_id,
      layout_version: "institutional-v1",
      generation_kind: body.replacement ? "REPLACEMENT" : "ORIGINAL",
      replacement_of_id: body.replacement?.generation_id ?? null,
      replacement_reason: body.replacement?.reason ?? null,
      asset_manifest: body.asset_ids.map((assetId: string) => ({ id: assetId, asset_code: asset.asset_code })),
      starting_index: body.starting_index ?? 0,
      page_count: 1,
      monochrome: body.monochrome ?? false,
      cutting_guides: body.cutting_guides ?? false,
      offset_x_mm: body.offset_x_mm ?? 0,
      offset_y_mm: body.offset_y_mm ?? 0,
      output_bytes: 20,
      output_sha256: "a".repeat(64),
      physical_print_confirmed_at: null,
      physical_print_confirmed_by: null,
    };
    records.unshift(record);
    return route.fulfill({
      status: 200,
      body: "%PDF-1.4 synthetic browser fixture",
      headers: { "content-type": "application/pdf", "x-inventory-label-generation-id": id, "cache-control": "no-store" },
    });
  });

  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventaris & Label Aset" })).toBeVisible();
  await page.getByRole("checkbox", { name: `Pilih aset ${asset.asset_code}` }).check();
  await page.getByRole("button", { name: /Cetak Label/ }).click();
  const dialog = page.getByRole("dialog", { name: "Cetak Label Stiker Presisi" });
  const history = dialog.getByRole("region", { name: "Riwayat pembuatan label PDF" });

  const firstPreviewResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/labels/preview-pdf") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Pratinjau batch 1" }).click();
  expect((await firstPreviewResponse).status()).toBe(200);
  await expect(dialog.getByTitle("Pratinjau visual PDF label")).toBeVisible();

  const firstPdfResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/labels/pdf") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Buat & unduh batch 1" }).click();
  const firstPdf = await firstPdfResponse;
  expect(firstPdf.status()).toBe(200);
  expect(firstPdf.headers()["content-type"]).toContain("application/pdf");
  expect((await firstPdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  const originalId = firstPdf.headers()["x-inventory-label-generation-id"]!;
  await dialog.getByRole("button", { name: "Riwayat" }).click();
  await expect(history.getByText("Belum dikonfirmasi sebagai cetak fisik")).toBeVisible();

  const confirmationResponse = page.waitForResponse((response) =>
    response.url().endsWith(`/api/inventory/labels/history/${originalId}/confirm-print`) && response.request().method() === "POST",
  );
  await history.getByRole("button", { name: "Konfirmasi cetak fisik" }).click();
  expect((await confirmationResponse).status()).toBe(200);
  await expect(history.getByText(/Cetak fisik dikonfirmasi oleh/)).toBeVisible();

  await history.getByRole("button", { name: "Buat label pengganti" }).click();
  await dialog.getByRole("button", { name: "Cetak label" }).click();
  await dialog.getByLabel("Alasan penggantian (wajib)").fill("Label rusak saat pemasangan");
  const replacementPreviewResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/labels/preview-pdf") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Pratinjau batch 1" }).click();
  expect((await replacementPreviewResponse).status()).toBe(200);
  const replacementPdfResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/labels/pdf") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Buat & unduh batch 1" }).click();
  const replacementPdf = await replacementPdfResponse;
  expect(replacementPdf.status()).toBe(200);
  expect((await replacementPdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  const replacementRequest = replacementPdf.request().postDataJSON() as any;
  expect(replacementRequest.asset_ids).toEqual([asset.id]);
  expect(replacementRequest.replacement).toEqual({
    generation_id: originalId,
    reason: "Label rusak saat pemasangan",
  });
  const replacementId = replacementPdf.headers()["x-inventory-label-generation-id"]!;
  expect(replacementId).not.toBe(originalId);
  await dialog.getByRole("button", { name: "Riwayat" }).click();
  await expect(history.getByText("PDF label pengganti dibuat")).toBeVisible();

  expect(records.find((record) => record.id === originalId)).toMatchObject({
    generation_kind: "ORIGINAL",
    physical_print_confirmed_by: expect.any(String),
  });
  expect(records.find((record) => record.id === replacementId)).toMatchObject({
    generation_kind: "REPLACEMENT",
    replacement_of_id: originalId,
    replacement_reason: "Label rusak saat pemasangan",
    asset_manifest: [{ id: asset.id, asset_code: asset.asset_code }],
  });
  await page.screenshot({ path: testInfo.outputPath("inventory-label-history.png"), fullPage: true });
});
