import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "../../../apps/web/node_modules/@playwright/test";
import { loginForFeature } from "../../helpers/feature-login";

type AssetRef = { id: string; asset_code: string };

async function createSchoolUnit(page: Page, suffix: string): Promise<number> {
  const response = await page.request.post("/api/staff/school-units", {
    headers: { origin: process.env.OPERATOROS_E2E_FRONTEND_URL! },
    data: { name: `Synthetic Loop 07 ${suffix}`, reason: "Disposable G04 browser qualification fixture" },
  });
  expect(response.status()).toBe(201);
  return (await response.json() as { id: number }).id;
}

async function createAssets(
  page: Page,
  unitId: number,
  itemName: string,
  quantity: number,
): Promise<AssetRef[]> {
  const created: AssetRef[] = [];
  for (let remaining = quantity; remaining > 0;) {
    const count = Math.min(100, remaining);
    const response = await page.request.post("/api/inventory/assets/batch", {
      headers: { origin: process.env.OPERATOROS_E2E_FRONTEND_URL! },
      data: {
        school_unit_id: unitId,
        category: "IT",
        item_name: itemName,
        funding_source: "BOS",
        budget_year: 2026,
        quantity: count,
      },
    });
    expect(response.status()).toBe(201);
    const result = await response.json() as { created_count: number; items: AssetRef[] };
    expect(result.created_count).toBe(count);
    created.push(...result.items);
    remaining -= count;
  }
  return created;
}

async function getOrderedAssets(page: Page, search: string): Promise<AssetRef[]> {
  const assets: AssetRef[] = [];
  for (let offset = 0; ; offset += 50) {
    const params = new URLSearchParams({ limit: "50", offset: String(offset), search, status: "ACTIVE" });
    const response = await page.request.get(`/api/inventory/assets?${params}`);
    expect(response.status()).toBe(200);
    const result = await response.json() as { items: AssetRef[]; total: number };
    assets.push(...result.items);
    if (assets.length >= result.total) return assets;
  }
}

