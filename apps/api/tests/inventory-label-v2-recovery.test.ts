import { createHash, randomBytes } from "node:crypto";
import { expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { ensureOperatorOSDirectories, migrateExistingDatabase, openDatabase, resolveOperatorOSPaths, S61_SCHEMA_VERSION, schemaFingerprint } from "@operatoros/db";
import { S60_SCHEMA_FINGERPRINT } from "@operatoros/db/manifest";
import { startServer } from "../src/server";
import { createGoldenFixture } from "./fixtures/golden";

const root = resolve(import.meta.dir, "../../..");
const cli = join(root, "apps/api/src/backup-cli.ts");
const authCookieSecret = "synthetic-inventory-recovery-cookie-secret";
const logoBytes = readFileSync(join(import.meta.dir, "fixtures/school-logo.synthetic.png"));
const replacementLogoBytes = readFileSync(join(import.meta.dir, "fixtures/school-logo.synthetic.jpg"));

function sharedReportConfiguration(databasePath: string): { branding: unknown[]; templates: unknown[] } {
  const database = openDatabase(databasePath, { readonly: true });
  try {
    return {
      branding: database.client.query(`SELECT id,school_name,foundation_name,report_header_title,report_subtitle,
        primary_color,secondary_color,accent_color,logo_path,logo_label,footer_text,prepared_by,is_default
        FROM report_branding_configs ORDER BY id`).all(),
      templates: database.client.query("SELECT * FROM report_templates ORDER BY id").all(),
    };
  } finally {
    database.close();
  }
}

async function login(baseUrl: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify({ username: "golden-admin", password: "golden-admin-pass-1" }),
  });
  if (!response.ok) throw new Error(`synthetic administrator login failed: ${response.status}`);
  const session = response.headers.get("set-cookie")?.match(/astyx_session=([^;]+)/)?.[1];
  if (!session) throw new Error("synthetic administrator session cookie missing");
  return `astyx_session=${session}`;
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const document = await PDFDocument.load(bytes);
  const text: string[] = [];
  for (const page of document.getPages()) {
    const contents = page.node.Contents() as any;
    for (let index = 0; index < contents.size(); index++) {
      const stream = document.context.lookup(contents.lookup(index)) as any;
      const source = inflateSync(stream.getContents()).toString("latin1");
      for (const [, encoded] of source.matchAll(/<([0-9A-F]+)>\s*Tj/g)) {
        text.push(new TextDecoder("windows-1252").decode(Buffer.from(encoded!, "hex")));
      }
    }
  }
  return text.join(" ").replace(/\s+/gu, " ").trim();
}

function apiRequest(baseUrl: string, path: string, cookie: string, method = "GET", body?: unknown): Promise<Response> {
  const headers = new Headers({ cookie, origin: "http://localhost:5173" });
  if (body !== undefined && !(body instanceof FormData)) headers.set("content-type", "application/json");
  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
}

async function startIsolatedServer(dataDir: string) {
  const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir }, repositoryRoot: root });
  ensureOperatorOSDirectories(paths);
  return startServer({
    hostname: "127.0.0.1",
    port: 0,
    environment: "test",
    databasePath: paths.databasePath,
    dataPaths: paths,
    backupDir: paths.backupDir,
    auth: { authCookieSecret, allowedOrigins: ["http://localhost:5173"] },
  });
}

