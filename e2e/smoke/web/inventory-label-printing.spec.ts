import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "../../../apps/web/node_modules/@playwright/test";
import { loginForFeature } from "../../helpers/feature-login";

test("@inventory-label-printing @release resolves a selected asset, previews the authoritative PDF, and records only final generation", async ({ page }) => {
  await loginForFeature(page);
  const frontendUrl = process.env.OPERATOROS_E2E_FRONTEND_URL!;
  const suffix = Date.now();
  const unitsResponse = await page.request.get("/api/inventory/school-units");
  expect(unitsResponse.status()).toBe(200);
  const unitResponse = await page.request.post("/api/staff/school-units", {
    headers: { origin: frontendUrl },
    data: { name: `Synthetic G04 Unit ${suffix}`, reason: "Disposable label printing E2E fixture" },
  });
  expect(unitResponse.status()).toBe(201);
  const unit = await unitResponse.json() as { id: number };

  const createdResponse = await page.request.post("/api/inventory/assets", {
    headers: { origin: frontendUrl },
    data: {
      school_unit_id: unit.id,
      category: "IT",
      item_name: `Synthetic G04 label ${suffix}`,
      funding_source: "BOS",
      budget_year: 2026,
    },
  });
  expect(createdResponse.status()).toBe(201);
  const asset = await createdResponse.json() as { id: string; asset_code: string };
  const beforeHistory = await (await page.request.get("/api/inventory/labels/history")).json() as { items: Array<{ id: string }> };

  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventaris & Label Aset" })).toBeVisible();
  await page.getByLabel("Pencarian").fill(`Synthetic G04 label ${suffix}`);
  const assetCheckbox = page.getByRole("checkbox", { name: `Pilih aset ${asset.asset_code}` });
  await expect(assetCheckbox).toBeVisible();
  await assetCheckbox.check();
  const selectionResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/labels/selection-manifest") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /Cetak Label/ }).click();

  const dialog = page.getByRole("dialog", { name: "Cetak Label Stiker Presisi" });
  expect((await selectionResponse).status()).toBe(200);
  const previewResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/labels/preview-pdf") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Pratinjau batch 1" }).click();
  const preview = await previewResponse;
  expect(preview.status()).toBe(200);
  expect(preview.headers()["content-type"]).toContain("application/pdf");
  expect(preview.headers()["cache-control"]).toContain("no-store");
  const previewBytes = await preview.body();
  expect(previewBytes.subarray(0, 4).toString()).toBe("%PDF");
  await expect(dialog.getByTitle("Pratinjau visual PDF label")).toBeVisible();
  const afterPreview = await (await page.request.get("/api/inventory/labels/history")).json() as { items: Array<{ id: string }> };
  expect(afterPreview.items.map(({ id }) => id)).toEqual(beforeHistory.items.map(({ id }) => id));

  const generationResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/inventory/labels/pdf") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Buat & unduh batch 1" }).click();
  const generated = await generationResponse;
  expect(generated.status()).toBe(200);
  expect(generated.headers()["content-type"]).toContain("application/pdf");
  const generationId = generated.headers()["x-inventory-label-generation-id"];
  expect(generationId).toBeTruthy();
  const requestBody = generated.request().postDataJSON() as { asset_ids: string[]; preview_token?: string };
  expect(requestBody.asset_ids).toEqual([asset.id]);
  expect(requestBody.preview_token).toBeTruthy();
  const generatedBytes = await generated.body();

  const evidenceDirectory = process.env.OPERATOROS_LABEL_EVIDENCE_DIR;
  if (evidenceDirectory) {
    const outputDirectory = resolve(evidenceDirectory);
    await mkdir(outputDirectory, { recursive: true });
    const previewFile = "selected-standard-preview.pdf";
    const generatedFile = "selected-standard-generated.pdf";
    await writeFile(resolve(outputDirectory, previewFile), previewBytes);
    await writeFile(resolve(outputDirectory, generatedFile), generatedBytes);
    const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
    const previewRequest = preview.request().postDataJSON() as Record<string, unknown>;
    const { preview_token: _previewToken, ...previewInputs } = previewRequest;
    const { preview_token: _generationToken, ...generationInputs } = requestBody;
    await writeFile(resolve(outputDirectory, "manifest.json"), `${JSON.stringify({
      evidence_kind: "synthetic_browser_e2e",
      generation_id: generationId,
      preview_pdf: { file: previewFile, sha256: hash(previewBytes), bytes: previewBytes.byteLength },
      generated_pdf: { file: generatedFile, sha256: hash(generatedBytes), bytes: generatedBytes.byteLength },
      preview_inputs: previewInputs,
      generation_inputs: generationInputs,
      ordered_assets: [{ position: 1, id: asset.id, asset_code: asset.asset_code }],
      physical_print_confirmed: false,
      snapshot_tokens_recorded: false,
    }, null, 2)}\n`);
  }

  const historyResponse = await page.request.get("/api/inventory/labels/history");
  expect(historyResponse.status()).toBe(200);
  const history = await historyResponse.json() as { items: Array<Record<string, any>> };
  expect(history.items.find(({ id }) => id === generationId)).toMatchObject({
    id: generationId,
    asset_manifest: [{ id: asset.id, asset_code: asset.asset_code }],
    physical_print_confirmed_at: null,
  });
  await dialog.getByRole("button", { name: "Riwayat" }).click();
  await expect(dialog.getByText("Belum dikonfirmasi sebagai cetak fisik").first()).toBeVisible();
});