async function savePdfArtifact(name: string, bytes: Buffer): Promise<{ file: string; bytes: number; sha256: string } | null> {
  const directory = process.env.OPERATOROS_LABEL_EVIDENCE_DIR;
  if (!directory) return null;
  await mkdir(resolve(directory), { recursive: true, mode: 0o700 });
  await writeFile(resolve(directory, name), bytes);
  return { file: name, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function isInventoryLabelRequest(response: { url(): string; request(): { method(): string } }, path: string): boolean {
  return response.url().endsWith(path) && response.request().method() === "POST";
}

test("@inventory-label-loop07-accessibility @release separates tasks, restores keyboard focus, and completes calibration and stale-preview flow", async ({ page }) => {
  await loginForFeature(page);
  const frontendUrl = process.env.OPERATOROS_E2E_FRONTEND_URL!;
  const suffix = String(Date.now());
  const unitId = await createSchoolUnit(page, suffix);
  const itemName = `Synthetic Loop 07 calibration asset ${suffix}`;
  const [asset] = await createAssets(page, unitId, itemName, 1);
  const settingsResponse = await page.request.get("/api/inventory/labels/settings");
  expect(settingsResponse.status()).toBe(200);
  expect(await settingsResponse.json()).toMatchObject({ layout_version: "institutional-v1" });

  await page.addInitScript(() => {
    const pageWindow = window as Window & { __revokedLabelUrls?: string[] };
    pageWindow.__revokedLabelUrls = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url: string) => {
      pageWindow.__revokedLabelUrls!.push(url);
      revoke(url);
    };
  });
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventaris & Label Aset" })).toBeVisible();
  const opener = page.getByRole("button", { name: /Cetak Label/ });
  await opener.focus();
  await page.keyboard.press("Enter");
  let dialog = page.getByRole("dialog", { name: "Cetak Label Stiker Presisi" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Baris dipilih (0)" })).toBeDisabled();

  const taskGroup = dialog.getByRole("group", { name: "Tugas label inventaris" });
  const printTask = taskGroup.getByRole("button", { name: "Cetak label" });
  const historyTask = taskGroup.getByRole("button", { name: "Riwayat" });
  const calibrationTask = taskGroup.getByRole("button", { name: "Kalibrasi" });
  await expect(printTask).toHaveAttribute("aria-pressed", "true");
  await printTask.focus();
  await page.keyboard.press("Tab");
  await expect(historyTask).toBeFocused();
  expect(await historyTask.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
  await page.keyboard.press("Tab");
  await expect(calibrationTask).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await page.getByLabel("Pencarian").fill(itemName);
  const assetCheckbox = page.getByRole("checkbox", { name: `Pilih aset ${asset!.asset_code}` });
  await expect(assetCheckbox).toBeVisible();
  await assetCheckbox.check();
  await opener.click();
  dialog = page.getByRole("dialog", { name: "Cetak Label Stiker Presisi" });
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileBounds = await dialog.boundingBox();
  expect(mobileBounds).not.toBeNull();
  expect(mobileBounds!.x).toBeGreaterThanOrEqual(0);
  expect(mobileBounds!.x + mobileBounds!.width).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1365, height: 900 });

  await dialog.getByRole("button", { name: /Labelindo No\. 107/ }).click();
  await dialog.getByRole("button", { name: /#30/ }).click();
  await dialog.getByRole("button", { name: /Labelindo No\. 103/ }).click();
  await expect(dialog.getByText("Slot awal: #1")).toBeVisible();
  await dialog.getByRole("button", { name: /A4 Standar/ }).click();
  await calibrationTask.click();
  const calibrationRegion = dialog.locator('[aria-label="Kalibrasi Margin Printer (+X kanan, +Y atas)"]');
  await expect(calibrationRegion).toBeVisible();
  const offsetX = dialog.getByLabel("Offset Horizontal X (mm)");
  const offsetY = dialog.getByLabel("Offset Vertikal Y (mm)");
  await expect(offsetX).toHaveAttribute("min", "-25");
  await expect(offsetX).toHaveAttribute("max", "25");
  await expect(offsetY).toHaveAttribute("min", "-25");
  await expect(offsetY).toHaveAttribute("max", "25");
  await offsetX.fill("9");
  await offsetY.fill("-9");
  await dialog.getByRole("button", { name: "Reset Kalibrasi" }).click();
  await expect(offsetX).toHaveValue("0");
  await expect(offsetY).toHaveValue("0");
  await offsetX.fill("1.5");
  await offsetY.fill("-0.5");
  await dialog.getByLabel("Mode Hemat Tinta (Monokrom)").check();
  await dialog.getByLabel("Tampilkan Garis Bantu Potong").check();

  const persistedPreferences = await page.evaluate(() => JSON.parse(
    window.localStorage.getItem("operatoros:label-print-prefs:v1") ?? "{}",
  ) as { lastTemplateId?: string; byTemplate?: Record<string, { offsetX: number; offsetY: number; monochrome: boolean; cuttingGuides?: boolean }> });
  expect(persistedPreferences.lastTemplateId).toBe("a4-standard");
  expect(persistedPreferences.byTemplate?.["a4-standard"]).toMatchObject({
    offsetX: 1.5,
    offsetY: -0.5,
    monochrome: true,
    cuttingGuides: true,
  });

  const calibrationResponsePromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/calibration-pdf"));
  await dialog.getByRole("button", { name: "Lembar Kalibrasi PDF" }).click();
  const calibrationResponse = await calibrationResponsePromise;
  expect(calibrationResponse.status()).toBe(200);
  expect(calibrationResponse.headers()["content-type"]).toContain("application/pdf");
  expect(calibrationResponse.headers()["cache-control"]).toContain("no-store");
  const calibrationBytes = await calibrationResponse.body();
  expect(calibrationBytes.subarray(0, 4).toString()).toBe("%PDF");
  expect(calibrationResponse.request().postDataJSON()).toMatchObject({
    template_id: "a4-standard",
    offset_x_mm: 1.5,
    offset_y_mm: -0.5,
    monochrome: true,
    cutting_guides: true,
  });
  const calibrationArtifact = await savePdfArtifact("calibration-a4-standard-mono-guides.pdf", calibrationBytes);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Inventaris & Label Aset" })).toBeVisible();
  await page.getByLabel("Pencarian").fill(itemName);
  await expect(page.getByRole("checkbox", { name: `Pilih aset ${asset!.asset_code}` })).toBeVisible();
  await page.getByRole("checkbox", { name: `Pilih aset ${asset!.asset_code}` }).check();
  await page.getByRole("button", { name: /Cetak Label/ }).click();
  dialog = page.getByRole("dialog", { name: "Cetak Label Stiker Presisi" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Kalibrasi" }).click();
  await expect(dialog.getByLabel("Offset Horizontal X (mm)")).toHaveValue("1.5");
  await expect(dialog.getByLabel("Offset Vertikal Y (mm)")).toHaveValue("-0.5");

  await dialog.getByRole("button", { name: "Cetak label" }).click();
  await dialog.getByRole("button", { name: /Labelindo No\. 103/ }).click();
  await dialog.getByRole("button", { name: /#3/ }).click();
  await expect(dialog.getByText("Slot awal: #3")).toBeVisible();
  const historyBeforePreview = await page.request.get("/api/inventory/labels/history");
  expect(historyBeforePreview.status()).toBe(200);
  const priorHistoryIds = ((await historyBeforePreview.json()) as { items: Array<{ id: string }> }).items.map(({ id }) => id);

  let releasePreviewPdf: (() => void) | undefined;
  let signalPreviewPdf: (() => void) | undefined;
  const previewPdfArrived = new Promise<void>((resolvePromise) => { signalPreviewPdf = resolvePromise; });
  const allowPreviewPdf = new Promise<void>((resolvePromise) => { releasePreviewPdf = resolvePromise; });
  await page.route("**/api/inventory/labels/preview-pdf", async (route) => {
    signalPreviewPdf?.();
    await allowPreviewPdf;
    await route.continue();
  });
  const firstPreflightPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/preview"));
  const firstVisualPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/preview-pdf"));
  await dialog.getByRole("button", { name: "Pratinjau batch 1" }).click();
  await previewPdfArrived;
  await expect(dialog.getByRole("button", { name: /Menyusun PDF/ })).toBeDisabled();
  releasePreviewPdf?.();
  const firstPreflightResponse = await firstPreflightPromise;
  expect(firstPreflightResponse.status()).toBe(200);
  const firstPreflight = await firstPreflightResponse.json() as { preview_token: string; fits: boolean; items: Array<{ slot_index: number }> };
  expect(firstPreflight.fits).toBe(true);
  expect(firstPreflight.items.map(({ slot_index }) => slot_index)).toEqual([2]);
  const firstVisualResponse = await firstVisualPromise;
  expect(firstVisualResponse.status()).toBe(200);
  const firstVisualRequest = firstVisualResponse.request().postDataJSON() as { asset_ids: string[]; starting_index: number; preview_token: string };
  expect(firstVisualRequest).toMatchObject({ asset_ids: [asset!.id], starting_index: 2, preview_token: firstPreflight.preview_token });
  const firstVisualBytes = await firstVisualResponse.body();
  expect(firstVisualBytes.subarray(0, 4).toString()).toBe("%PDF");
  const firstPreviewHistory = await (await page.request.get("/api/inventory/labels/history")).json() as { items: Array<{ id: string }> };
  expect(firstPreviewHistory.items.map(({ id }) => id)).toEqual(priorHistoryIds);

  const updateResponse = await page.request.put(`/api/inventory/assets/${asset!.id}`, {
    headers: { origin: frontendUrl },
    data: { item_name: `${itemName} corrected after preview` },
  });
  expect(updateResponse.status()).toBe(200);
  const staleGenerationPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/pdf"));
  await dialog.getByRole("button", { name: "Buat & unduh batch 1" }).click();
  const staleGeneration = await staleGenerationPromise;
  expect(staleGeneration.status()).toBe(409);
  await expect(dialog.getByText(/Data label berubah setelah pratinjau/)).toBeVisible();
  await expect(dialog.getByTitle("Pratinjau visual PDF label")).toHaveCount(0);
  const historyAfterStale = await (await page.request.get("/api/inventory/labels/history")).json() as { items: Array<{ id: string }> };
  expect(historyAfterStale.items.map(({ id }) => id)).toEqual(priorHistoryIds);

  let releaseFinalGeneration: (() => void) | undefined;
  let signalFinalGeneration: (() => void) | undefined;
  const finalGenerationArrived = new Promise<void>((resolvePromise) => { signalFinalGeneration = resolvePromise; });
  await page.route("**/api/inventory/labels/pdf", async (route) => {
    signalFinalGeneration?.();
    await new Promise<void>((resolvePromise) => { releaseFinalGeneration = resolvePromise; });
    await route.continue();
  });
  const finalPreflightPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/preview"));
  const finalVisualPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/preview-pdf"));
  await dialog.getByRole("button", { name: "Pratinjau batch 1" }).click();
  const finalPreflightResponse = await finalPreflightPromise;
  expect(finalPreflightResponse.status()).toBe(200);
  const finalPreflight = await finalPreflightResponse.json() as { preview_token: string; fits: boolean };
  expect(finalPreflight.fits).toBe(true);
  const finalVisualResponse = await finalVisualPromise;
  expect(finalVisualResponse.status()).toBe(200);
  expect(finalVisualResponse.request().postDataJSON()).toMatchObject({ preview_token: finalPreflight.preview_token });
  const previewUrl = await dialog.getByTitle("Pratinjau visual PDF label").getAttribute("src");
  expect(previewUrl).toMatch(/^blob:/);

  const finalResponsePromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/pdf"));
  await dialog.getByRole("button", { name: "Buat & unduh batch 1" }).click();
  await finalGenerationArrived;
  const generateButton = dialog.getByRole("button", { name: "Buat & unduh batch 1" });
  await expect(generateButton).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /Menyusun PDF/ })).toBeDisabled();
  expect(await page.locator("body").innerText()).not.toContain("Cetak fisik dikonfirmasi");
  releaseFinalGeneration?.();
  const finalResponse = await finalResponsePromise;
  expect(finalResponse.status()).toBe(200);
  const finalRequest = finalResponse.request().postDataJSON() as { asset_ids: string[]; starting_index: number; preview_token: string };
  expect(finalRequest).toMatchObject({ asset_ids: [asset!.id], starting_index: 2, preview_token: finalPreflight.preview_token });
  const finalBytes = await finalResponse.body();
  expect(finalBytes.subarray(0, 4).toString()).toBe("%PDF");
  await expect.poll(() => page.evaluate((url) =>
    ((window as Window & { __revokedLabelUrls?: string[] }).__revokedLabelUrls ?? []).includes(url), previewUrl,
  )).toBe(true);
  const afterGeneration = await page.request.get("/api/inventory/labels/history");
  const generatedHistory = (await afterGeneration.json()) as { items: Array<Record<string, any>> };
  const generationId = finalResponse.headers()["x-inventory-label-generation-id"];
  expect(generatedHistory.items.find(({ id }) => id === generationId)).toMatchObject({
    asset_manifest: [{ id: asset!.id }],
    starting_index: 2,
    offset_x_mm: 0,
    offset_y_mm: 0,
    physical_print_confirmed_at: null,
  });
  await historyTask.click();
  await expect(dialog.getByText("PDF label dibuat · 103 · 1 label")).toBeVisible();
  await expect(dialog.getByText("Belum dikonfirmasi sebagai cetak fisik")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Konfirmasi cetak fisik" })).toBeVisible();
  const finalArtifact = await savePdfArtifact("labelindo-103-starting-slot-3-final.pdf", finalBytes);
  if (process.env.OPERATOROS_LABEL_EVIDENCE_DIR) {
    await writeFile(resolve(process.env.OPERATOROS_LABEL_EVIDENCE_DIR, "calibration-and-stale-preview.json"), `${JSON.stringify({
      evidence_kind: "synthetic_browser_api_qualification",
      tested_tree: process.env.OPERATOROS_LABEL_TESTED_TREE ?? "not-recorded",
      stale_preview_status: staleGeneration.status(),
      stale_preview_created_history: false,
      final_generation_id: generationId,
      final_request: { asset_ids: finalRequest.asset_ids, starting_index: finalRequest.starting_index, offsets: [finalRequest.offset_x_mm ?? 0, finalRequest.offset_y_mm ?? 0] },
      calibration_pdf: calibrationArtifact,
      visual_preview: { byte_prefix: "%PDF", token_matches_preflight: true, history_unchanged: true },
      final_pdf: finalArtifact,
      physical_print_confirmed: false,
    }, null, 2)}\n`);
  }
});

test("@inventory-label-loop07-batching @release resolves page scopes and reconciles bounded multi-batch outcomes", async ({ page }) => {
  test.setTimeout(180_000);
  await loginForFeature(page);
  const frontendUrl = process.env.OPERATOROS_E2E_FRONTEND_URL!;
  const suffix = String(Date.now());
  const unitId = await createSchoolUnit(page, suffix);
  const search = `Synthetic Loop 07 batching ${suffix}`;
  const created = await createAssets(page, unitId, search, 301);
  expect(created).toHaveLength(301);
  const orderedAssets = await getOrderedAssets(page, search);
  expect(orderedAssets).toHaveLength(301);
  expect(new Set(orderedAssets.map(({ id }) => id)).size).toBe(301);
  expect(new Set(orderedAssets.map(({ id }) => id))).toEqual(new Set(created.map(({ id }) => id)));
  const pageOne = orderedAssets.slice(0, 50);
  const pageTwo = orderedAssets.slice(50, 100);
  const pageThree = orderedAssets.slice(100, 150);
  const expectedIds = orderedAssets.map(({ id }) => id);

  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventaris & Label Aset" })).toBeVisible();
  await page.getByLabel("Pencarian").fill(search);
  await expect(page.getByRole("checkbox", { name: `Pilih aset ${pageOne[0]!.asset_code}` })).toBeVisible();
  await page.getByRole("checkbox", { name: `Pilih aset ${pageOne[0]!.asset_code}` }).check();
  const secondPageLoaded = page.waitForResponse((response) => response.url().includes("/api/inventory/assets?") && response.url().includes("offset=50"));
  await page.getByRole("button", { name: "Selanjutnya" }).click();
  expect((await secondPageLoaded).status()).toBe(200);
  await expect(page.getByText("Halaman 2 dari 7")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: `Pilih aset ${pageTwo[0]!.asset_code}` })).toBeVisible();

  const selectedManifestPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/selection-manifest"));
  await page.getByRole("button", { name: /Cetak Label/ }).click();
  let manifestResponse = await selectedManifestPromise;
  expect(manifestResponse.status()).toBe(200);
  expect(manifestResponse.request().postDataJSON()).toEqual({ scope: "IDS", asset_ids: [pageOne[0]!.id] });
  expect((await manifestResponse.json() as { items: AssetRef[] }).items.map(({ id }) => id)).toEqual([pageOne[0]!.id]);
  const dialog = page.getByRole("dialog", { name: "Cetak Label Stiker Presisi" });

  const currentPageManifestPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/selection-manifest"));
  await dialog.getByRole("button", { name: /Halaman ini/ }).click();
  manifestResponse = await currentPageManifestPromise;
  expect(manifestResponse.status()).toBe(200);
  expect(manifestResponse.request().postDataJSON()).toEqual({ scope: "IDS", asset_ids: pageTwo.map(({ id }) => id) });
  expect((await manifestResponse.json() as { items: AssetRef[] }).items.map(({ id }) => id)).toEqual(pageTwo.map(({ id }) => id));

  await dialog.getByRole("button", { name: "Tutup" }).click();
  const pageThreeAssetsPromise = page.waitForResponse((response) => response.url().includes("/api/inventory/assets?") && response.url().includes("offset=100"));
  const pageThreeManifestPromise = page.waitForResponse((response) => {
    if (!isInventoryLabelRequest(response, "/api/inventory/labels/selection-manifest")) return false;
    const body = response.request().postDataJSON() as { scope: string; asset_ids?: string[] };
    return body.scope === "IDS" && JSON.stringify(body.asset_ids) === JSON.stringify(pageThree.map(({ id }) => id));
  });
  await page.getByRole("button", { name: "Selanjutnya" }).click();
  expect((await pageThreeAssetsPromise).status()).toBe(200);
  expect((await pageThreeManifestPromise).status()).toBe(200);
  await page.getByRole("button", { name: /Cetak Label/ }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("50 aset terverifikasi dalam cakupan ini.")).toBeVisible();
  await dialog.getByRole("button", { name: "Kalibrasi" }).click();
  await dialog.getByLabel("Offset Horizontal X (mm)").fill("1.5");
  await dialog.getByLabel("Offset Vertikal Y (mm)").fill("-0.5");
  await dialog.getByRole("button", { name: "Cetak label" }).click();
  await dialog.getByRole("button", { name: /#3/ }).click();
  await expect(dialog.getByText("Slot awal: #3")).toBeVisible();

  const filteredManifestPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/selection-manifest"));
  await dialog.getByRole("button", { name: "Semua hasil filter aktif" }).click();
  manifestResponse = await filteredManifestPromise;
  expect(manifestResponse.status()).toBe(200);
  expect(manifestResponse.request().postDataJSON()).toEqual({ scope: "FILTERS", filters: { search, status: "ACTIVE" } });
  expect((await manifestResponse.json() as { items: AssetRef[] }).items.map(({ id }) => id)).toEqual(expectedIds);
  await expect(dialog.getByRole("region", { name: "Rencana batch cetak" }).getByText(/301 label/)).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Rencana batch cetak" }).getByText(/26 lembar/)).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Rencana batch cetak" }).getByText(/9 slot kosong di lembar terakhir/)).toBeVisible();
  await expect(dialog.getByText(/Batch 1: 298 label/)).toBeVisible();
  await expect(dialog.getByText(/Batch 2: 3 label/)).toBeVisible();

  await dialog.getByRole("button", { name: "Tutup" }).click();
  const filteredAssetsReloaded = page.waitForResponse((response) => response.url().includes("/api/inventory/assets?") && response.url().includes("category=IT"));
  const categoryManifestPromise = page.waitForResponse((response) => {
    if (!isInventoryLabelRequest(response, "/api/inventory/labels/selection-manifest")) return false;
    const body = response.request().postDataJSON() as { scope: string; filters?: { category?: string } };
    return body.scope === "FILTERS" && body.filters?.category === "IT";
  });
  await page.getByLabel("Filter Kategori").selectOption("IT");
  expect((await filteredAssetsReloaded).status()).toBe(200);
  await page.getByRole("button", { name: /Cetak Label/ }).click();
  const categoryManifest = await categoryManifestPromise;
  expect(categoryManifest.status()).toBe(200);
  expect((categoryManifest.request().postDataJSON() as { filters: { category: string; search: string } }).filters)
    .toMatchObject({ category: "IT", search });
  expect((await categoryManifest.json() as { items: AssetRef[] }).items.map(({ id }) => id)).toEqual(expectedIds);

  const capturedPdfs: Array<{ file: string; bytes: number; sha256: string }> = [];
  const responseLostGenerationIds: string[] = [];
  let generationAttempt = 0;
  await page.route("**/api/inventory/labels/pdf", async (route) => {
    generationAttempt++;
    if (generationAttempt === 1) {
      await route.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ detail: "Synthetic resource limit; replan explicitly." }) });
      return;
    }
    if (generationAttempt === 2) {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      const committedRequest = route.request().postDataJSON() as { asset_ids: string[]; preview_token: string; starting_index: number; offset_x_mm: number; offset_y_mm: number };
      expect(committedRequest).toMatchObject({
        asset_ids: expectedIds.slice(0, 149),
        preview_token: capturedPreviewTokens[0],
        starting_index: 2,
        offset_x_mm: 1.5,
        offset_y_mm: -0.5,
      });
      const generationId = response.headers()["x-inventory-label-generation-id"];
      expect(generationId).toBeTruthy();
      responseLostGenerationIds.push(generationId!);
      const bytes = await response.body();
      expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
      const artifact = await savePdfArtifact("batch-1-generated-response-lost.pdf", bytes);
      if (artifact) capturedPdfs.push(artifact);
      await route.abort("failed");
      return;
    }
    if (generationAttempt === 3) {
      await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: "Synthetic confirmed generation rejection." }) });
      return;
    }
    await route.continue();
  });

  const dialogForBatches = page.getByRole("dialog", { name: "Cetak Label Stiker Presisi" });
  const batchPlanRegion = dialogForBatches.getByRole("region", { name: "Rencana batch cetak" });
  const capturedPreviewTokens: string[] = [];
  const previewAttemptCounts = new Map<number, number>();
  const previewBatch = async (batchNumber: number) => {
    const preflightPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/preview"));
    const pdfPromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/preview-pdf"));
    await dialogForBatches.getByRole("button", { name: `Pratinjau batch ${batchNumber}` }).click();
    const preflightResponse = await preflightPromise;
    expect(preflightResponse.status()).toBe(200);
    const preflight = await preflightResponse.json() as { fits: boolean; preview_token: string; total_pages: number };
    expect(preflight.fits).toBe(true);
    const pdfResponse = await pdfPromise;
    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()["content-type"]).toContain("application/pdf");
    const previewRequest = pdfResponse.request().postDataJSON() as { asset_ids: string[]; starting_index: number; preview_token: string; offset_x_mm: number; offset_y_mm: number };
    expect(previewRequest).toMatchObject({ preview_token: preflight.preview_token, offset_x_mm: 1.5, offset_y_mm: -0.5 });
    expect(previewRequest.starting_index).toBe(batchNumber === 1 ? 2 : 0);
    capturedPreviewTokens[batchNumber - 1] = preflight.preview_token;
    expect(preflight.total_pages).toBe(Math.ceil((previewRequest.asset_ids.length + previewRequest.starting_index) / 12));
    const bytes = await pdfResponse.body();
    expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    const previewAttempt = (previewAttemptCounts.get(batchNumber) ?? 0) + 1;
    previewAttemptCounts.set(batchNumber, previewAttempt);
    const artifact = await savePdfArtifact(`batch-${batchNumber}-preview-${previewAttempt}.pdf`, bytes);
    if (artifact) capturedPdfs.push(artifact);
    return {
      ids: previewRequest.asset_ids,
      token: preflight.preview_token,
      starting_index: previewRequest.starting_index,
      offsets_mm: [previewRequest.offset_x_mm, previewRequest.offset_y_mm],
    };
  };
  const waitForGenerationResponse = async (batchNumber: number, batch: { ids: string[]; token: string }, expectedStatus: number) => {
    const responsePromise = page.waitForResponse((response) => isInventoryLabelRequest(response, "/api/inventory/labels/pdf"));
    await dialogForBatches.getByRole("button", { name: `Buat & unduh batch ${batchNumber}` }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(expectedStatus);
    const request = response.request().postDataJSON() as { asset_ids: string[]; preview_token: string; starting_index: number; offset_x_mm: number; offset_y_mm: number };
    expect(request.asset_ids).toEqual(batch.ids);
    expect(request.preview_token).toBe(batch.token);
    expect(request.offset_x_mm).toBe(1.5);
    expect(request.offset_y_mm).toBe(-0.5);
    expect(request.starting_index).toBe(batchNumber === 1 ? 2 : 0);
    return response;
  };

  const historyBefore = await page.request.get("/api/inventory/labels/history");
  expect(historyBefore.status()).toBe(200);
  const beforeIds = ((await historyBefore.json()) as { items: Array<{ id: string }> }).items.map(({ id }) => id);
  const firstBatch = await previewBatch(1);
  expect(firstBatch.ids).toEqual(expectedIds.slice(0, 298));
  const historyAfterPreview = await (await page.request.get("/api/inventory/labels/history")).json() as { items: Array<{ id: string }> };
  expect(historyAfterPreview.items.map(({ id }) => id)).toEqual(beforeIds);
  await waitForGenerationResponse(1, firstBatch, 413);
  await expect(dialogForBatches.getByText(/Gagal; belum tercatat/)).toBeVisible();
  await dialogForBatches.getByRole("button", { name: "Bagi batch lebih kecil" }).click();
  await expect(dialogForBatches.getByText(/Batch 1: 149 label/)).toBeVisible();
  await expect(dialogForBatches.getByText(/Batch 2: 149 label/)).toBeVisible();
  await expect(dialogForBatches.getByText(/Batch 3: 3 label/)).toBeVisible();
  await expect(batchPlanRegion.getByText("27 lembar", { exact: true })).toBeVisible();

  const uncertainBatch = await previewBatch(1);
  expect(uncertainBatch.ids).toEqual(expectedIds.slice(0, 149));
  const lostResponseOutcome = dialogForBatches.getByRole("button", { name: "Periksa riwayat batch" });
  await dialogForBatches.getByRole("button", { name: "Buat & unduh batch 1" }).click();
  await expect(lostResponseOutcome).toBeVisible();
  expect(generationAttempt).toBe(2);
  const persistedLost = await (await page.request.get("/api/inventory/labels/history")).json() as { items: Array<Record<string, any>> };
  expect(persistedLost.items.find(({ id }) => id === responseLostGenerationIds[0])?.asset_manifest.map(({ id }) => id))
    .toEqual(uncertainBatch.ids);
  await lostResponseOutcome.click();
  await expect(dialogForBatches.getByText(/PDF dari respons yang hilang tidak tersedia/)).toBeVisible();
  expect(generationAttempt).toBe(2);

  const rejectedBatch = await previewBatch(2);
  expect(rejectedBatch.ids).toEqual(expectedIds.slice(149, 298));
  await waitForGenerationResponse(2, rejectedBatch, 422);
  await expect(dialogForBatches.getByText(/Gagal; belum tercatat/)).toBeVisible();
  const historyAfterRejectedBatch = await (await page.request.get("/api/inventory/labels/history")).json() as { items: Array<{ id: string }> };
  expect(new Set(historyAfterRejectedBatch.items.map(({ id }) => id))).toEqual(new Set([...beforeIds, ...responseLostGenerationIds]));

  const retriedBatch = await previewBatch(2);
  expect(retriedBatch.ids).toEqual(rejectedBatch.ids);
  const secondSuccessResponse = await waitForGenerationResponse(2, retriedBatch, 200);
  const secondSuccessId = secondSuccessResponse.headers()["x-inventory-label-generation-id"]!;
  const secondSuccessBytes = await secondSuccessResponse.body();
  expect(secondSuccessBytes.subarray(0, 4).toString()).toBe("%PDF");
  const secondSuccessArtifact = await savePdfArtifact("batch-2-generated.pdf", secondSuccessBytes);
  if (secondSuccessArtifact) capturedPdfs.push(secondSuccessArtifact);

  const finalBatch = await previewBatch(3);
  expect(finalBatch.ids).toEqual(expectedIds.slice(298));
  const finalSuccessResponse = await waitForGenerationResponse(3, finalBatch, 200);
  const finalSuccessId = finalSuccessResponse.headers()["x-inventory-label-generation-id"]!;
  const finalSuccessBytes = await finalSuccessResponse.body();
  expect(finalSuccessBytes.subarray(0, 4).toString()).toBe("%PDF");
  const finalSuccessArtifact = await savePdfArtifact("batch-3-generated.pdf", finalSuccessBytes);
  if (finalSuccessArtifact) capturedPdfs.push(finalSuccessArtifact);

  const historyResponse = await page.request.get("/api/inventory/labels/history");
  expect(historyResponse.status()).toBe(200);
  const history = await historyResponse.json() as { items: Array<Record<string, any>> };
  const relevantIds = [responseLostGenerationIds[0], secondSuccessId, finalSuccessId];
  const generatedRecords = relevantIds.map((id) => history.items.find((entry) => entry.id === id));
  expect(generatedRecords.every(Boolean)).toBe(true);
  const actualGeneratedIds = generatedRecords.flatMap((entry) => entry!.asset_manifest.map(({ id }: AssetRef) => id));
  expect(actualGeneratedIds).toEqual(expectedIds);
  expect(new Set(actualGeneratedIds).size).toBe(expectedIds.length);
  expect(generatedRecords.map((entry) => ({
    starting_index: entry!.starting_index,
    offset_x_mm: entry!.offset_x_mm,
    offset_y_mm: entry!.offset_y_mm,
  }))).toEqual([
    { starting_index: 2, offset_x_mm: 1.5, offset_y_mm: -0.5 },
    { starting_index: 0, offset_x_mm: 1.5, offset_y_mm: -0.5 },
    { starting_index: 0, offset_x_mm: 1.5, offset_y_mm: -0.5 },
  ]);
  expect(generationAttempt).toBe(5);

  if (process.env.OPERATOROS_LABEL_EVIDENCE_DIR) {
    await writeFile(resolve(process.env.OPERATOROS_LABEL_EVIDENCE_DIR, "ordered-batch-manifests.json"), `${JSON.stringify({
      evidence_kind: "synthetic_browser_api_qualification",
      tested_tree: process.env.OPERATOROS_LABEL_TESTED_TREE ?? "not-recorded",
      selection_scope_ids: [pageOne[0]!.id],
      selection_scope_current_page_ids: pageTwo.map(({ id }) => id),
      selection_scope_all_filtered_ids: expectedIds,
      selection_order_source: "GET /api/inventory/assets pages in created_at DESC, id DESC order",
      initial_resource_rejected_ids: firstBatch.ids,
      replanned_batches: [uncertainBatch.ids, retriedBatch.ids, finalBatch.ids],
      replanned_batch_inputs: [uncertainBatch, retriedBatch, finalBatch].map(({ ids, starting_index, offsets_mm }) => ({
        asset_count: ids.length,
        first_asset_id: ids[0],
        last_asset_id: ids.at(-1),
        starting_index,
        offsets_mm,
      })),
      initial_plan: { asset_count: 301, batch_sizes: [298, 3], page_count: 26, final_sheet_open_slots: 9, first_starting_index: 2 },
      replanned_sizes: [149, 149, 3],
      generated_generation_ids: relevantIds,
      generated_asset_ids: actualGeneratedIds,
      confirmed_failure_created_record: false,
      uncertain_response_committed_generation_id: responseLostGenerationIds[0],
      uncertain_reconciled_before_continuing: true,
      pdf_artifacts: capturedPdfs,
      physical_print_confirmed: false,
    }, null, 2)}\n`);
  }
});
