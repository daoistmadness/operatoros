import { expect, test } from "../../../apps/web/node_modules/@playwright/test";
import { addWorksheet, appendRow, createWorkbook, loadXlsxWorkbook, writeXlsxWorkbook } from "../../../packages/excel/src/index";
import { loginForFeature } from "../../helpers/feature-login";

const INVENTORY_IMPORT_HEADERS = [
  "Unit Perolehan ID", "Unit Saat Ini ID", "Kode Kategori", "Nama Barang", "Merek", "Model", "Nomor Seri",
  "Lokasi / Ruangan", "Kode Sumber Dana", "Tahun Anggaran", "Kode Rekening ARKAS", "Referensi Dokumen Pembelian",
  "Tanggal Perolehan (YYYY-MM-DD)", "Harga (IDR)", "Kondisi", "Catatan",
];

test("@inventory-master-data @release manages category and funding options without discarding an asset draft", async ({ page }) => {
  await loginForFeature(page, { home: true });
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventaris & Label Aset" })).toBeVisible();

  await page.getByRole("button", { name: "Tambah Aset" }).click();
  await page.getByLabel("Nama Barang *").fill("Aset uji master data");
  await page.getByRole("dialog", { name: "Tambah Aset Baru" }).getByRole("button", { name: "Kelola" }).first().click();

  const manager = page.getByRole("dialog", { name: "Kelola Data Inventaris" });
  await expect(manager.getByRole("heading", { name: "Kategori Aset" })).toBeVisible();
  await expect(manager.getByRole("heading", { name: "Sumber Dana" })).toBeVisible();

  const categories = manager.getByRole("region", { name: "Kategori Aset" });
  await categories.getByLabel("Kode kategori baru").fill("ZQX");
  await categories.getByLabel("Nama kategori baru").fill("Kategori Uji Browser");
  await categories.getByRole("button", { name: "Tambah" }).click();
  await expect(categories.getByLabel("Nama kategori ZQX")).toHaveValue("Kategori Uji Browser");

  const funding = manager.getByRole("region", { name: "Sumber Dana" });
  await funding.getByLabel("Nama sumber dana baru").fill("Sumber Uji Browser");
  const fundingCreated = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/master-data/funding-sources") &&
    response.request().method() === "POST" &&
    response.status() === 201,
  );
  await funding.getByRole("button", { name: "Tambah" }).click();
  const fundingEntry = await (await fundingCreated).json() as { code: string };
  await expect(funding.getByLabel(`Nama sumber dana ${fundingEntry.code}`)).toHaveValue("Sumber Uji Browser");

  await manager.getByRole("button", { name: "Close dialog" }).click();
  const registration = page.getByRole("dialog", { name: "Tambah Aset Baru" });
  await expect(registration.getByLabel("Nama Barang *")).toHaveValue("Aset uji master data");
  await expect(page.locator("#reg-cat option").filter({ hasText: "Kategori Uji Browser" })).toHaveCount(1);
  await expect(page.locator("#reg-fund option").filter({ hasText: "Sumber Uji Browser" })).toHaveCount(1);
});

