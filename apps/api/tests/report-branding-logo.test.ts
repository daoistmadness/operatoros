import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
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

function pngChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(12 + data.byteLength);
  chunk.writeUInt32BE(data.byteLength, 0);
  chunk.write(type, 4, 4, "ascii");
  Buffer.from(data).copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 8 + data.byteLength)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.byteLength);
  return chunk;
}

function syntheticPng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    rows[row] = 0;
    for (let x = 0; x < width; x++) rows.set([255, 255, 255, 255], row + 1 + x * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

function pngAtExactSize(bytes: Uint8Array, targetSize: number): Buffer {
  const textLength = targetSize - bytes.byteLength - 12;
  if (textLength < 11) throw new Error("PNG target size must leave room for a text chunk.");
  const text = Buffer.alloc(textLength);
  text.write("Synthetic\0", 0, "latin1");
  const endChunk = bytes.byteLength - 12;
  return Buffer.concat([
    Buffer.from(bytes.subarray(0, endChunk)),
    pngChunk("tEXt", text),
    Buffer.from(bytes.subarray(endChunk)),
  ]);
}

function apngWithFrameControl(staticPng: Uint8Array, frameCount: number, frameWidth: number, frameHeight: number): Buffer {
  const animation = Buffer.alloc(8);
  animation.writeUInt32BE(frameCount, 0);
  animation.writeUInt32BE(0, 4);
  const frameControl = Buffer.alloc(26);
  frameControl.writeUInt32BE(0, 0);
  frameControl.writeUInt32BE(frameWidth, 4);
  frameControl.writeUInt32BE(frameHeight, 8);
  frameControl.writeUInt16BE(1, 20);
  frameControl.writeUInt16BE(100, 22);
  return Buffer.concat([
    Buffer.from(staticPng.subarray(0, 33)),
    pngChunk("acTL", animation),
    pngChunk("fcTL", frameControl),
    Buffer.from(staticPng.subarray(33)),
  ]);
}

function pngWithDuplicateHeader(staticPng: Uint8Array, width: number, height: number): Buffer {
  const header = Buffer.from(staticPng.subarray(16, 29));
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from(staticPng.subarray(0, 33)),
    pngChunk("IHDR", header),
    Buffer.from(staticPng.subarray(33)),
  ]);
}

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
    await expect(validateSchoolLogo(apngWithFrameControl(png, 1, 16, 16), "image/png")).resolves.toMatchObject({ mimeType: "image/png", width: 16, height: 16 });
    await expect(validateSchoolLogo(apngWithFrameControl(png, 2, 16, 16), "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(apngWithFrameControl(syntheticPng(1, 1), 1, 0xffffffff, 0xffffffff), "image/png"))
      .rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(pngWithDuplicateHeader(syntheticPng(1, 1), 0xffffffff, 0xffffffff), "image/png"))
      .rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(png, "image/jpeg")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(new Uint8Array(png.subarray(0, 20)), "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(Buffer.from("GIF89a\x01\x00\x01\x00"), "image/gif")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(Buffer.from("RIFF\x04\x00\x00\x00WEBP"), "image/webp")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(Buffer.from("<svg></svg>"), "image/svg+xml")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(Buffer.from("%PDF-1.7\nsynthetic"), "application/pdf")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(new Uint8Array(SCHOOL_LOGO_MAX_BYTES + 1), "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    await expect(validateSchoolLogo(new Uint8Array(0), "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    const exactSizePng = pngAtExactSize(png, SCHOOL_LOGO_MAX_BYTES);
    expect(exactSizePng.byteLength).toBe(SCHOOL_LOGO_MAX_BYTES);
    await expect(validateSchoolLogo(exactSizePng, "image/png")).resolves.toMatchObject({ sizeBytes: SCHOOL_LOGO_MAX_BYTES });

    const maximumDimensionPng = syntheticPng(4096, 1);
    await expect(validateSchoolLogo(maximumDimensionPng, "image/png")).resolves.toMatchObject({ width: 4096, height: 1 });
    await expect(validateSchoolLogo(syntheticPng(4097, 1), "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
    const exactPixelBoundaryPng = syntheticPng(4000, 2000);
    await expect(validateSchoolLogo(exactPixelBoundaryPng, "image/png")).resolves.toMatchObject({ width: 4000, height: 2000 });
    const overPixelBoundaryPng = Buffer.from(exactPixelBoundaryPng);
    overPixelBoundaryPng.writeUInt32BE(2001, 20);
    await expect(validateSchoolLogo(overPixelBoundaryPng, "image/png")).rejects.toThrow("SCHOOL_LOGO_IMAGE_INVALID");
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

  it("keeps V2 LOGO_ONLY on a resolvable managed logo across branding mutations", async () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-branding-v2-default-"));
    const databasePath = join(root, "operatoros.sqlite");
    createGoldenFixture(databasePath, "reports-with-defaults");
    const database = openDatabase(databasePath);
    const app = createApp({ databaseHandle: database, auth: { authCookieSecret: secret, auditDir: root } });
    try {
      const adminCookie = await login(app, "golden-admin", "golden-admin-pass-1");
      const defaultBrand = database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number };
      const initialLogo = await upload(app, Number(defaultBrand.id), adminCookie, png, "logo.png", "image/png");
      expect(initialLogo.status).toBe(200);
      database.client.run("UPDATE inventory_label_settings SET layout_version = 'institutional-v2', header_mode = 'LOGO_ONLY' WHERE id = 1");

      const createWithoutLogo = await app.handle(new Request("http://local/api/report-builder/branding", {
        method: "POST",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({
          school_name: "Synthetic No Logo", report_header_title: "Synthetic No Logo", report_subtitle: "Synthetic",
          primary_color: "#1E3A8A", secondary_color: "#0F172A", accent_color: "#F97316",
          footer_text: "Synthetic", prepared_by: "Test", is_default: true,
        }),
      }));
      expect(createWithoutLogo.status).toBe(409);
      expect(database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get()).toEqual({ id: Number(defaultBrand.id) });

      const createAlternate = await app.handle(new Request("http://local/api/report-builder/branding", {
        method: "POST",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({
          school_name: "Synthetic Alternate", report_header_title: "Synthetic Alternate", report_subtitle: "Synthetic",
          primary_color: "#1E3A8A", secondary_color: "#0F172A", accent_color: "#F97316",
          footer_text: "Synthetic", prepared_by: "Test", is_default: false,
        }),
      }));
      expect(createAlternate.status).toBe(200);
      const alternateBrand = await createAlternate.json() as { id: number };

      const patchWithoutLogo = await app.handle(new Request(`http://local/api/report-builder/branding/${alternateBrand.id}`, {
        method: "PATCH",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ is_default: true }),
      }));
      expect(patchWithoutLogo.status).toBe(409);
      expect(database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get()).toEqual({ id: Number(defaultBrand.id) });

      const alternateLogo = await upload(app, alternateBrand.id, adminCookie, png, "logo.png", "image/png");
      expect(alternateLogo.status).toBe(200);
      const validDefaultSwitch = await app.handle(new Request(`http://local/api/report-builder/branding/${alternateBrand.id}`, {
        method: "PATCH",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ is_default: true }),
      }));
      expect(validDefaultSwitch.status).toBe(200);
      expect(database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get()).toEqual({ id: alternateBrand.id });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects generic default-logo updates that leave V2 LOGO_ONLY with a legacy reference", async () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-branding-v2-legacy-path-"));
    const databasePath = join(root, "operatoros.sqlite");
    createGoldenFixture(databasePath, "reports-with-defaults");
    const database = openDatabase(databasePath);
    const app = createApp({ databaseHandle: database, auth: { authCookieSecret: secret, auditDir: root } });
    try {
      const adminCookie = await login(app, "golden-admin", "golden-admin-pass-1");
      const defaultBrand = database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number };
      database.client.run("UPDATE inventory_label_settings SET layout_version = 'institutional-v2', header_mode = 'LOGO_ONLY' WHERE id = 1");

      const patch = await app.handle(new Request(`http://local/api/report-builder/branding/${defaultBrand.id}`, {
        method: "PATCH",
        headers: { cookie: adminCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ logo_path: "legacy/school-logo.png" }),
      }));

      expect(patch.status).toBe(409);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(defaultBrand.id)).toEqual({ logo_path: null });
      expect(database.client.query(`SELECT COUNT(*) AS count FROM operations_audit_events
        WHERE entity_type = 'REPORT_BRANDING' AND operation = 'SCHOOL_BRANDING_UPDATE'`).get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("protects the implicitly resolved fallback logo from removal during V2 LOGO_ONLY", async () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-branding-v2-fallback-default-"));
    const databasePath = join(root, "operatoros.sqlite");
    createGoldenFixture(databasePath, "reports-with-defaults");
    const database = openDatabase(databasePath);
    const app = createApp({ databaseHandle: database, auth: { authCookieSecret: secret, auditDir: root } });
    try {
      const adminCookie = await login(app, "golden-admin", "golden-admin-pass-1");
      const fallbackBrand = database.client.query("SELECT id FROM report_branding_configs ORDER BY is_default DESC, id ASC LIMIT 1").get() as { id: number };
      const saved = await upload(app, Number(fallbackBrand.id), adminCookie, png, "logo.png", "image/png");
      expect(saved.status).toBe(200);
      database.client.run("UPDATE report_branding_configs SET is_default = 0");
      database.client.run("UPDATE inventory_label_settings SET layout_version = 'institutional-v2', header_mode = 'LOGO_ONLY' WHERE id = 1");

      const removal = await app.handle(new Request(`http://local/api/report-builder/branding/${fallbackBrand.id}/logo`, {
        method: "DELETE",
        headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      }));

      expect(removal.status).toBe(409);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(fallbackBrand.id)).toMatchObject({
        logo_path: expect.stringMatching(/^operatoros-logo-v1:image\/png:/),
      });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("deduplicates canonical logo bytes and preserves the active logo when storage rejects a replacement", async () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-branding-logo-storage-"));
    const databasePath = join(root, "operatoros.sqlite");
    createGoldenFixture(databasePath, "reports-with-defaults");
    const database = openDatabase(databasePath);
    const app = createApp({ databaseHandle: database, auth: { authCookieSecret: secret, auditDir: root } });
    let rejectedTarget: string | null = null;
    try {
      const adminCookie = await login(app, "golden-admin", "golden-admin-pass-1");
      const brandId = Number((database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number }).id);
      const firstUpload = await upload(app, brandId, adminCookie, png, "logo.png", "image/png");
      const firstBody = await firstUpload.json() as { sha256: string };
      expect(firstUpload.status).toBe(200);

      const duplicateUpload = await upload(app, brandId, adminCookie, png, "same-logo.png", "image/png");
      const duplicateBody = await duplicateUpload.json() as { sha256: string };
      expect(duplicateUpload.status).toBe(200);
      expect(duplicateBody.sha256).toBe(firstBody.sha256);
      const activeReference = database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId) as { logo_path: string };
      expect(parseManagedSchoolLogo(activeReference.logo_path)?.sha256).toBe(firstBody.sha256);

      const rejectedDigest = createHash("sha256").update(jpeg).digest("hex");
      rejectedTarget = reportFilePath(dirname(databasePath), rejectedDigest);
      mkdirSync(rejectedTarget, { recursive: true });
      const failedReplacement = await upload(app, brandId, adminCookie, jpeg, "replacement.jpg", "image/jpeg");
      expect(failedReplacement.status).toBe(500);
      expect(await failedReplacement.json()).toMatchObject({ cleanup_pending: true });
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual(activeReference);
      expect(readFileSync(storedReportFile(dirname(databasePath), parseManagedSchoolLogo(activeReference.logo_path)!))).toEqual(png);
      expect(readdirSync(dirname(rejectedTarget)).filter((name) => name.startsWith(".upload-"))).toEqual([]);
    } finally {
      if (rejectedTarget) rmSync(rejectedTarget, { recursive: true, force: true });
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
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

      expect((await app.handle(new Request("http://local/api/report-builder/branding"))).status).toBe(401);
      expect((await app.handle(new Request("http://local/api/report-builder/branding", {
        headers: { cookie: staffCookie },
      }))).status).toBe(200);

      const denied = await upload(app, brandId, staffCookie, png, "logo.png", "image/png");
      expect(denied.status).toBe(403);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual({ logo_path: null });

      const saved = await upload(app, brandId, adminCookie, png, "logo.png", "image/png");
      expect(saved.status).toBe(200);
      const savedBody = await saved.json() as { sha256: string; size_bytes: number; mime_type: string; cleanup_pending: boolean };
      expect(savedBody).toMatchObject({ size_bytes: png.byteLength, mime_type: "image/png", cleanup_pending: false });
      const brandingResponse = await app.handle(new Request("http://local/api/report-builder/branding", {
        headers: { cookie: adminCookie },
      }));
      expect(brandingResponse.status).toBe(200);
      const brandingBody = await brandingResponse.json() as {
        resolved_default: { id: number; logo_preview_url: string | null };
      };
      expect(brandingBody.resolved_default).toMatchObject({
        id: brandId,
        logo_preview_url: `/api/report-builder/branding/${brandId}/logo?v=${savedBody.sha256}`,
      });
      const initialReference = database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId) as { logo_path: string };
      const initialLogo = parseManagedSchoolLogo(initialReference.logo_path)!;
      const initialPath = reportFilePath(dirname(databasePath), initialLogo.sha256);
      expect(readFileSync(initialPath)).toEqual(png);

      const rejectedReplacements: Array<[Uint8Array, string, string]> = [
        [Buffer.from("GIF89a\x01\x00\x01\x00"), "spoofed.png", "image/png"],
        [Buffer.from("GIF89a\x01\x00\x01\x00"), "animated.gif", "image/gif"],
        [Buffer.from("RIFF\x04\x00\x00\x00WEBP"), "logo.webp", "image/webp"],
        [Buffer.from("<svg></svg>"), "logo.svg", "image/svg+xml"],
        [Buffer.from("%PDF-1.7\nsynthetic"), "logo.pdf", "application/pdf"],
        [new Uint8Array(png.subarray(0, 20)), "truncated.png", "image/png"],
        [Buffer.from(jpeg).fill(0, 108, 109), "corrupt.jpg", "image/jpeg"],
        [png, "mismatched.jpg", "image/jpeg"],
        [syntheticPng(4097, 1), "extreme.png", "image/png"],
        [new Uint8Array(0), "empty.png", "image/png"],
        [new Uint8Array(SCHOOL_LOGO_MAX_BYTES + 1), "oversized.png", "image/png"],
      ];
      for (const [bytes, name, type] of rejectedReplacements) {
        const rejected = await upload(app, brandId, adminCookie, bytes, name, type);
        expect(rejected.status).toBeGreaterThanOrEqual(400);
        expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual(initialReference);
        expect(readFileSync(initialPath)).toEqual(png);
        const unchangedPreview = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, {
          headers: { cookie: adminCookie },
        }));
        expect(unchangedPreview.status).toBe(200);
        expect(unchangedPreview.headers.get("content-type")).toBe("image/png");
        expect(new Uint8Array(await unchangedPreview.arrayBuffer())).toEqual(png);
      }

      const staffPreview = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, {
        headers: { cookie: staffCookie },
      }));
      expect(staffPreview.status).toBe(200);
      expect(new Uint8Array(await staffPreview.arrayBuffer())).toEqual(png);
      const staffRemoval = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, {
        method: "DELETE",
        headers: { cookie: staffCookie, origin: "http://localhost:5173" },
      }));
      expect(staffRemoval.status).toBe(403);
      const staffUpdate = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}`, {
        method: "PATCH",
        headers: { cookie: staffCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ school_name: "Unauthorized Change" }),
      }));
      expect(staffUpdate.status).toBe(403);
      const staffCreate = await app.handle(new Request("http://local/api/report-builder/branding", {
        method: "POST",
        headers: { cookie: staffCookie, origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({
          school_name: "Unauthorized Branding", report_header_title: "Unauthorized Branding", report_subtitle: "Synthetic",
          primary_color: "#1E3A8A", secondary_color: "#0F172A", accent_color: "#F97316",
          footer_text: "Synthetic", prepared_by: "Test", is_default: false,
        }),
      }));
      expect(staffCreate.status).toBe(403);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId)).toEqual(initialReference);
      expect(database.client.query("SELECT COUNT(*) AS count FROM report_branding_configs WHERE school_name = 'Unauthorized Branding'").get()).toEqual({ count: 0 });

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

  it("keeps concurrent replacement and removal in a coherent managed-file state", async () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-branding-logo-replace-remove-"));
    const databasePath = join(root, "operatoros.sqlite");
    createGoldenFixture(databasePath, "reports-with-defaults");
    const database = openDatabase(databasePath);
    const app = createApp({ databaseHandle: database, auth: { authCookieSecret: secret, auditDir: root } });
    try {
      const adminCookie = await login(app, "golden-admin", "golden-admin-pass-1");
      const brandId = Number((database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number }).id);
      const initial = await upload(app, brandId, adminCookie, png, "initial.png", "image/png");
      expect(initial.status).toBe(200);
      const initialBody = await initial.json() as { sha256: string };
      const initialPath = reportFilePath(dirname(databasePath), initialBody.sha256);

      const [replacement, removal] = await Promise.all([
        upload(app, brandId, adminCookie, jpeg, "replacement.jpg", "image/jpeg"),
        app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, {
          method: "DELETE",
          headers: { cookie: adminCookie, origin: "http://localhost:5173" },
        })),
      ]);
      expect(replacement.status).toBe(200);
      expect(removal.status).toBe(200);
      const replacementBody = await replacement.json() as { sha256: string };
      const replacementPath = reportFilePath(dirname(databasePath), replacementBody.sha256);

      const current = database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandId) as { logo_path: string | null };
      if (current.logo_path === null) {
        expect(existsSync(initialPath)).toBe(false);
        expect(existsSync(replacementPath)).toBe(false);
        const missingPreview = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, {
          headers: { cookie: adminCookie },
        }));
        expect(missingPreview.status).toBe(404);
      } else {
        const logo = parseManagedSchoolLogo(current.logo_path)!;
        const bytes = readFileSync(storedReportFile(dirname(databasePath), logo));
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(logo.sha256);
        expect(bytes.equals(png) || bytes.equals(jpeg)).toBe(true);
        const activePreview = await app.handle(new Request(`http://local/api/report-builder/branding/${brandId}/logo`, {
          headers: { cookie: adminCookie },
        }));
        expect(activePreview.status).toBe(200);
        expect(new Uint8Array(await activePreview.arrayBuffer())).toEqual(bytes);
      }
      expect(database.client.query(`SELECT COUNT(*) AS count FROM operations_audit_events
        WHERE entity_type = 'REPORT_BRANDING' AND operation IN ('SCHOOL_LOGO_UPLOAD', 'SCHOOL_LOGO_REMOVE')`).get()).toEqual({ count: 3 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 30000);
});