it("migrates S60, survives an application restart, and restores V2 settings and logo through the supported backup path", async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "operatoros-inventory-label-v2-recovery-"));
  const dataDir = join(tempRoot, "source-data");
  const databasePath = join(dataDir, "operatoros.sqlite");
  const restoredDataDir = join(tempRoot, "restored-data");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(restoredDataDir, { recursive: true, mode: 0o700 });
  const dataPaths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir }, repositoryRoot: root });
  const backupKey = randomBytes(32).toString("base64");
  const backupEnv = {
    ...process.env,
    OPERATOROS_DATA_DIR: dataDir,
    DATABASE_URL: `sqlite:///${databasePath}`,
    AUTH_COOKIE_SECRET: authCookieSecret,
    BACKUP_ENCRYPTION_KEY: backupKey,
    BACKUP_ENCRYPTION_KEY_ID: "synthetic-inventory-label-loop04",
  };
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let restoredServer: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    createGoldenFixture(databasePath, "reports-with-defaults");
    const beforeMigration = openDatabase(databasePath, { validate: false });
    let originalAssetRows: unknown[];
    try {
      beforeMigration.client.run("INSERT INTO school_units (id,name) VALUES (1,'Synthetic Origin Unit'),(2,'Synthetic Current Unit')");
      beforeMigration.client.run(`INSERT INTO inventory_assets
        (id,asset_code,school_unit_id,current_unit_id,category,item_name,funding_source,budget_year,price,status,retired_at,retired_reason)
        VALUES ('legacy-retired-asset','SD-IT-7002',1,NULL,'IT','Synthetic retired projector','BOS',2024,850000,'RETIRED','2025-11-30','Synthetic end of life')`);
      beforeMigration.client.run(`INSERT INTO inventory_label_generations
        (id,actor_id,actor_role,generated_at,template_id,layout_version,generation_kind,
         asset_manifest_json,starting_index,page_count,monochrome,cutting_guides,offset_x_mm,
         offset_y_mm,output_bytes,output_sha256)
        VALUES ('s60-v1-generation','synthetic-admin','admin','2026-12-01T00:00:00.000Z',
         '103','institutional-v1','ORIGINAL','[["legacy-retired-asset","SD-IT-7002"]]',
         0,1,0,0,0,0,128,?)`, ["a".repeat(64)]);
      beforeMigration.client.run(`INSERT INTO operations_audit_events
        (event_id,actor_id,actor_role,capability,entity_type,entity_reference,operation,risk_level,source,success,metadata,schema_version)
        VALUES ('s60-synthetic-audit','synthetic-admin','admin','manage_report_branding','REPORT_BRANDING','1',
        'SCHOOL_BRANDING_UPDATE','MEDIUM','API',1,'{}','1')`);
      originalAssetRows = beforeMigration.client.query("SELECT id,asset_code,school_unit_id,current_unit_id,category,item_name,funding_source,price,budget_year,status FROM inventory_assets ORDER BY id").all();
      beforeMigration.client.exec("DROP TABLE inventory_label_settings");
      beforeMigration.client.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S61_SCHEMA_VERSION]);
      expect(schemaFingerprint(beforeMigration.client)).toBe(S60_SCHEMA_FINGERPRINT);
    } finally {
      beforeMigration.close();
    }

    expect(migrateExistingDatabase(databasePath)).toBe("MIGRATED");
    expect(migrateExistingDatabase(databasePath)).toBe("NOOP");
    server = await startIsolatedServer(dataDir);
    let baseUrl = `http://${server.hostname}:${server.port}`;
    let cookie = await login(baseUrl);
    const initialSettings = await apiRequest(baseUrl, "/api/inventory/labels/settings", cookie);
    expect(initialSettings.status).toBe(200);
    expect(await initialSettings.json()).toMatchObject({ layout_version: "institutional-v1", header_mode: "LOGO_AND_NAME" });

    const assetResponse = await apiRequest(baseUrl, "/api/inventory/assets", cookie, "POST", {
      school_unit_id: 1,
      category: "IT",
      item_name: "Synthetic active laboratory laptop with full readable name",
      brand: "Synthetic Brand",
      location: "Synthetic lab 1",
      funding_source: "BOS",
      budget_year: 2026,
      price: 1250000,
    });
    expect(assetResponse.status).toBe(201);
    const activeAsset = await assetResponse.json() as { id: string; asset_code: string };
    const assetsBeforeLogoLifecycle = await apiRequest(baseUrl, "/api/inventory/assets", cookie);
    expect(assetsBeforeLogoLifecycle.status).toBe(200);
    const assetSnapshot = await assetsBeforeLogoLifecycle.json();

    const legacyLabel = await apiRequest(baseUrl, "/api/inventory/labels/pdf", cookie, "POST", {
      asset_ids: [activeAsset.id], template_id: "103", monochrome: false,
    });
    expect(legacyLabel.status).toBe(200);
    expect(await extractPdfText(new Uint8Array(await legacyLabel.arrayBuffer()))).toContain("Synthetic active laboratory laptop with full readable name");
    const legacyHistory = await apiRequest(baseUrl, "/api/inventory/labels/history", cookie);
    const legacyHistoryText = await legacyHistory.text();
    expect(legacyHistory.status, legacyHistoryText).toBe(200);
    const legacyHistoryBody = JSON.parse(legacyHistoryText) as { items: Array<{ id: string; layout_version: string; asset_manifest: Array<{ id: string; asset_code: string }> }> };
    expect(legacyHistoryBody.items).toContainEqual(expect.objectContaining({
      id: "s60-v1-generation",
      layout_version: "institutional-v1",
      asset_manifest: [{ id: "legacy-retired-asset", asset_code: "SD-IT-7002" }],
    }));

    const brandingList = await apiRequest(baseUrl, "/api/report-builder/branding", cookie);
    const branding = await brandingList.json() as { resolved_default: { id: number } };
    const form = new FormData();
    form.append("file", new File([logoBytes], "synthetic-school.png", { type: "image/png" }));
    const initialUpload = await apiRequest(baseUrl, `/api/report-builder/branding/${branding.resolved_default.id}/logo`, cookie, "POST", form);
    expect(initialUpload.status).toBe(200);
    const initialUploadResult = await initialUpload.json() as { sha256: string; size_bytes: number };
    expect(initialUploadResult).toMatchObject({ sha256: createHash("sha256").update(logoBytes).digest("hex"), size_bytes: logoBytes.byteLength });

    const replacementForm = new FormData();
    replacementForm.append("file", new File([replacementLogoBytes], "synthetic-replacement.jpg", { type: "image/jpeg" }));
    const replacementUpload = await apiRequest(baseUrl, `/api/report-builder/branding/${branding.resolved_default.id}/logo`, cookie, "POST", replacementForm);
    expect(replacementUpload.status).toBe(200);
    expect(await replacementUpload.json()).toMatchObject({
      sha256: createHash("sha256").update(replacementLogoBytes).digest("hex"),
      size_bytes: replacementLogoBytes.byteLength,
    });
    const removal = await apiRequest(baseUrl, `/api/report-builder/branding/${branding.resolved_default.id}/logo`, cookie, "DELETE");
    expect(removal.status).toBe(200);
    const noLogoBranding = await apiRequest(baseUrl, "/api/report-builder/branding", cookie);
    expect((await noLogoBranding.json() as { resolved_default: { logo_preview_url: string | null } }).resolved_default.logo_preview_url).toBeNull();

    const finalUploadForm = new FormData();
    finalUploadForm.append("file", new File([logoBytes], "synthetic-school.png", { type: "image/png" }));
    const upload = await apiRequest(baseUrl, `/api/report-builder/branding/${branding.resolved_default.id}/logo`, cookie, "POST", finalUploadForm);
    expect(upload.status).toBe(200);
    const uploadResult = await upload.json() as { sha256: string; size_bytes: number };
    expect(uploadResult).toMatchObject({ sha256: initialUploadResult.sha256, size_bytes: logoBytes.byteLength });
    const assetsAfterLogoLifecycle = await apiRequest(baseUrl, "/api/inventory/assets", cookie);
    expect(await assetsAfterLogoLifecycle.json()).toEqual(assetSnapshot);
    const sharedReportBeforeV2Activation = sharedReportConfiguration(databasePath);

    const activate = await apiRequest(baseUrl, "/api/inventory/labels/settings", cookie, "PUT", {
      layout_version: "institutional-v2", header_mode: "LOGO_ONLY",
    });
    expect(activate.status).toBe(200);
    expect(await activate.json()).toMatchObject({ layout_version: "institutional-v2", header_mode: "LOGO_ONLY" });
    expect(sharedReportConfiguration(databasePath)).toEqual(sharedReportBeforeV2Activation);
    const assetRowsBeforeRestart = await apiRequest(baseUrl, "/api/inventory/assets", cookie);
    expect(assetRowsBeforeRestart.status).toBe(200);
    const v2Request = {
      asset_ids: [activeAsset.id], template_id: "103", monochrome: true,
    };
    const v2Preflight = await apiRequest(baseUrl, "/api/inventory/labels/preview", cookie, "POST", v2Request);
    expect(v2Preflight.status).toBe(200);
    const v2Preview = await v2Preflight.json() as { fits: boolean; preview_token?: string };
    expect(v2Preview.fits).toBe(true);
    expect(typeof v2Preview.preview_token).toBe("string");
    const visualPreview = await apiRequest(baseUrl, "/api/inventory/labels/preview-pdf", cookie, "POST", {
      ...v2Request, preview_token: v2Preview.preview_token,
    });
    expect(visualPreview.status).toBe(200);
    expect(visualPreview.headers.get("content-type")?.toLowerCase()).toContain("application/pdf");
    const v2Label = await apiRequest(baseUrl, "/api/inventory/labels/pdf", cookie, "POST", {
      ...v2Request, preview_token: v2Preview.preview_token,
    });
    expect(v2Label.status).toBe(200);
    const v2Bytes = new Uint8Array(await v2Label.arrayBuffer());
    expect(Buffer.from(v2Bytes).toString("latin1")).toContain("/Subtype /Image");
    expect(await extractPdfText(v2Bytes)).toContain("Synthetic Origin Unit");
    await server.stop();
    server = undefined;

    server = await startIsolatedServer(dataDir);
    baseUrl = `http://${server.hostname}:${server.port}`;
    cookie = await login(baseUrl);
    const restartedSettings = await apiRequest(baseUrl, "/api/inventory/labels/settings", cookie);
    expect(await restartedSettings.json()).toMatchObject({ layout_version: "institutional-v2", header_mode: "LOGO_ONLY" });
    const restartedBranding = await apiRequest(baseUrl, "/api/report-builder/branding", cookie);
    const restartedBrand = await restartedBranding.json() as { resolved_default: { id: number; logo_preview_url: string | null } };
    expect(restartedBrand.resolved_default).toMatchObject({ id: branding.resolved_default.id, logo_preview_url: expect.stringContaining(uploadResult.sha256) });
    const retrievedLogo = await apiRequest(baseUrl, `/api/report-builder/branding/${branding.resolved_default.id}/logo`, cookie);
    expect(retrievedLogo.status).toBe(200);
    expect(retrievedLogo.headers.get("content-type")).toBe("image/png");
    expect(createHash("sha256").update(new Uint8Array(await retrievedLogo.arrayBuffer())).digest("hex")).toBe(uploadResult.sha256);
    await server.stop();
    server = undefined;

    const backup = Bun.spawnSync([process.execPath, cli, "backup"], { cwd: root, env: backupEnv, stdout: "pipe", stderr: "pipe" });
    expect(backup.exitCode).toBe(0);
    const artifact = backup.stdout.toString().trim().replace("Encrypted backup completed: ", "");
    expect(artifact).toContain(dataPaths.backupDir);
    const restore = Bun.spawnSync([process.execPath, cli, "restore-disposable", artifact, restoredDataDir], { cwd: root, env: backupEnv, stdout: "pipe", stderr: "pipe" });
    expect(restore.exitCode).toBe(0);

    const restoredDatabase = openDatabase(join(restoredDataDir, "operatoros.sqlite"));
    const sourceSnapshot = openDatabase(databasePath, { readonly: true });
    try {
      expect(schemaFingerprint(restoredDatabase.client)).toBe(schemaFingerprint(sourceSnapshot.client));
      const restoredSettings = restoredDatabase.client.query("SELECT layout_version,header_mode FROM inventory_label_settings WHERE id=1").get();
      expect(restoredSettings).toEqual({ layout_version: "institutional-v2", header_mode: "LOGO_ONLY" });
      const restoredLogoReference = restoredDatabase.client.query("SELECT logo_path FROM report_branding_configs WHERE id=?").get(branding.resolved_default.id) as { logo_path: string };
      expect(restoredLogoReference.logo_path).toBe(`operatoros-logo-v1:image/png:${uploadResult.sha256}:${uploadResult.size_bytes}`);
      expect(createHash("sha256").update(readFileSync(join(restoredDataDir, "upp-reports", "sha256", uploadResult.sha256.slice(0, 2), uploadResult.sha256))).digest("hex")).toBe(uploadResult.sha256);
      const restoredAssets = restoredDatabase.client.query("SELECT id,asset_code,school_unit_id,current_unit_id,category,item_name,funding_source,price,budget_year,status FROM inventory_assets ORDER BY id").all();
      expect(restoredAssets).toContainEqual((originalAssetRows as any[])[0]);
      expect(restoredAssets).toContainEqual(expect.objectContaining({
        id: activeAsset.id,
        asset_code: activeAsset.asset_code,
        school_unit_id: 1,
        current_unit_id: 1,
        category: "IT",
        item_name: "Synthetic active laboratory laptop with full readable name",
        funding_source: "BOS",
        price: 1250000,
        budget_year: 2026,
        status: "ACTIVE",
      }));
      expect(restoredDatabase.client.query("SELECT id,name FROM school_units WHERE id IN (1,2) ORDER BY id").all()).toEqual([
        { id: 1, name: "Synthetic Origin Unit" },
        { id: 2, name: "Synthetic Current Unit" },
      ]);
      const restoredHistory = restoredDatabase.client.query("SELECT id,layout_version FROM inventory_label_generations ORDER BY sequence").all() as Array<{ id: string; layout_version: string }>;
      expect(restoredHistory[0]).toEqual({ id: "s60-v1-generation", layout_version: "institutional-v1" });
      expect(restoredHistory).toHaveLength(3);
      expect(restoredHistory.map((entry) => entry.layout_version)).toEqual([
        "institutional-v1", "institutional-v1", "institutional-v2",
      ]);
      expect(restoredDatabase.client.query("SELECT event_id,operation FROM operations_audit_events WHERE event_id='s60-synthetic-audit'").get()).toEqual({ event_id: "s60-synthetic-audit", operation: "SCHOOL_BRANDING_UPDATE" });
        expect(restoredDatabase.client.query("SELECT id,school_name,report_header_title,logo_path,is_default FROM report_branding_configs WHERE id=?").get(branding.resolved_default.id)).toMatchObject({
          id: branding.resolved_default.id,
          school_name: "Synthetic School",
          report_header_title: "Management Analytics Report",
          is_default: 1,
        });
      expect(restoredDatabase.client.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
      expect(restoredDatabase.client.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      restoredDatabase.close();
      sourceSnapshot.close();
    }

    restoredServer = await startIsolatedServer(restoredDataDir);
    const restoredBaseUrl = `http://${restoredServer.hostname}:${restoredServer.port}`;
    const restoredCookie = await login(restoredBaseUrl);
    const restoredSettingsResponse = await apiRequest(restoredBaseUrl, "/api/inventory/labels/settings", restoredCookie);
    expect(await restoredSettingsResponse.json()).toMatchObject({ layout_version: "institutional-v2", header_mode: "LOGO_ONLY" });
    const restoredRequest = {
      asset_ids: [activeAsset.id], template_id: "103", monochrome: false,
    };
    const restoredPreflight = await apiRequest(restoredBaseUrl, "/api/inventory/labels/preview", restoredCookie, "POST", restoredRequest);
    expect(restoredPreflight.status).toBe(200);
    const restoredPreview = await restoredPreflight.json() as { fits: boolean; preview_token?: string };
    expect(restoredPreview.fits).toBe(true);
    expect(typeof restoredPreview.preview_token).toBe("string");
    const restoredVisualPreview = await apiRequest(restoredBaseUrl, "/api/inventory/labels/preview-pdf", restoredCookie, "POST", {
      ...restoredRequest, preview_token: restoredPreview.preview_token,
    });
    expect(restoredVisualPreview.status).toBe(200);
    const restoredPdf = await apiRequest(restoredBaseUrl, "/api/inventory/labels/pdf", restoredCookie, "POST", {
      ...restoredRequest, preview_token: restoredPreview.preview_token,
    });
    expect(restoredPdf.status).toBe(200);
    const restoredPdfBytes = new Uint8Array(await restoredPdf.arrayBuffer());
    expect(Buffer.from(restoredPdfBytes).toString("latin1")).toContain("/Subtype /Image");
    expect(await extractPdfText(restoredPdfBytes)).toContain("Synthetic active laboratory laptop with full readable name");
  } finally {
    await server?.stop();
    await restoredServer?.stop();
    rmSync(tempRoot, { recursive: true, force: true });
  }
}, 60000);
