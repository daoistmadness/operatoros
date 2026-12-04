import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { openDatabase } from "@operatoros/db";
import { createApp } from "../src/app";
import { managedSchoolLogoReference, parseManagedSchoolLogo, SCHOOL_LOGO_MAX_BYTES, validateSchoolLogo } from "../src/domains/report-branding-logo";
import { backupAttachmentSources, backupAttachmentsMatch, installBackupAttachments, removeUnreferencedReportFiles, reportFilePath, storedReportFile } from "../src/domains/upp-report-files";
import { extractBackupPayload, writeBackupPayload } from "../src/security/backup-payload";
import { excelUploadLimitForRequest } from "../src/import/excel-upload-admission";
import { createGoldenFixture } from "./fixtures/golden";

const secret = "astryx-test-only-cookie-secret-32-chars";
const png = readFileSync(join(import.meta.dir, "fixtures", "school-logo.synthetic.png"));
const jpeg = readFileSync(join(import.meta.dir, "fixtures", "school-logo.synthetic.jpg"));

async function login(app: ReturnType<typeof createApp>, username: string, password: string): Promise<string> {
  const response = await app.handle(new Request("http://local/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  }));
  const session = response.headers.get("set-cookie")?.match(/astyx_session=([^;]+)/)?.[1];
  if (!session) throw new Error("session cookie missing");
  return `astyx_session=${session}`;
}

function logoForm(bytes: Uint8Array, name: string, type: string): FormData {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  return form;
}

function upload(app: ReturnType<typeof createApp>, id: number, cookie: string, bytes: Uint8Array, name: string, type: string): Promise<Response> {
  return app.handle(new Request(`http://local/api/report-builder/branding/${id}/logo`, {
    method: "POST",
    headers: { cookie, origin: "http://localhost:5173" },
    body: logoForm(bytes, name, type),
  }));
}

describe("school logo validation and persistence", () => {
  it("accepts bounded PNG/JPEG content and rejects malformed or unsupported images", async () => {
    await expect(validateSchoolLogo(png, "image/png")).resolves.toMatchObject({ mimeType: "image/png", width: 16, height: 16, sizeBytes: png.byteLength });
    await expect(validateSchoolLogo(jpeg, "image/jpeg")).resolves.toMatchObject({ mimeType: "image/jpeg", width: 16, height: 16, sizeBytes: jpeg.byteLength });
    await expect(validateSchoolLogo(png, "image/jpeg")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(new Uint8Array(png.subarray(0, 20)), "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(Buffer.from("<svg></svg>"), "image/svg+xml")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(new Uint8Array(SCHOOL_LOGO_MAX_BYTES + 1), "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    const corruptJpeg = new Uint8Array(jpeg);
    corruptJpeg[108] = 0xe0;
    await expect(validateSchoolLogo(corruptJpeg, "image/jpeg")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    expect(excelUploadLimitForRequest("POST", "/api/report-builder/branding/2/logo")).toBe(SCHOOL_LOGO_MAX_BYTES);

    const excessiveDimensions = new Uint8Array(png);
    new DataView(excessiveDimensions.buffer).setUint32(16, 5000);
    new DataView(excessiveDimensions.buffer).setUint32(20, 5000);
    await expect(validateSchoolLogo(excessiveDimensions, "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");

    expect(parseManagedSchoolLogo("/etc/passwd")).toBeNull();
    expect(parseManagedSchoolLogo("../../etc/passwd")).toBeNull();
    const reference = managedSchoolLogoReference({ mimeType: "image/png", sha256: "a".repeat(64), sizeBytes: png.byteLength });
    expect(parseManagedSchoolLogo(reference)).toEqual({ mimeType: "image/png", sha256: "a".repeat(64), sizeBytes: png.byteLength });
    expect(() => parseManagedSchoolLogo("operatoros-logo-v1:../../etc/passwd")).toThrow("REPORT_BRANDING_LOGO_REFERENCE_INVALID");
  });

  it("enforces admin upload, safely replaces and removes shared files, audits mutations, and backs up/restores logo bytes", async () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-branding-logo-"));
    const databasePath = join(root, "operatoros.sqlite");
    const backupPath = join(root, "backup.payload");
    const snapshotPath = join(root, "snapshot.sqlite");
    const extractedDir = join(root, "extracted");
    const restoredDataDir = join(root, "restored-data");
    createGoldenFixture(databasePath, "reports-with-defaults");
    const database = openDatabase(databasePath);
    const app = createApp({ databaseHandle: database, auth: { authCookieSecret: secret, auditDir: root } });
    try {
      const adminCookie = await login(app, "golden-admin", "golden-admin-pass-1");
      const staffCookie = await login(app, "golden-staff", "golden-staff-pass-1");
      const brandId = Number((database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number }).id);

      const denied = await upload(app, brandId, staffCookie, png, "logo.png", "image/png");
      expect(denied.status).toBe(403);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual({ logo_path: null });

      const saved = await upload(app, brandId, adminCookie, png, "logo.png", "image/png");
      expect(saved.status).toBe(200);
      const savedBody = await saved.json() as { sha256: string; size_bytes: number; mime_type: string; cleanup_pending: boolean };
      expect(savedBody).toMatchObject({ size_bytes: png.byteLength, mime_type: "image/png", cleanup_pending: false });
      const initialReference = database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId) as { logo_path: string };
      const initialLogo = parseManagedSchoolLogo(initialReference.logo_path)!;
      const initialPath = reportFilePath(dirname(databasePath), initialLogo.sha256);
      expect(readFileSync(initialPath)).toEqual(png);

      const managedClear = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}`, {
        method: "PATCH",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ logo_path: null }),
      }));
      expect(managedClear.status).toBe(409);
      const unmanagedReference = managedSchoolLogoReference({ mimeType: "image/png", sha256: "b".repeat(64), sizeBytes: png.byteLength });
      const managedOverwrite = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}`, {
        method: "PATCH",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ logo_path: unmanagedReference }),
      }));
      expect(managedOverwrite.status).toBe(409);
      const managedCreate = await app.handle(new Request("http://local/api/report-builder/branding", {
        method: "POST",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({
          school_name: "Invalid Synthetic Branding", report_header_title: "Invalid Synthetic Branding", report_subtitle: "Synthetic",
          primary_color: "#1E3A8A", secondary_color: "#0F172A", accent_color: "#F97316", logo_path: unmanagedReference,
          footer_text: "Synthetic", prepared_by: "Test", is_default: false,
        }),
      }));
      expect(managedCreate.status).toBe(409);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual(initialReference);
      expect(readFileSync(initialPath)).toEqual(png);

      const legacyBrandResponse = await app.handle(new Request("http://local/api/report-builder/branding", {
        method: "POST",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({
          school_name: "Synthetic Legacy Branding", report_header_title: "Synthetic Legacy Branding", report_subtitle: "Synthetic",
          primary_color: "#1E3A8A", secondary_color: "#0F172A", accent_color: "#F97316", logo_path: "/legacy/logo.png",
          footer_text: "Synthetic", prepared_by: "Test", is_default: false,
        }),
      }));
      expect(legacyBrandResponse.status).toBe(200);
      const legacyBrand = await legacyBrandResponse.json() as { id: number };
      const legacyPatch = await app.handle(new Request(`http://local/api/report-builder/branding/${legacyBrand.id}`, {
        method: "PATCH",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ logo_path: "/legacy/replacement.png" }),
      }));
      expect(legacyPatch.status).toBe(200);
      const brandingAudit = database.client.query("SELECT operation, changed_fields, metadata FROM operations_audit_events WHERE entity_type='REPORT_BRANDING' ORDER BY id").all() as Array<{ operation: string; changed_fields: string; metadata: string }>;
      expect(brandingAudit.map((event) => event.operation)).toEqual(["SCHOOL_LOGO_UPLOAD", "SCHOOL_BRANDING_CREATE", "SCHOOL_BRANDING_UPDATE"]);
      expect(JSON.parse(brandingAudit[1]!.changed_fields)).toContain("logo_path");
      expect(JSON.parse(brandingAudit[1]!.metadata)).toMatchObject({ legacy_logo_path_present: true });
      expect(brandingAudit[1]!.metadata).not.toContain("/legacy/logo.png");
      expect(JSON.parse(brandingAudit[2]!.changed_fields)).toEqual(["logo_path"]);
      expect(JSON.parse(brandingAudit[2]!.metadata)).toMatchObject({ legacy_logo_path_changed: true });

      database.client.run(`CREATE TRIGGER fail_school_branding_create_audit BEFORE INSERT ON operations_audit_events
        WHEN NEW.operation = 'SCHOOL_BRANDING_CREATE' BEGIN SELECT RAISE(FAIL, 'audit injection'); END`);
      const beforeBrandCount = Number((database.client.query("SELECT COUNT(*) AS count FROM report_branding_configs").get() as { count: number }).count);
      const failedCreate = await app.handle(new Request("http://local/api/report-builder/branding", {
        method: "POST",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({
          school_name: "Must Roll Back", report_header_title: "Must Roll Back", report_subtitle: "Synthetic",
          primary_color: "#1E3A8A", secondary_color: "#0F172A", accent_color: "#F97316",
          footer_text: "Synthetic", prepared_by: "Test", is_default: false,
        }),
      }));
      expect(failedCreate.status).toBe(500);
      expect((database.client.query("SELECT COUNT(*) AS count FROM report_branding_configs").get() as { count: number }).count).toBe(beforeBrandCount);
      database.client.run("DROP TRIGGER fail_school_branding_create_audit");

      database.client.run(`CREATE TRIGGER fail_school_branding_update_audit BEFORE INSERT ON operations_audit_events
        WHEN NEW.operation = 'SCHOOL_BRANDING_UPDATE' BEGIN SELECT RAISE(FAIL, 'audit injection'); END`);
      const failedUpdate = await app.handle(new Request(`http://local/api/report-builder/branding/${legacyBrand.id}`, {
        method: "PATCH",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ school_name: "Must Roll Back" }),
      }));
      expect(failedUpdate.status).toBe(500);
      expect(database.client.query("SELECT school_name FROM report_branding_configs WHERE id = ?").get(legacyBrand.id)).toEqual({ school_name: "Synthetic Legacy Branding" });
      database.client.run("DROP TRIGGER fail_school_branding_update_audit");

      const preview = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, { headers: { cookie: adminCookie } }));
      expect(preview.status).toBe(200);
      expect(preview.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await preview.arrayBuffer())).toEqual(png);
      const unauthorizedPreview = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`));
      expect(unauthorizedPreview.status).toBe(401);

      const failedReplacement = await upload(app, brandId, adminCookie, Buffer.from("not an image"), "bad.png", "image/png");
      expect(failedReplacement.status).toBe(400);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual(initialReference);
      expect(readFileSync(initialPath)).toEqual(png);

      const oversizedReplacement = await upload(app, brandId, adminCookie, new Uint8Array(SCHOOL_LOGO_MAX_BYTES + 1), "large.png", "image/png");
      expect(oversizedReplacement.status).toBeGreaterThanOrEqual(400);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual(initialReference);
      expect(readFileSync(initialPath)).toEqual(png);

      database.client.run(`CREATE TRIGGER fail_school_logo_audit BEFORE INSERT ON operations_audit_events
        WHEN NEW.entity_type = 'REPORT_BRANDING' BEGIN SELECT RAISE(FAIL, 'audit injection'); END`);
      const expectedFailedDigest = createHash("sha256").update(jpeg).digest("hex");
      const auditFailure = await upload(app, brandId, adminCookie, jpeg, "logo.jpg", "image/jpeg");
      expect(auditFailure.status).toBe(500);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual(initialReference);
      expect(readFileSync(initialPath)).toEqual(png);
      expect(existsSync(reportFilePath(dirname(databasePath), expectedFailedDigest))).toBe(false);
      database.client.run("DROP TRIGGER fail_school_logo_audit");

      const legacyPath = `/unsafe/legacy/logo.png`;
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [legacyPath, brandId]);
      const legacyPreview = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, { headers: { cookie: adminCookie } }));
      expect(legacyPreview.status).toBe(404);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual({ logo_path: legacyPath });

      const restored = await upload(app, brandId, adminCookie, png, "logo.png", "image/png");
      expect(restored.status).toBe(200);
      const sharedReference = database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId) as { logo_path: string };
      const secondId = Number(database.client.run(`INSERT INTO report_branding_configs
        (school_name,report_header_title,report_subtitle,primary_color,secondary_color,accent_color,logo_path,logo_label,footer_text,prepared_by,is_default)
        SELECT school_name,report_header_title,report_subtitle,primary_color,secondary_color,accent_color,logo_path,logo_label,footer_text,prepared_by,0
        FROM report_branding_configs WHERE id = ?`, [brandId]).lastInsertRowid);

      const references = backupAttachmentSources(database.client, dirname(databasePath));
      expect(references).toHaveLength(1);
      expect(references[0]!.sha256).toBe(parseManagedSchoolLogo(sharedReference.logo_path)!.sha256);
      writeFileSync(snapshotPath, database.client.serialize());
      writeBackupPayload(snapshotPath, references, backupPath);
      const extracted = extractBackupPayload(backupPath, extractedDir);
      expect(extracted.attachments).toHaveLength(1);
      installBackupAttachments(restoredDataDir, extracted.attachments);
      const restoredDatabase = openDatabase(extracted.databasePath);
      try {
        expect(backupAttachmentsMatch(restoredDatabase.client, extracted.attachments)).toBe(true);
        const restoredBrand = restoredDatabase.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId) as { logo_path: string };
        const restoredLogo = parseManagedSchoolLogo(restoredBrand.logo_path)!;
        expect(readFileSync(storedReportFile(restoredDataDir, restoredLogo))).toEqual(png);
      } finally { restoredDatabase.close(); }

      const removeShared = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, { method: "DELETE", headers: { cookie: adminCookie, origin: "http://localhost:5173" } }));
      expect(removeShared.status).toBe(200);
      expect(existsSync(initialPath)).toBe(true);
      const secondPreview = await app.handle(new Request(`http://local/api/report-builder/branding/${secondId}/logo`, { headers: { cookie: adminCookie } }));
      expect(new Uint8Array(await secondPreview.arrayBuffer())).toEqual(png);

      const replaced = await upload(app, secondId, adminCookie, jpeg, "logo.jpg", "image/jpeg");
      expect(replaced.status).toBe(200);
      expect(existsSync(initialPath)).toBe(false);
      const current = database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(secondId) as { logo_path: string };
      const currentLogo = parseManagedSchoolLogo(current.logo_path)!;
      expect(currentLogo.mimeType).toBe("image/jpeg");
      expect(readFileSync(storedReportFile(dirname(databasePath), currentLogo))).toEqual(jpeg);

      const removed = await app.handle(new Request(`http://local/api/report-builder/branding/${secondId}/logo`, { method: "DELETE", headers: { cookie: adminCookie, origin: "http://localhost:5173" } }));
      expect(removed.status).toBe(200);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(secondId)).toEqual({ logo_path: null });
      expect(existsSync(reportFilePath(dirname(databasePath), currentLogo.sha256))).toBe(false);
      const audit = database.client.query("SELECT operation FROM operations_audit_events WHERE entity_type='REPORT_BRANDING' ORDER BY id").all() as Array<{ operation: string }>;
      expect(audit.map((event) => event.operation)).toEqual(["SCHOOL_LOGO_UPLOAD", "SCHOOL_BRANDING_CREATE", "SCHOOL_BRANDING_UPDATE", "SCHOOL_LOGO_UPLOAD", "SCHOOL_LOGO_REMOVE", "SCHOOL_LOGO_UPLOAD", "SCHOOL_LOGO_REMOVE"]);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 30000);

  it("serializes concurrent replacements and leaves the referenced file intact", async () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-branding-logo-concurrent-"));
    const databasePath = join(root, "operatoros.sqlite");
    createGoldenFixture(databasePath, "reports-with-defaults");
    const database = openDatabase(databasePath);
    const app = createApp({ databaseHandle: database, auth: { authCookieSecret: secret, auditDir: root } });
    try {
      const adminCookie = await login(app, "golden-admin", "golden-admin-pass-1");
      const brandId = Number((database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number }).id);
      const [first, second] = await Promise.all([
        upload(app, brandId, adminCookie, png, "logo.png", "image/png"),
        upload(app, brandId, adminCookie, jpeg, "logo.jpg", "image/jpeg"),
      ]);
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      const current = database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId) as { logo_path: string };
      const logo = parseManagedSchoolLogo(current.logo_path)!;
      expect(readFileSync(storedReportFile(dirname(databasePath), logo)).byteLength).toBe(logo.sizeBytes);
      expect(database.client.query("SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type='REPORT_BRANDING'").get()).toEqual({ count: 2 });
      removeUnreferencedReportFiles(database.client, dirname(databasePath), [logo]);
      expect(existsSync(reportFilePath(dirname(databasePath), logo.sha256))).toBe(true);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 30000);
});