test("@inventory-school-units @release loads active units for single and batch asset registration", async ({ page }) => {
  await loginForFeature(page, { home: true });
  const schoolUnitsUrl = "/api/inventory/school-units";
  const initialLookup = await page.request.get(schoolUnitsUrl);
  expect(initialLookup.status()).toBe(200);
  expect(await initialLookup.json()).toBeInstanceOf(Array);

  const suffix = Date.now();
  const createdUnitResponse = await page.request.post("/api/staff/school-units", {
    headers: { origin: process.env.OPERATOROS_E2E_FRONTEND_URL! },
    data: { name: `Synthetic Inventory Unit ${suffix}`, reason: "Disposable Inventory lookup E2E fixture" },
  });
  expect(createdUnitResponse.status()).toBe(201);
  const createdUnit = await createdUnitResponse.json() as { id: number };
  const lookup = await page.request.get(schoolUnitsUrl);
  expect(lookup.status()).toBe(200);
  const units = await lookup.json() as Array<{ id: number; name: string; status: "ACTIVE" | "INACTIVE" }>;
  const activeUnits = units.filter((unit) => unit.status === "ACTIVE");
  expect(activeUnits.some((unit) => unit.id === createdUnit.id)).toBe(true);

  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventaris & Label Aset" })).toBeVisible();
  await page.getByRole("button", { name: "Tambah Aset" }).click();
  const single = page.getByRole("dialog", { name: "Tambah Aset Baru" });
  const singleUnit = single.getByLabel("Pilih Unit Sekolah");
  await expect(singleUnit.locator("option")).toHaveCount(activeUnits.length + 1);
  expect(await singleUnit.locator("option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value)))
    .toEqual(["", ...activeUnits.map((unit) => String(unit.id))]);
  if (activeUnits.length === 1) await expect(singleUnit).toHaveValue(String(activeUnits[0]!.id));
  else await expect(singleUnit).toHaveValue("");
  await singleUnit.selectOption(String(createdUnit.id));
  const singleName = `Synthetic single asset ${suffix}`;
  await single.getByLabel("Nama Barang *").fill(singleName);
  const singleRequest = page.waitForResponse((response) => response.url().endsWith("/api/inventory/assets") && response.request().method() === "POST");
  await single.getByRole("button", { name: "Simpan Aset" }).click();
  const singleResponse = await singleRequest;
  expect(singleResponse.status()).toBe(201);
  expect(singleResponse.request().postDataJSON()).toMatchObject({ school_unit_id: createdUnit.id, item_name: singleName });

  await page.getByRole("button", { name: "Tambah Massal" }).click();
  const batch = page.getByRole("dialog", { name: "Pendaftaran Aset Massal (Batch)" });
  await page.setViewportSize({ width: 720, height: 450 });
  const batchFields = batch.getByRole("region", { name: "Batch asset registration fields" });
  await batchFields.focus();
  await page.keyboard.press("End");
  await expect.poll(() => batchFields.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(batch.getByRole("button", { name: "Daftarkan 10 Aset" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const batchUnit = batch.getByLabel("Pilih Unit Sekolah");
  await expect(batchUnit.locator("option")).toHaveCount(activeUnits.length + 1);
  expect(await batchUnit.locator("option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value)))
    .toEqual(["", ...activeUnits.map((unit) => String(unit.id))]);
  if (activeUnits.length === 1) await expect(batchUnit).toHaveValue(String(activeUnits[0]!.id));
  else await expect(batchUnit).toHaveValue("");
  await batchUnit.selectOption(String(createdUnit.id));
  const batchName = `Synthetic batch asset ${suffix}`;
  await batch.getByLabel("Nama Barang *").fill(batchName);
  await batch.getByLabel("Jumlah Unit (1-100) *").fill("1");
  const batchRequest = page.waitForResponse((response) => response.url().endsWith("/api/inventory/assets/batch") && response.request().method() === "POST");
  await batch.getByRole("button", { name: "Daftarkan 1 Aset" }).click();
  const batchResponse = await batchRequest;
  expect(batchResponse.status()).toBe(201);
  expect(batchResponse.request().postDataJSON()).toMatchObject({ school_unit_id: createdUnit.id, item_name: batchName, quantity: 1 });

  await page.goto("/inventory");
  const assetRecords = page.getByRole("region", { name: "Inventory asset records" });
  await assetRecords.focus();
  expect(await assetRecords.evaluate((element) => document.activeElement === element)).toBe(true);
  const singleAssetRow = assetRecords.getByRole("row").filter({ hasText: singleName });
  await assetRecords.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  await expect(singleAssetRow.getByRole("button", { name: /Edit asset/ })).toBeVisible();
});

test("@inventory-xlsx-import @release previews and confirms a new asset workbook", async ({ page }) => {
  await loginForFeature(page, { home: true });
  const templateResponse = await page.request.get("/api/inventory/import/template.xlsx");
  expect(templateResponse.status()).toBe(200);
  expect(templateResponse.headers()["content-type"]).toContain("spreadsheetml");
  const template = await loadXlsxWorkbook(await templateResponse.body());
  expect(template.getWorksheet("Data Aset")?.getRow(1).values).toEqual([undefined, ...INVENTORY_IMPORT_HEADERS]);

  const suffix = Date.now();
  const workbook = createWorkbook({ exportType: "inventory-asset-import-template" });
  const sheet = addWorksheet(workbook, "Data Aset");
  appendRow(sheet, INVENTORY_IMPORT_HEADERS);
  appendRow(sheet, [1, null, "IT", `Synthetic XLSX asset ${suffix}`, "E2E", null, `SERIAL-${suffix}`, "Ruang Uji", "BOS", 2026, null, null, "2026-03-04", 1250000, "BAIK", "Synthetic browser import"]);
  const bytes = await writeXlsxWorkbook(workbook);

  await page.goto("/inventory");
  await page.getByRole("button", { name: "Impor Excel" }).click();
  const dialog = page.getByRole("dialog", { name: "Impor Aset dari Excel" });
  await dialog.locator("#inventory-import-file").setInputFiles({
    name: "inventory-import.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(bytes),
  });
  const previewResponse = page.waitForResponse((response) => response.url().endsWith("/api/inventory/import/preview"));
  await dialog.getByRole("button", { name: "Pratinjau" }).click();
  expect((await previewResponse).status()).toBe(200);
  await expect(dialog.getByText("1 baris · 1 valid · 0 bermasalah")).toBeVisible();

  const commitResponse = page.waitForResponse((response) => response.url().endsWith("/api/inventory/import/commit"));
  await dialog.getByRole("button", { name: "Impor aset" }).click();
  const commit = await commitResponse;
  expect(commit.status()).toBe(201);
  expect(await commit.json()).toMatchObject({ created_count: 1, idempotent_replay: false });
  await expect(dialog.getByText("1 aset berhasil diimpor.")).toBeVisible();
});
