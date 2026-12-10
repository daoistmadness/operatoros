import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { decode as decodeJpeg, encode as encodeJpeg } from "jpeg-js";
import UPNGModule from "@pdf-lib/upng";
import { PDFDocument } from "pdf-lib";
import { createHash } from "node:crypto";
import { openDatabase } from "@operatoros/db";
import {
  addWorksheet,
  appendRow,
  createWorkbook,
  loadXlsxWorkbook,
  writeXlsxWorkbook,
  XLSX_MIME_TYPE,
} from "@operatoros/excel";
import {
  INVENTORY_LABEL_SELECTION_MAX_ITEMS,
  getLabelTemplate,
  getRegisteredLabelTemplates,
  resolveLabelTemplate,
} from "@operatoros/contracts/inventory";
import { generateAssetLabelsPdf, INVENTORY_LABEL_MAX_TEXT_CODE_POINTS, INVENTORY_LABEL_RENDERER_VERSION, LabelContentFitError, preflightAssetLabels, type LabelAssetItem } from "../src/domains/inventory-labels";
import { managedSchoolLogoReference, normalizeJpegOrientation, validateSchoolLogo } from "../src/domains/report-branding-logo";
import { reportFilePath, storeReportFile } from "../src/domains/upp-report-files";
import { createApp } from "../src/app";
import { INVENTORY_LABEL_PDF_MAX_BYTES, inventoryLabelPdfSizeIsAdmissible } from "../src/domains/inventory";
import { createAccountFixture } from "./fixtures/accounts";
import { testPasswordHash } from "./fixtures/password-hash";

const secret = "synthetic-inventory-cookie-secret-1234567890";
const UPNG = UPNGModule as unknown as {
  decode(buffer: ArrayBuffer): { width: number; height: number };
  toRGBA8(image: unknown): ArrayBuffer[];
};

function request(method: string, path: string, cookie?: string, body?: any, extraHeaders?: Record<string, string>): Request {
  const headers = new Headers(extraHeaders);
  if (cookie) headers.set("cookie", cookie);
  headers.set("origin", "http://local");
  if (body) headers.set("content-type", "application/json");
  return new Request(`http://local${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

const INVENTORY_IMPORT_HEADERS = [
  "Unit Perolehan ID",
  "Unit Saat Ini ID",
  "Kode Kategori",
  "Nama Barang",
  "Merek",
  "Model",
  "Nomor Seri",
  "Lokasi / Ruangan",
  "Kode Sumber Dana",
  "Tahun Anggaran",
  "Kode Rekening ARKAS",
  "Referensi Dokumen Pembelian",
  "Tanggal Perolehan (YYYY-MM-DD)",
  "Harga (IDR)",
  "Kondisi",
  "Catatan",
];

async function createInventoryImportFile(rows: unknown[][], filename = "inventory-assets.xlsx"): Promise<File> {
  const workbook = createWorkbook({ exportType: "inventory-asset-import-template" });
  const sheet = addWorksheet(workbook, "Data Aset");
  appendRow(sheet, INVENTORY_IMPORT_HEADERS);
  for (const row of rows) appendRow(sheet, row);
  const bytes = await writeXlsxWorkbook(workbook);
  return new File([Buffer.from(bytes)], filename, { type: XLSX_MIME_TYPE });
}

async function extractPdfText(pdfBytes: Uint8Array): Promise<string> {
  return (await extractPdfPageTexts(pdfBytes)).join(" ").replace(/\s+/gu, " ").trim();
}

async function extractPdfPageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const document = await PDFDocument.load(pdfBytes);
  return document.getPages().map((page) => {
    const contents = page.node.Contents() as any;
    const text: string[] = [];
    for (let index = 0; index < contents.size(); index++) {
      const stream = document.context.lookup(contents.lookup(index)) as any;
      const source = inflateSync(stream.getContents()).toString("latin1");
      for (const [, encoded] of source.matchAll(/<([0-9A-F]+)>\s*Tj/g)) {
        text.push(new TextDecoder("windows-1252").decode(Buffer.from(encoded!, "hex")));
      }
    }
    return text.join(" ").replace(/\s+/gu, " ").trim();
  });
}

async function extractPdfPageCommands(pdfBytes: Uint8Array): Promise<string[]> {
  const document = await PDFDocument.load(pdfBytes);
  return document.getPages().map((page) => {
    const contents = page.node.Contents() as any;
    const streams: string[] = [];
    for (let index = 0; index < contents.size(); index++) {
      const stream = document.context.lookup(contents.lookup(index)) as any;
      streams.push(inflateSync(stream.getContents()).toString("latin1").replace(/\s+/gu, " ").trim());
    }
    return streams.join("\n");
  });
}

const LABEL_ASSET_FIXTURE: LabelAssetItem = {
  id: "ast_label_fixture",
  asset_code: "SD-IT-0099",
  item_name: "Laptop Laboratorium Fisika Kelas Delapan",
  school_unit_name: "SD Edelweiss",
  category: "IT",
  funding_code: "BOS",
  brand: "ASUS",
  location: "Laboratorium Fisika",
  funding_source: "BOS (ARKAS)",
  budget_year: 2026,
  condition: "BAIK",
};

function syntheticLogoPng(width: number, height: number, transparentInterior = false, transparentMargin = false): Uint8Array {
  const checksum = (bytes: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (name: string, data: Uint8Array) => {
    const type = Buffer.from(name);
    const result = Buffer.alloc(12 + data.length);
    result.writeUInt32BE(data.length, 0);
    type.copy(result, 4);
    Buffer.from(data).copy(result, 8);
    result.writeUInt32BE(checksum(result.subarray(4, 8 + data.length)), 8 + data.length);
    return result;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    rows[row] = 0;
    for (let x = 0; x < width; x++) {
      const border = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
      const stripe = y >= Math.floor(height / 2) - 1 && y <= Math.floor(height / 2) + 1;
      const color = stripe ? [190, 145, 22, 255] : border ? [31, 54, 112, 255] : [255, 255, 255, transparentInterior ? 0 : 255];
      if (transparentMargin && (x < width / 10 || x >= width * 0.9 || y < height / 10 || y >= height * 0.9)) {
        color[3] = 0;
      }
      const pixel = row + 1 + x * 4;
      rows.set(color, pixel);
    }
  }
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ]));
}

function pngVisibleAlphaBounds(bytes: Uint8Array) {
  const decoded = UPNG.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const pixels = new Uint8Array(UPNG.toRGBA8(decoded)[0]!);
  let left = decoded.width;
  let top = decoded.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < decoded.height; y++) {
    for (let x = 0; x < decoded.width; x++) {
      if (pixels[(y * decoded.width + x) * 4 + 3]! === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function saveLoop05PreviewArtifact(templateId: string, mode: string, bytes: Uint8Array): void {
  const artifactDirectory = process.env.OPERATOROS_LABEL_PREVIEW_ARTIFACT_DIR;
  if (!artifactDirectory) return;
  mkdirSync(artifactDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(join(artifactDirectory, `${mode}-${templateId}.pdf`), bytes);
}

function saveLoop10AppearanceArtifact(fileName: string, bytes: Uint8Array | string): void {
  const artifactDirectory = process.env.OPERATOROS_LABEL_APPEARANCE_ARTIFACT_DIR;
  if (!artifactDirectory) return;
  mkdirSync(artifactDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(join(artifactDirectory, fileName), bytes);
}

function jpegWithExifOrientation(width: number, height: number, orientation: number): Uint8Array {
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = (y * width + x) * 4;
      const top = y < height / 2;
      const left = x < width / 2;
      const color = top ? (left ? [230, 30, 30, 255] : [30, 210, 30, 255])
        : (left ? [30, 30, 230, 255] : [220, 190, 20, 255]);
      rgba.set(color, pixel);
    }
  }
  const jpeg = Buffer.from(encodeJpeg({ data: rgba, width, height }, 100).data);
  const exif = Buffer.alloc(32);
  exif.write("Exif\0\0", 0, "binary");
  exif.write("II", 6, "ascii");
  exif.writeUInt16LE(42, 8);
  exif.writeUInt32LE(8, 10);
  exif.writeUInt16LE(1, 14);
  exif.writeUInt16LE(0x0112, 16);
  exif.writeUInt16LE(3, 18);
  exif.writeUInt32LE(1, 20);
  exif.writeUInt16LE(orientation, 24);
  exif.writeUInt32LE(0, 28);
  const app1 = Buffer.alloc(4 + exif.length);
  app1.set([0xff, 0xe1], 0);
  app1.writeUInt16BE(exif.length + 2, 2);
  exif.copy(app1, 4);
  return new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]));
}

const SYNTHETIC_LOGO_WIDE_PNG = syntheticLogoPng(64, 24);
const SYNTHETIC_LOGO_TALL_PNG = syntheticLogoPng(24, 48);
const SYNTHETIC_LOGO_JPEG = new Uint8Array(readFileSync(join(import.meta.dir, "fixtures", "school-logo.synthetic.jpg")));

function extractFirstPdfRgbImagePixels(pdfBytes: Uint8Array): Uint8Array {
  const pdf = Buffer.from(pdfBytes).toString("latin1");
  const imageAt = pdf.indexOf("/Subtype /Image");
  if (imageAt < 0) throw new Error("PDF_IMAGE_NOT_FOUND");
  const dictionaryStart = pdf.lastIndexOf("<<", imageAt);
  const dictionaryEnd = pdf.indexOf(">>", imageAt);
  const dictionary = pdf.slice(dictionaryStart, dictionaryEnd);
  if (!dictionary.includes("/ColorSpace /DeviceRGB")) throw new Error("PDF_IMAGE_NOT_RGB");
  const length = Number(dictionary.match(/\/Length (\d+)/)?.[1]);
  const streamAt = pdf.indexOf("stream", dictionaryEnd) + "stream".length;
  const streamStart = pdf[streamAt] === "\r" ? streamAt + 2 : streamAt + 1;
  if (!Number.isSafeInteger(length) || length < 1 || streamAt < "stream".length) throw new Error("PDF_IMAGE_STREAM_INVALID");
  return new Uint8Array(inflateSync(pdfBytes.subarray(streamStart, streamStart + length)));
}

function uploadRequest(
  path: string,
  cookie: string | undefined,
  file: File,
  values: Record<string, string> = {},
): Request {
  const headers = new Headers({ origin: "http://local" });
  if (cookie) headers.set("cookie", cookie);
  const form = new FormData();
  form.set("file", file, file.name);
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return new Request(`http://local${path}`, { method: "POST", headers, body: form });
}

async function loginAs(app: ReturnType<typeof createApp>, username: string, password: string): Promise<string> {
  const response = await app.handle(new Request("http://local/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  }));
  const value = response.headers.get("set-cookie")?.match(/astyx_session=([^;]+)/)?.[1];
  if (!value) throw new Error("session cookie missing");
  return `astyx_session=${value}`;
}

async function login(app: ReturnType<typeof createApp>, role = "admin"): Promise<string> {
  return loginAs(app, `golden-${role}`, `golden-${role}-pass-1`);
}

async function previewToken(
  app: ReturnType<typeof createApp>,
  cookie: string,
  body: Record<string, unknown>,
): Promise<string> {
  const response = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body));
  if (response.status !== 200) throw new Error(`Label preflight failed with ${response.status}`);
  const result = await response.json() as { fits: boolean; preview_token?: string };
  if (!result.fits || !result.preview_token) throw new Error("Label preflight did not issue a usable preview token");
  return result.preview_token;
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), "operatoros-inventory-test-"));
  const databasePath = join(root, "operatoros.sqlite");
  createAccountFixture(databasePath, "golden-active");
  const database = openDatabase(databasePath);

  // Insert school units
  database.client.run("INSERT INTO school_units (id, name, status) VALUES (1, 'SD Edelweiss', 'ACTIVE')");
  database.client.run("INSERT INTO school_units (id, name, status) VALUES (2, 'SMP Edelweiss', 'ACTIVE')");
  database.client.run("INSERT INTO school_units (id, name, status) VALUES (3, 'SMA Edelweiss Unit Khusus', 'INACTIVE')");
  database.client.run(`INSERT INTO report_branding_configs
    (school_name, report_header_title, report_subtitle, primary_color, secondary_color, accent_color, footer_text, prepared_by, is_default)
    VALUES ('Synthetic School', 'Synthetic Report', 'Test', '#1E3A8A', '#0F172A', '#F97316', 'Synthetic footer', 'Test admin', 1)`);

  const app = createApp({
    auth: { authCookieSecret: secret, allowedOrigins: ["http://local"] },
    databaseHandle: database,
    environment: "test",
  });

  return { root, database, app };
}

describe("Inventory & Asset Labels V1", () => {
  it("keeps V2 opt-in and persists audited header settings for administrators", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const staffCookie = await login(app, "staff");
      const sharedBrandingBefore = database.client.query("SELECT * FROM report_branding_configs ORDER BY id").all();
      const reportTemplatesBefore = database.client.query("SELECT * FROM report_templates ORDER BY id").all();

      const initial = await app.handle(request("GET", "/api/inventory/labels/settings", adminCookie));
      expect(initial.status).toBe(200);
      expect(await initial.json()).toMatchObject({
        layout_version: "institutional-v1",
        header_mode: "LOGO_AND_NAME",
      });

      const denied = await app.handle(request("PUT", "/api/inventory/labels/settings", staffCookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      expect(denied.status).not.toBe(200);

      const enabled = await app.handle(request("PUT", "/api/inventory/labels/settings", adminCookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      expect(enabled.status).toBe(200);
      expect(await enabled.json()).toMatchObject({
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      });

      const persisted = await app.handle(request("GET", "/api/inventory/labels/settings", adminCookie));
      expect(persisted.status).toBe(200);
      expect(await persisted.json()).toMatchObject({
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      });
      expect(database.client.query(`SELECT operation, entity_type, entity_reference
        FROM operations_audit_events WHERE operation='UPDATE_INVENTORY_LABEL_SETTINGS'`).all()).toHaveLength(1);
      expect(database.client.query("SELECT * FROM report_branding_configs ORDER BY id").all()).toEqual(sharedBrandingBefore);
      expect(database.client.query("SELECT * FROM report_templates ORDER BY id").all()).toEqual(reportTemplatesBefore);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects unauthenticated direct label API requests and preserves staff view permissions", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const staffCookie = await login(app, "staff");
      const created = await app.handle(request("POST", "/api/inventory/assets", adminCookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic authorization label",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string };
      const labelRequest = { asset_ids: [asset.id], template_id: "103" };
      const unauthorizedRequests = [
        request("GET", "/api/inventory/labels/settings"),
        request("GET", "/api/inventory/labels/templates"),
        request("GET", "/api/inventory/labels/history"),
        request("POST", "/api/inventory/labels/selection-manifest", undefined, { scope: "IDS", asset_ids: [asset.id] }),
        request("POST", "/api/inventory/labels/preview", undefined, labelRequest),
        request("POST", "/api/inventory/labels/preview-pdf", undefined, labelRequest),
        request("POST", "/api/inventory/labels/pdf", undefined, labelRequest),
        request("POST", "/api/inventory/labels/calibration-pdf", undefined, { template_id: "103" }),
      ];
      for (const unauthorized of unauthorizedRequests) {
        expect((await app.handle(unauthorized)).status).toBe(401);
      }

      expect((await app.handle(request("GET", "/api/inventory/labels/settings", staffCookie))).status).toBe(200);
      const staffPreview = await app.handle(request("POST", "/api/inventory/labels/preview", staffCookie, labelRequest));
      expect(staffPreview.status).toBe(200);
      expect(await staffPreview.json()).toMatchObject({ fits: true, total_assets: 1 });
      expect((await app.handle(request("GET", "/api/inventory/labels/history", staffCookie))).status).toBe(200);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("renders each V2 header mode and keeps NAME_ONLY independent of logo storage", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const assetResponse = await app.handle(request("POST", "/api/inventory/assets", adminCookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Long realistic synthetic laboratory laptop asset with optional details",
        brand: "Synthetic Brand",
        location: "Synthetic laboratory room",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(assetResponse.status).toBe(201);
      const asset = await assetResponse.json() as { id: string };
      const assetBefore = database.client.query("SELECT id,asset_code,item_name FROM inventory_assets WHERE id = ?").get(asset.id);
      const brandingRow = database.client.query(
        "SELECT id FROM report_branding_configs WHERE is_default = 1 ORDER BY id ASC LIMIT 1",
      ).get() as { id: number };
      const brandingId = brandingRow.id;
      const upload = await validateSchoolLogo(syntheticLogoPng(64, 32), "image/png");
      storeReportFile(root, syntheticLogoPng(64, 32));
      const logoReference = managedSchoolLogoReference(upload);
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [
        logoReference,
        brandingId,
      ]);

      const labelRequest = { asset_ids: [asset.id], template_id: "103", monochrome: false };
      const legacyResponse = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest));
      expect(legacyResponse.status).toBe(200);
      const legacyBytes = new Uint8Array(await legacyResponse.arrayBuffer());
      expect(await extractPdfText(legacyBytes)).toContain("Synthetic School");
      expect(database.client.query("SELECT layout_version FROM inventory_label_generations ORDER BY sequence DESC LIMIT 1").get()).toEqual({
        layout_version: "institutional-v1",
      });

      const setMode = (header_mode: "LOGO_ONLY" | "LOGO_AND_NAME" | "NAME_ONLY") => app.handle(
        request("PUT", "/api/inventory/labels/settings", adminCookie, {
          layout_version: "institutional-v2",
          header_mode,
        }),
      );
      const logoOnlySetting = await setMode("LOGO_ONLY");
      expect(logoOnlySetting.status).toBe(200);
      const logoOnlyResponse = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(logoOnlyResponse.status).toBe(200);
      const logoOnlyBytes = new Uint8Array(await logoOnlyResponse.arrayBuffer());
      const logoOnlyText = await extractPdfText(logoOnlyBytes);
      expect(logoOnlyText).not.toContain("Synthetic School");
      expect(logoOnlyText).toContain("SD Edelweiss");
      expect(Buffer.from(logoOnlyBytes).toString("latin1")).toContain("/Subtype /Image");
      const blockedLogoRemoval = await app.handle(request(
        "DELETE",
        `/api/report-builder/branding/${brandingId}/logo`,
        adminCookie,
      ));
      expect(blockedLogoRemoval.status).toBe(409);
      expect(await blockedLogoRemoval.json()).toMatchObject({ detail: expect.stringContaining("Switch inventory labels away") });
      expect(database.client.query("SELECT layout_version FROM inventory_label_generations ORDER BY sequence DESC LIMIT 1").get()).toEqual({
        layout_version: "institutional-v2",
      });

      expect((await setMode("LOGO_AND_NAME")).status).toBe(200);
      const bothResponse = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(bothResponse.status).toBe(200);
      const bothBytes = new Uint8Array(await bothResponse.arrayBuffer());
      expect(await extractPdfText(bothBytes)).toContain("Synthetic School");
      expect(Buffer.from(bothBytes).toString("latin1")).toContain("/Subtype /Image");

      const removedLogo = await app.handle(request(
        "DELETE",
        `/api/report-builder/branding/${brandingId}/logo`,
        adminCookie,
      ));
      expect(removedLogo.status).toBe(200);
      const nameFallback = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(nameFallback.status).toBe(200);
      const nameFallbackBytes = new Uint8Array(await nameFallback.arrayBuffer());
      expect(await extractPdfText(nameFallbackBytes)).toContain("Synthetic School");
      expect(Buffer.from(nameFallbackBytes).toString("latin1")).not.toContain("/Subtype /Image");

      const logoRequired = await setMode("LOGO_ONLY");
      expect(logoRequired.status).toBe(409);
      expect(await (await app.handle(request("GET", "/api/inventory/labels/settings", adminCookie))).json()).toMatchObject({
        layout_version: "institutional-v2",
        header_mode: "LOGO_AND_NAME",
      });

      const unavailableReference = managedSchoolLogoReference({
        mimeType: "image/png",
        sha256: "a".repeat(64),
        sizeBytes: 1,
      });
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [unavailableReference, brandingId]);
      const unavailable = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest));
      expect(unavailable.status).toBe(503);

      expect((await setMode("NAME_ONLY")).status).toBe(200);
      const nameOnly = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(nameOnly.status).toBe(200);
      const nameOnlyBytes = new Uint8Array(await nameOnly.arrayBuffer());
      expect(await extractPdfText(nameOnlyBytes)).toContain("Synthetic School");
      expect(Buffer.from(nameOnlyBytes).toString("latin1")).not.toContain("/Subtype /Image");
      expect(database.client.query("SELECT id,asset_code,item_name FROM inventory_assets WHERE id = ?").get(asset.id)).toEqual(assetBefore);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects LOGO_ONLY activation when concurrent default-logo removal wins", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const brandingRow = database.client.query(
        "SELECT id FROM report_branding_configs WHERE is_default = 1 ORDER BY id ASC LIMIT 1",
      ).get() as { id: number };
      const bytes = syntheticLogoPng(64, 32);
      const upload = await validateSchoolLogo(bytes, "image/png");
      storeReportFile(root, bytes);
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [
        managedSchoolLogoReference(upload), brandingRow.id,
      ]);

      const activate = app.handle(request("PUT", "/api/inventory/labels/settings", adminCookie, {
        layout_version: "institutional-v2",
        header_mode: "LOGO_ONLY",
      }));
      const remove = app.handle(request("DELETE", `/api/report-builder/branding/${brandingRow.id}/logo`, adminCookie));
      const [activationResponse, removalResponse] = await Promise.all([activate, remove]);

      expect(removalResponse.status).toBe(200);
      expect(activationResponse.status).toBe(409);
      expect(await activationResponse.json()).toMatchObject({
        detail: expect.stringContaining("Branding changed"),
      });
      expect(database.client.query("SELECT layout_version,header_mode FROM inventory_label_settings WHERE id=1").get()).toEqual({
        layout_version: "institutional-v1",
        header_mode: "LOGO_AND_NAME",
      });
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id=?").get(brandingRow.id)).toEqual({
        logo_path: null,
      });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps V1 and all V2 branding failure states explicit and resolves the same default record", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const assetResponse = await app.handle(request("POST", "/api/inventory/assets", adminCookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic school laboratory laptop",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(assetResponse.status).toBe(201);
      const asset = await assetResponse.json() as { id: string };
      const labelRequest = { asset_ids: [asset.id], template_id: "103" };
      const setMode = (header_mode: "LOGO_ONLY" | "LOGO_AND_NAME" | "NAME_ONLY") => app.handle(
        request("PUT", "/api/inventory/labels/settings", adminCookie, {
          layout_version: "institutional-v2",
          header_mode,
        }),
      );
      const forceModeForCorruptFixture = (header_mode: "LOGO_ONLY" | "LOGO_AND_NAME" | "NAME_ONLY") => database.client.run(
        "UPDATE inventory_label_settings SET layout_version = 'institutional-v2', header_mode = ? WHERE id = 1",
        [header_mode],
      );

      database.client.run("DELETE FROM report_branding_configs");
      const legacyWithoutBranding = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest));
      expect(legacyWithoutBranding.status).toBe(200);
      const legacyText = await extractPdfText(new Uint8Array(await legacyWithoutBranding.arrayBuffer()));
      expect(legacyText).toContain("SD Edelweiss");

      forceModeForCorruptFixture("LOGO_ONLY");
      const noBrandLogoOnly = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest));
      expect(noBrandLogoOnly.status).toBe(409);
      expect(await noBrandLogoOnly.json()).toMatchObject({ detail: expect.stringContaining("requires a valid managed school logo") });
      forceModeForCorruptFixture("LOGO_AND_NAME");
      expect((await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest))).status).toBe(503);
      forceModeForCorruptFixture("NAME_ONLY");
      expect((await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest))).status).toBe(503);

      database.client.run(`INSERT INTO report_branding_configs
        (school_name, report_header_title, report_subtitle, primary_color, secondary_color, accent_color, footer_text, prepared_by, is_default)
        VALUES ('Synthetic Old School', 'Synthetic Report', 'Test', '#1E3A8A', '#0F172A', '#F97316', 'Synthetic footer', 'Test admin', 0)`);
      const oldId = Number((database.client.query("SELECT id FROM report_branding_configs").get() as { id: number }).id);
      database.client.run(`INSERT INTO report_branding_configs
        (school_name, report_header_title, report_subtitle, primary_color, secondary_color, accent_color, footer_text, prepared_by, is_default)
        VALUES ('Synthetic Current School', 'Synthetic Report', 'Test', '#1E3A8A', '#0F172A', '#F97316', 'Synthetic footer', 'Test admin', 1)`);
      const resolved = await (await app.handle(request("GET", "/api/report-builder/branding", adminCookie))).json() as {
        resolved_default: { id: number; school_name: string };
      };
      expect(resolved.resolved_default.school_name).toBe("Synthetic Current School");
      const currentId = Number((database.client.query("SELECT id FROM report_branding_configs WHERE school_name = 'Synthetic Current School'").get() as { id: number }).id);
      expect(resolved.resolved_default.id).toBe(currentId);
      expect(database.client.query("SELECT is_default FROM report_branding_configs WHERE id = ?").get(oldId)).toEqual({ is_default: 0 });

      expect((await setMode("LOGO_AND_NAME")).status).toBe(200);
      const sameDefault = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(sameDefault.status).toBe(200);
      const sameDefaultText = await extractPdfText(new Uint8Array(await sameDefault.arrayBuffer()));
      expect(sameDefaultText).toContain("Synthetic Current School");
      expect(sameDefaultText).not.toContain("Synthetic Old School");

      database.client.run("UPDATE report_branding_configs SET logo_path = 'legacy/school-logo.png' WHERE is_default = 1");
      forceModeForCorruptFixture("LOGO_AND_NAME");
      const legacyLogoReference = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest));
      expect(legacyLogoReference.status).toBe(503);
      forceModeForCorruptFixture("NAME_ONLY");
      const nameOnlyWithLegacyReference = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(nameOnlyWithLegacyReference.status).toBe(200);
      expect(Buffer.from(await nameOnlyWithLegacyReference.arrayBuffer()).toString("latin1")).not.toContain("/Subtype /Image");
      database.client.run("UPDATE report_branding_configs SET logo_path = NULL WHERE is_default = 1");

      const logoBytes = syntheticLogoPng(64, 32);
      const stored = storeReportFile(root, logoBytes);
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE is_default = 1", [
        managedSchoolLogoReference({ mimeType: "image/png", ...stored }),
      ]);
      writeFileSync(reportFilePath(root, stored.sha256), Buffer.from("corrupt managed logo"));
      for (const header_mode of ["LOGO_ONLY", "LOGO_AND_NAME"] as const) {
        forceModeForCorruptFixture(header_mode);
        const corruptLogo = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest));
        expect(corruptLogo.status).toBe(503);
      }
      expect((await setMode("NAME_ONLY")).status).toBe(200);
      const nameOnlyWithCorruptLogo = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(nameOnlyWithCorruptLogo.status).toBe(200);
      expect(Buffer.from(await nameOnlyWithCorruptLogo.arrayBuffer()).toString("latin1")).not.toContain("/Subtype /Image");

      database.client.run("UPDATE report_branding_configs SET school_name = '' WHERE is_default = 1");
      for (const header_mode of ["LOGO_AND_NAME", "NAME_ONLY"] as const) {
        forceModeForCorruptFixture(header_mode);
        expect((await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, labelRequest))).status).toBe(503);
      }
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("uses a successful managed-logo replacement in the refreshed preview and next label PDF", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", adminCookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic asset after logo replacement",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string; asset_code: string };
      const assetBefore = database.client.query("SELECT id,asset_code,item_name FROM inventory_assets WHERE id = ?").get(asset.id);
      const brandingId = Number((database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number }).id);
      const uploadLogo = (bytes: Uint8Array, name: string, type: string) => app.handle(uploadRequest(
        `/api/report-builder/branding/${brandingId}/logo`,
        adminCookie,
        new File([bytes], name, { type }),
      ));

      const firstUpload = await uploadLogo(syntheticLogoPng(64, 32, true), "initial-transparent.png", "image/png");
      expect(firstUpload.status).toBe(200);
      const firstUploadBody = await firstUpload.json() as { sha256: string };
      const setMode = await app.handle(request("PUT", "/api/inventory/labels/settings", adminCookie, {
        layout_version: "institutional-v2",
        header_mode: "LOGO_AND_NAME",
      }));
      expect(setMode.status).toBe(200);

      const labelRequest = { asset_ids: [asset.id], template_id: "103" };
      const firstGeneration = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(firstGeneration.status).toBe(200);
      const firstGenerationId = firstGeneration.headers.get("x-inventory-label-generation-id")!;
      const firstPdf = new Uint8Array(await firstGeneration.arrayBuffer());
      expect(await extractPdfText(firstPdf)).toContain("Synthetic School");
      expect(Buffer.from(firstPdf).toString("latin1")).toContain("/SMask");
      const firstHistoryRow = database.client.query(
        "SELECT output_sha256, asset_manifest_json FROM inventory_label_generations WHERE id = ?",
      ).get(firstGenerationId);

      const replacement = await uploadLogo(SYNTHETIC_LOGO_JPEG, "replacement.jpg", "image/jpeg");
      expect(replacement.status).toBe(200);
      const replacementBody = await replacement.json() as { sha256: string };
      expect(replacementBody.sha256).not.toBe(firstUploadBody.sha256);
      expect(existsSync(reportFilePath(root, firstUploadBody.sha256))).toBe(false);

      const branding = await app.handle(request("GET", "/api/report-builder/branding", adminCookie));
      expect(branding.status).toBe(200);
      const resolved = (await branding.json() as { resolved_default: { id: number; logo_preview_url: string | null } }).resolved_default;
      expect(resolved).toMatchObject({
        id: brandingId,
        logo_preview_url: `/api/report-builder/branding/${brandingId}/logo?v=${replacementBody.sha256}`,
      });
      const refreshedPreview = await app.handle(new Request(`http://local${resolved.logo_preview_url}`, {
        headers: { cookie: adminCookie },
      }));
      expect(refreshedPreview.status).toBe(200);
      expect(refreshedPreview.headers.get("content-type")).toBe("image/jpeg");
      expect(new Uint8Array(await refreshedPreview.arrayBuffer())).toEqual(SYNTHETIC_LOGO_JPEG);

      const nextGeneration = await app.handle(request("POST", "/api/inventory/labels/pdf", adminCookie, {
        ...labelRequest,
        preview_token: await previewToken(app, adminCookie, labelRequest),
      }));
      expect(nextGeneration.status).toBe(200);
      const nextGenerationId = nextGeneration.headers.get("x-inventory-label-generation-id")!;
      const nextPdf = new Uint8Array(await nextGeneration.arrayBuffer());
      expect(await extractPdfText(nextPdf)).toContain("Synthetic School");
      expect(Buffer.from(nextPdf).toString("latin1")).toContain("/DCTDecode");
      expect(database.client.query(
        "SELECT output_sha256, asset_manifest_json FROM inventory_label_generations WHERE id = ?",
      ).get(firstGenerationId)).toEqual(firstHistoryRow);
      expect(database.client.query(
        "SELECT layout_version FROM inventory_label_generations WHERE id = ?",
      ).get(nextGenerationId)).toEqual({ layout_version: "institutional-v2" });
      expect(database.client.query("SELECT id,asset_code,item_name FROM inventory_assets WHERE id = ?").get(asset.id)).toEqual(assetBefore);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("allows logo removal in V1 and nonrequired V2 modes but blocks V2 LOGO_ONLY", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const brandingId = Number((database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number }).id);
      const uploadLogo = async () => {
        const response = await app.handle(uploadRequest(
          `/api/report-builder/branding/${brandingId}/logo`,
          adminCookie,
          new File([SYNTHETIC_LOGO_WIDE_PNG], "mode-matrix.png", { type: "image/png" }),
        ));
        expect(response.status).toBe(200);
        return await response.json() as { sha256: string };
      };
      const saveMode = (layout_version: "institutional-v1" | "institutional-v2", header_mode: "LOGO_ONLY" | "LOGO_AND_NAME" | "NAME_ONLY") =>
        app.handle(request("PUT", "/api/inventory/labels/settings", adminCookie, { layout_version, header_mode }));
      const remove = () => app.handle(request("DELETE", `/api/report-builder/branding/${brandingId}/logo`, adminCookie));

      const logoOnly = await uploadLogo();
      expect((await saveMode("institutional-v2", "LOGO_ONLY")).status).toBe(200);
      const blocked = await remove();
      expect(blocked.status).toBe(409);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandingId)).toMatchObject({
        logo_path: expect.stringContaining(logoOnly.sha256),
      });
      expect(existsSync(reportFilePath(root, logoOnly.sha256))).toBe(true);

      const bothModeLogo = await uploadLogo();
      expect((await saveMode("institutional-v2", "LOGO_AND_NAME")).status).toBe(200);
      expect((await remove()).status).toBe(200);
      expect(database.client.query("SELECT logo_path FROM report_branding_configs WHERE id = ?").get(brandingId)).toEqual({ logo_path: null });
      expect(existsSync(reportFilePath(root, bothModeLogo.sha256))).toBe(false);

      const nameOnlyLogo = await uploadLogo();
      expect((await saveMode("institutional-v2", "NAME_ONLY")).status).toBe(200);
      expect((await remove()).status).toBe(200);
      expect(existsSync(reportFilePath(root, nameOnlyLogo.sha256))).toBe(false);

      const legacyLogo = await uploadLogo();
      expect((await saveMode("institutional-v1", "LOGO_AND_NAME")).status).toBe(200);
      expect((await remove()).status).toBe(200);
      expect(existsSync(reportFilePath(root, legacyLogo.sha256))).toBe(false);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps registered template geometry and increases V2 asset-code prominence", async () => {
    const templates = getRegisteredLabelTemplates();
    expect(templates.map(({ id, pageWidthMm, pageHeightMm, labelWidthMm, labelHeightMm, columns, rows, slotsPerPage, orientation, slots }) => ({
      id, pageWidthMm, pageHeightMm, labelWidthMm, labelHeightMm, columns, rows, slotsPerPage, orientation,
      first: [slots[0]!.xMm, slots[0]!.yTopMm, slots[0]!.widthMm, slots[0]!.heightMm],
      last: [slots.at(-1)!.xMm, slots.at(-1)!.yTopMm, slots.at(-1)!.widthMm, slots.at(-1)!.heightMm],
    }))).toEqual([
      { id: "103", pageWidthMm: 215.138, pageHeightMm: 296.926, labelWidthMm: 64, labelHeightMm: 32, columns: 3, rows: 4, slotsPerPage: 12, orientation: "portrait", first: [5.84, 14.14, 64, 32], last: [144.25, 124.82, 64, 32] },
      { id: "107", pageWidthMm: 296.926, pageHeightMm: 254, labelWidthMm: 50, labelHeightMm: 18, columns: 3, rows: 10, slotsPerPage: 30, orientation: "landscape", first: [10.84, 50.82, 50, 18], last: [119.16, 229.2, 50, 18] },
      { id: "a4-standard", pageWidthMm: 210, pageHeightMm: 297, labelWidthMm: 64, labelHeightMm: 32, columns: 3, rows: 8, slotsPerPage: 24, orientation: "portrait", first: [6, 10, 64, 32], last: [140, 255, 64, 32] },
      { id: "a4-compact", pageWidthMm: 210, pageHeightMm: 297, labelWidthMm: 50, labelHeightMm: 18, columns: 3, rows: 13, slotsPerPage: 39, orientation: "portrait", first: [27, 16.5, 50, 18], last: [133, 262.5, 50, 18] },
    ]);

    for (const template of templates) {
      const legacy = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
        templateId: template.id,
        layoutVersion: "institutional-v1",
      });
      const v2 = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
        templateId: template.id,
        layoutVersion: "institutional-v2",
        headerMode: "NAME_ONLY",
      });
      expect(legacy.fits).toBe(true);
      expect(v2.fits).toBe(true);
      expect(v2.template).toEqual(legacy.template);
      const legacyCode = legacy.layouts[0]!.textRuns.find((run) => run.field === "asset_code")!;
      const v2Code = v2.layouts[0]!.textRuns.find((run) => run.field === "asset_code")!;
      expect(v2Code.fontSize).toBeGreaterThan(legacyCode.fontSize);
    }
  });

  it("right-aligns every V2 school-unit text line to the content edge", async () => {
    const schoolUnitNames = [
      "SD Utara",
      "Satuan Pendidikan Cendrawasih Utara",
    ];
    const modes = ["LOGO_ONLY", "LOGO_AND_NAME", "NAME_ONLY"] as const;

    for (const template of getRegisteredLabelTemplates()) {
      for (const headerMode of modes) {
        const assets = schoolUnitNames.map((school_unit_name, index) => ({
          ...LABEL_ASSET_FIXTURE,
          id: `${LABEL_ASSET_FIXTURE.id}_${template.id}_${headerMode}_${index}`,
          school_unit_name,
        }));
        if (headerMode === "LOGO_ONLY") {
          assets.push({
            ...LABEL_ASSET_FIXTURE,
            id: `${LABEL_ASSET_FIXTURE.id}_${template.id}_${headerMode}_wrapped`,
            school_unit_name: "Satuan Pendidikan Negeri Cendrawasih Utara",
          });
        }
        const result = await preflightAssetLabels(assets, {
          templateId: template.id,
          layoutVersion: "institutional-v2",
          headerMode,
          branding: {
            institutionName: "Yayasan Sinar Putih Edelweiss",
            logo: {
              format: "png",
              // NAME_ONLY must not parse or depend on logo bytes.
              bytes: headerMode === "NAME_ONLY" ? new Uint8Array([0]) : SYNTHETIC_LOGO_WIDE_PNG,
            },
          },
        });

        expect(result.fits, `${template.id} ${headerMode}: ${JSON.stringify(result.diagnostics)}`).toBe(true);
        for (const layout of result.layouts) {
          const schoolUnitRuns = layout.textRuns.filter((run) => run.field === "school_unit_name");
          expect(schoolUnitRuns.length).toBeGreaterThan(0);
          if (layout.assetId.endsWith("_1") && headerMode !== "LOGO_ONLY") {
            expect(schoolUnitRuns.length).toBeGreaterThan(1);
          }
          if (layout.assetId.endsWith("_wrapped")) expect(schoolUnitRuns.length).toBeGreaterThan(1);
          const contentRight = layout.contentBounds.x + layout.contentBounds.width;
          for (const run of schoolUnitRuns) {
            expect(run.x + run.width).toBeCloseTo(contentRight, 6);
          }
        }
      }
    }
  });

  it("preserves measured institutional-v1 header placement across registered templates", async () => {
    const expectedBrandedSchoolUnitX: Record<string, number> = {
      "103": 140.34469291338584,
      "107": 126.46274015748031,
      "a4-standard": 140.79823622047246,
      "a4-compact": 172.27061417322835,
    };
    for (const template of getRegisteredLabelTemplates()) {
      const unbranded = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
        templateId: template.id,
        layoutVersion: "institutional-v1",
      });
      expect(unbranded.fits).toBe(true);
      const unbrandedLayout = unbranded.layouts[0]!;
      const unbrandedUnit = unbrandedLayout.textRuns.find((run) => run.field === "school_unit_name")!;
      expect(unbrandedUnit.x).toBeCloseTo(unbrandedLayout.contentBounds.x, 6);

      const branded = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
        templateId: template.id,
        layoutVersion: "institutional-v1",
        branding: {
          institutionName: "Synthetic School",
          logo: { format: "png", bytes: SYNTHETIC_LOGO_WIDE_PNG },
        },
      });
      expect(branded.fits).toBe(true);
      const schoolUnit = branded.layouts[0]!.textRuns.find((run) => run.field === "school_unit_name")!;
      const institution = branded.layouts[0]!.textRuns.find((run) => run.field === "institution_name")!;
      expect(schoolUnit.x).toBeCloseTo(expectedBrandedSchoolUnitX[template.id]!, 6);
      expect(institution.text).toBe("Synthetic School");
    }
  });

  it("measures the provisional V2 logo policy without rejecting low-footprint or low-resolution images", async () => {
    const logoFixtures = [
      { name: "wide-transparent-margin", bytes: syntheticLogoPng(96, 32, false, true), format: "png" as const, width: 96, height: 32 },
      { name: "square", bytes: syntheticLogoPng(64, 64), format: "png" as const, width: 64, height: 64 },
      { name: "tall", bytes: syntheticLogoPng(32, 96), format: "png" as const, width: 32, height: 96 },
      { name: "low-resolution-wide", bytes: syntheticLogoPng(24, 8), format: "png" as const, width: 24, height: 8 },
      { name: "jpeg-exif-6-normalized-tall", bytes: jpegWithExifOrientation(96, 32, 6), format: "jpg" as const, width: 32, height: 96 },
    ];
    const maximumByPreset = {
      standard: { widthMm: 11.5, heightMm: 6.325, minimumShortSideMm: 3 },
      compact: { widthMm: 8.05, heightMm: 4.37, minimumShortSideMm: 2 },
    } as const;

    for (const template of getRegisteredLabelTemplates()) {
      const limits = maximumByPreset[template.contentPreset];
      for (const fixture of logoFixtures) {
        const result = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
          templateId: template.id,
          layoutVersion: "institutional-v2",
          headerMode: "LOGO_ONLY",
          branding: { logo: { format: fixture.format, bytes: fixture.bytes } },
        });
        expect(result.fits, `${template.id} ${fixture.name}`).toBe(true);
        const logo = result.layouts[0]!.logo!;
        const widthMm = logo.bounds.width * 25.4 / 72;
        const heightMm = logo.bounds.height * 25.4 / 72;
        const shortSideMm = Math.min(widthMm, heightMm);
        const effectivePpi = Math.min(fixture.width * 25.4 / widthMm, fixture.height * 25.4 / heightMm);

        expect(widthMm).toBeLessThanOrEqual(limits.widthMm + 0.001);
        expect(heightMm).toBeLessThanOrEqual(limits.heightMm + 0.001);
        expect(widthMm / heightMm).toBeCloseTo(fixture.width / fixture.height, 6);
        expect(logo.image.width).toBe(fixture.width);
        expect(logo.image.height).toBe(fixture.height);
        expect(effectivePpi).toBeGreaterThan(0);
        if (fixture.name === "tall") expect(shortSideMm).toBeLessThan(limits.minimumShortSideMm);
        if (fixture.name === "low-resolution-wide") expect(effectivePpi).toBeLessThan(150);
        if (fixture.name === "wide-transparent-margin") {
          const visible = pngVisibleAlphaBounds(fixture.bytes);
          expect(visible.width).toBeLessThan(fixture.width);
          expect(visible.height).toBeLessThan(fixture.height);
          expect(widthMm * visible.width / fixture.width).toBeGreaterThan(0);
          expect(heightMm * visible.height / fixture.height).toBeGreaterThan(0);
        }
      }
    }
  });

  it("generates measured V2 appearance samples for owner review", async () => {
    expect(INVENTORY_LABEL_RENDERER_VERSION).toBe("2");
    const logos = {
      wideTransparent: { name: "wide-transparent", bytes: syntheticLogoPng(96, 32, false, true), format: "png" as const },
      square: { name: "square", bytes: syntheticLogoPng(64, 64), format: "png" as const },
      tall: { name: "tall", bytes: syntheticLogoPng(32, 96), format: "png" as const },
      jpegExif6: { name: "jpeg-exif-6", bytes: jpegWithExifOrientation(96, 32, 6), format: "jpg" as const },
      lowResolution: { name: "low-resolution-wide", bytes: syntheticLogoPng(24, 8), format: "png" as const },
    };
    const logoByTemplate: Record<string, typeof logos[keyof typeof logos] | undefined> = {
      "103": logos.wideTransparent,
      "107": logos.square,
      "a4-standard": logos.tall,
      "a4-compact": logos.jpegExif6,
    } as const;
    const limitsByPreset = {
      standard: { maximumWidthMm: 11.5, maximumHeightMm: 6.325, minimumShortSideMm: 3 },
      compact: { maximumWidthMm: 8.05, maximumHeightMm: 4.37, minimumShortSideMm: 2 },
    } as const;
    const measurements: Record<string, unknown>[] = [];
    let wrappedHeadingSamples = 0;
    const artifactDirectory = process.env.OPERATOROS_LABEL_APPEARANCE_ARTIFACT_DIR;
    if (artifactDirectory) {
      for (const logo of Object.values(logos)) {
        saveLoop10AppearanceArtifact(`${logo.name}.${logo.format === "jpg" ? "jpg" : "png"}`, logo.bytes);
      }
    }

    const generateSample = async (args: {
      fileName: string;
      templateId: string;
      headerMode: "LOGO_ONLY" | "LOGO_AND_NAME" | "NAME_ONLY";
      schoolUnitName: string;
      institutionName?: string;
      itemName?: string;
      logo?: typeof logos[keyof typeof logos];
      monochrome?: boolean;
      startingIndex?: number;
      offsetXmm?: number;
      offsetYmm?: number;
    }) => {
      const template = getLabelTemplate(args.templateId)!;
      const asset = {
        ...LABEL_ASSET_FIXTURE,
        id: `appearance-${args.fileName}`,
        school_unit_name: args.schoolUnitName,
        item_name: args.itemName ?? LABEL_ASSET_FIXTURE.item_name,
      };
      const options = {
        templateId: args.templateId,
        layoutVersion: "institutional-v2" as const,
        headerMode: args.headerMode,
        monochrome: args.monochrome ?? false,
        startingIndex: args.startingIndex ?? 0,
        offsetXmm: args.offsetXmm,
        offsetYmm: args.offsetYmm,
        branding: {
          institutionName: args.institutionName ?? "Yayasan Sinar Putih Edelweiss",
          ...(args.logo ? { logo: { format: args.logo.format, bytes: args.logo.bytes } } : {}),
        },
      };
      const preflight = await preflightAssetLabels([asset], options);
      expect(preflight.fits, `${args.fileName}: ${JSON.stringify(preflight.diagnostics)}`).toBe(true);
      const layout = preflight.layouts[0]!;
      const schoolUnitRuns = layout.textRuns.filter((run) => run.field === "school_unit_name");
      expect(schoolUnitRuns.length).toBeGreaterThan(0);
      if (schoolUnitRuns.length > 1) wrappedHeadingSamples++;
      for (const run of schoolUnitRuns) {
        expect(run.x + run.width).toBeCloseTo(layout.contentBounds.x + layout.contentBounds.width, 6);
      }
      const pdfBytes = await generateAssetLabelsPdf([asset], options);
      const pdfText = await extractPdfText(pdfBytes);
      for (const value of [asset.asset_code, asset.item_name, asset.school_unit_name, asset.funding_source, String(asset.budget_year)]) {
        expect(pdfText).toContain(value);
      }
      if (template.contentPreset === "standard" && asset.brand) expect(pdfText).toContain(asset.brand);
      if (asset.location) expect(pdfText).toContain(asset.location);
      if (args.headerMode === "LOGO_ONLY") expect(pdfText).not.toContain(options.branding.institutionName);
      else expect(pdfText).toContain(options.branding.institutionName);

      const document = await PDFDocument.load(pdfBytes);
      const page = document.getPage(0)!;
      expect(page.getWidth()).toBeCloseTo(template.pageWidthMm * 72 / 25.4, 2);
      expect(page.getHeight()).toBeCloseTo(template.pageHeightMm * 72 / 25.4, 2);
      saveLoop10AppearanceArtifact(args.fileName, pdfBytes);

      const logo = layout.logo;
      let logoMeasurement: Record<string, unknown> | null = null;
      if (logo && args.logo) {
        const limits = limitsByPreset[template.contentPreset];
        const widthMm = logo.bounds.width * 25.4 / 72;
        const heightMm = logo.bounds.height * 25.4 / 72;
        const shortSideMm = Math.min(widthMm, heightMm);
        const effectivePpi = Math.min(logo.image.width * 25.4 / widthMm, logo.image.height * 25.4 / heightMm);
        const visibleAlphaPixels = args.logo.format === "png" ? pngVisibleAlphaBounds(args.logo.bytes) : null;
        expect(widthMm).toBeLessThanOrEqual(limits.maximumWidthMm + 0.001);
        expect(heightMm).toBeLessThanOrEqual(limits.maximumHeightMm + 0.001);
        expect(widthMm / heightMm).toBeCloseTo(logo.image.width / logo.image.height, 6);
        logoMeasurement = {
          fixture: args.logo.name,
          sha256: createHash("sha256").update(args.logo.bytes).digest("hex"),
          normalizedPixels: { width: logo.image.width, height: logo.image.height },
          maximumAllocationMm: { width: limits.maximumWidthMm, height: limits.maximumHeightMm },
          placedMm: { width: widthMm, height: heightMm },
          shortSideMm,
          minimumShortSideMm: limits.minimumShortSideMm,
          shortSideMeetsProvisionalThreshold: shortSideMm >= limits.minimumShortSideMm,
          effectivePpi,
          preferredPpi: 300,
          belowLowResolutionReviewThreshold: effectivePpi < 150,
          visibleArtworkAlphaBoundsPixels: visibleAlphaPixels,
          visibleArtworkAlphaBoundsMm: visibleAlphaPixels
            ? { width: widthMm * visibleAlphaPixels.width / logo.image.width, height: heightMm * visibleAlphaPixels.height / logo.image.height }
            : null,
        };
      }
      measurements.push({
        file: args.fileName,
        sha256: createHash("sha256").update(pdfBytes).digest("hex"),
        template: {
          id: template.id,
          pageWidthMm: template.pageWidthMm,
          pageHeightMm: template.pageHeightMm,
          labelWidthMm: template.labelWidthMm,
          labelHeightMm: template.labelHeightMm,
          slotsPerPage: template.slotsPerPage,
          orientation: template.orientation,
        },
        layoutVersion: "institutional-v2",
        rendererVersion: INVENTORY_LABEL_RENDERER_VERSION,
        headerMode: args.headerMode,
        monochrome: args.monochrome ?? false,
        schoolUnitName: asset.school_unit_name,
        schoolUnitLines: schoolUnitRuns.map(({ text, x, width, fontSize }) => ({ text, x, width, fontSize, rightEdgePt: x + width })),
        contentRightPt: layout.contentBounds.x + layout.contentBounds.width,
        pageCount: document.getPageCount(),
        logo: logoMeasurement,
      });
    };

    const templates = getRegisteredLabelTemplates();
    for (const template of templates) {
      const templateLogo = logoByTemplate[template.id];
      if (!templateLogo) throw new Error(`Missing synthetic logo fixture for template '${template.id}'`);
      for (const headerMode of ["LOGO_ONLY", "LOGO_AND_NAME", "NAME_ONLY"] as const) {
        await generateSample({
          fileName: `v2-${template.id}-${headerMode.toLowerCase()}-color.pdf`,
          templateId: template.id,
          headerMode,
          schoolUnitName: "Satuan Pendidikan Cendrawasih Utara",
          institutionName: "Yayasan Sinar Putih Edelweiss",
          logo: headerMode === "NAME_ONLY" ? undefined : templateLogo,
        });
      }
      await generateSample({
        fileName: `v2-${template.id}-name-only-short-school-unit.pdf`,
        templateId: template.id,
        headerMode: "NAME_ONLY",
        schoolUnitName: "SD Utara",
        institutionName: "Yayasan Sinar Putih Edelweiss",
      });
    }
    expect(wrappedHeadingSamples).toBeGreaterThan(0);

    for (const [templateId, headerMode, logo] of [
      ["103", "LOGO_ONLY", logos.wideTransparent],
      ["103", "LOGO_AND_NAME", logos.wideTransparent],
      ["103", "NAME_ONLY", undefined],
      ["107", "LOGO_ONLY", logos.square],
    ] as const) {
      await generateSample({
        fileName: `v2-${templateId}-${headerMode.toLowerCase()}-monochrome.pdf`,
        templateId,
        headerMode,
        schoolUnitName: "Satuan Pendidikan Cendrawasih Utara",
        institutionName: "Yayasan Sinar Putih Edelweiss",
        logo,
        monochrome: true,
      });
    }

    const longInstitution = await preflightAssetLabels([{
      ...LABEL_ASSET_FIXTURE,
      school_unit_name: "SD Utara",
    }], {
      templateId: "103",
      layoutVersion: "institutional-v2",
      headerMode: "LOGO_AND_NAME",
      branding: {
        institutionName: "Yayasan Pendidikan Sinar Putih Edelweiss Indonesia",
        logo: { format: "png", bytes: logos.wideTransparent.bytes },
      },
    });
    expect(longInstitution.fits).toBe(false);
    expect(longInstitution.diagnostics.some((diagnostic) => diagnostic.field === "institution_name")).toBe(true);
    saveLoop10AppearanceArtifact("v2-103-long-institution-fit-diagnostic.json", JSON.stringify(longInstitution.diagnostics, null, 2));
    await generateSample({
      fileName: "v2-103-name-only-long-item.pdf",
      templateId: "103",
      headerMode: "NAME_ONLY",
      schoolUnitName: "SD Utara",
      itemName: "Laptop laboratorium sains dan teknologi untuk pembelajaran terpadu kelas delapan",
      institutionName: "Yayasan Sinar Putih Edelweiss",
    });
    await generateSample({
      fileName: "v2-103-logo-only-low-resolution-logo.pdf",
      templateId: "103",
      headerMode: "LOGO_ONLY",
      schoolUnitName: "SD Utara",
      logo: logos.lowResolution,
    });
    await generateSample({
      fileName: "v2-103-logo-and-name-partial-slot-calibrated.pdf",
      templateId: "103",
      headerMode: "LOGO_AND_NAME",
      schoolUnitName: "Satuan Pendidikan Cendrawasih Utara",
      logo: logos.wideTransparent,
      startingIndex: 2,
      offsetXmm: 1.5,
      offsetYmm: -0.5,
    });

    const compactLongItem = await preflightAssetLabels([{
      ...LABEL_ASSET_FIXTURE,
      school_unit_name: "SD Utara",
      item_name: "Laptop laboratorium sains dan teknologi untuk pembelajaran terpadu kelas delapan",
    }], {
      templateId: "107",
      layoutVersion: "institutional-v2",
      headerMode: "NAME_ONLY",
      branding: { institutionName: "Yayasan Sinar Putih Edelweiss" },
    });
    expect(compactLongItem.fits).toBe(false);
    expect(compactLongItem.diagnostics.some((diagnostic) => diagnostic.field === "item_name")).toBe(true);
    saveLoop10AppearanceArtifact("v2-107-long-item-fit-diagnostic.json", JSON.stringify(compactLongItem.diagnostics, null, 2));
    saveLoop10AppearanceArtifact("appearance-measurements.json", JSON.stringify({ rendererVersion: INVENTORY_LABEL_RENDERER_VERSION, samples: measurements }, null, 2));
  });

  it("returns a school-unit fit diagnostic instead of truncating text that exceeds the right region", async () => {
    for (const template of getRegisteredLabelTemplates()) {
      const result = await preflightAssetLabels([{
        ...LABEL_ASSET_FIXTURE,
        school_unit_name: "Satuan Pendidikan Negeri Cendrawasih Utara",
      }], {
        templateId: template.id,
        layoutVersion: "institutional-v2",
        headerMode: "LOGO_AND_NAME",
        branding: {
          institutionName: "Yayasan Sinar Putih Edelweiss",
          logo: { format: "png", bytes: SYNTHETIC_LOGO_WIDE_PNG },
        },
      });
      expect(result.fits).toBe(false);
      expect(result.diagnostics.some((diagnostic) => diagnostic.field === "school_unit_name")).toBe(true);
    }
  });

  it("leaves skipped slots empty in the authoritative PDF while placing the requested label and logo at its calibrated slot", async () => {
    const template = getLabelTemplate("103")!;
    const options = {
      templateId: template.id,
      layoutVersion: "institutional-v2" as const,
      headerMode: "LOGO_AND_NAME" as const,
      startingIndex: 2,
      offsetXmm: 1.5,
      offsetYmm: -0.5,
      branding: {
        institutionName: "Synthetic Qualification School",
        logo: { format: "png" as const, bytes: syntheticLogoPng(64, 32, true) },
      },
    };
    const planned = await preflightAssetLabels([LABEL_ASSET_FIXTURE], options);
    expect(planned.fits, JSON.stringify(planned.diagnostics)).toBe(true);
    expect(planned.layouts).toHaveLength(1);
    expect(planned.layouts[0]!.slot.index).toBe(2);

    const pdfBytes = await generateAssetLabelsPdf([LABEL_ASSET_FIXTURE], options);
    const pageCommands = (await extractPdfPageCommands(pdfBytes))[0]!;
    const borderPath = pageCommands.match(/1 0 0 1 ([\d.]+) ([\d.]+) cm(?: 1 0 0 1 0 0 cm)+ 0 0 m 0 ([\d.]+) l ([\d.]+) ([\d.]+) l/);
    expect(borderPath).not.toBeNull();
    expect(pageCommands.match(/0 0 m 0 [\d.]+ l [\d.]+ [\d.]+ l/g)).toHaveLength(1);
    const slot = template.slots[2]!;
    const mmToPt = 72 / 25.4;
    const expected = [
      (slot.xMm + options.offsetXmm) * mmToPt,
      (template.pageHeightMm - slot.yTopMm - slot.heightMm + options.offsetYmm) * mmToPt,
      slot.widthMm * mmToPt,
      slot.heightMm * mmToPt,
    ];
    const actual = borderPath!.slice(1).map(Number);
    for (const [index, value] of [actual[0]!, actual[1]!, actual[3]!, actual[2]!].entries()) {
      expect(value).toBeCloseTo(expected[index]!, 3);
    }
    expect(pageCommands.match(/\bDo\b/g)).toHaveLength(1);
    expect(pageCommands.match(/\bTj\b/g)?.length).toBe(planned.layouts[0]!.textRuns.length);

    const artifactDirectory = process.env.OPERATOROS_LABEL_QUALIFICATION_ARTIFACT_DIR;
    if (artifactDirectory) {
      mkdirSync(artifactDirectory, { recursive: true, mode: 0o700 });
      writeFileSync(join(artifactDirectory, "partially-used-sheet-labelindo-103.pdf"), pdfBytes);
    }
  });

  it("honors all eight JPEG EXIF orientations when measuring and embedding logos", async () => {
    const expectedCorners = [
      [[230, 30, 30], [30, 210, 30], [30, 30, 230], [220, 190, 20]],
      [[30, 210, 30], [230, 30, 30], [220, 190, 20], [30, 30, 230]],
      [[220, 190, 20], [30, 30, 230], [30, 210, 30], [230, 30, 30]],
      [[30, 30, 230], [220, 190, 20], [230, 30, 30], [30, 210, 30]],
      [[230, 30, 30], [30, 30, 230], [30, 210, 30], [220, 190, 20]],
      [[30, 30, 230], [230, 30, 30], [220, 190, 20], [30, 210, 30]],
      [[220, 190, 20], [30, 210, 30], [30, 30, 230], [230, 30, 30]],
      [[30, 210, 30], [220, 190, 20], [230, 30, 30], [30, 30, 230]],
    ];
    for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const bytes = jpegWithExifOrientation(16, 8, orientation);
      const normalized = normalizeJpegOrientation(bytes);
      const decoded = decodeJpeg(normalized, { useTArray: true, tolerantDecoding: false });
      expect(decoded.width).toBe(orientation >= 5 ? 8 : 16);
      expect(decoded.height).toBe(orientation >= 5 ? 16 : 8);
      const cornerPixels = [
        [Math.floor(decoded.width / 4), Math.floor(decoded.height / 4)],
        [Math.floor(decoded.width * 3 / 4), Math.floor(decoded.height / 4)],
        [Math.floor(decoded.width / 4), Math.floor(decoded.height * 3 / 4)],
        [Math.floor(decoded.width * 3 / 4), Math.floor(decoded.height * 3 / 4)],
      ];
      const colorDistance = (actual: Uint8Array, expected: number[]) => Math.max(
        Math.abs(actual[0]! - expected[0]!), Math.abs(actual[1]! - expected[1]!), Math.abs(actual[2]! - expected[2]!),
      );
      for (const [index, [x, y]] of cornerPixels.entries()) {
        const pixel = decoded.data.subarray((y! * decoded.width + x!) * 4, (y! * decoded.width + x!) * 4 + 3);
        expect(colorDistance(pixel, expectedCorners[orientation - 1]![index]!)).toBeLessThan(55);
      }
      const result = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
        templateId: "a4-standard",
        layoutVersion: "institutional-v2",
        headerMode: "LOGO_AND_NAME",
        branding: { institutionName: "Synthetic Institution", logo: { format: "jpg", bytes } },
      });
      expect(result.fits, `EXIF orientation ${orientation}: ${JSON.stringify(result.diagnostics)}`).toBe(true);
      const logo = result.layouts[0]!.logo!;
      const expectedRatio = orientation >= 5 ? 8 / 16 : 16 / 8;
      expect(logo.bounds.width / logo.bounds.height).toBeCloseTo(expectedRatio, 5);
    }
  });

  it("keeps the same complete item name for standard and compact fit decisions", async () => {
    const itemName = "High resolution ceiling mounted interactive display for the science laboratory and collaborative classroom instruction station with integrated wireless presentation and shared device control";
    const asset = { ...LABEL_ASSET_FIXTURE, item_name: itemName };
    const standard = await preflightAssetLabels([asset], {
      templateId: "a4-standard",
      layoutVersion: "institutional-v2",
      headerMode: "NAME_ONLY",
    });
    expect(standard.fits, JSON.stringify(standard.diagnostics)).toBe(true);
    const standardName = standard.layouts[0]!.textRuns
      .filter((run) => run.field === "item_name")
      .map((run) => run.text)
      .join(" ")
      .replace(/\s+/gu, " ");
    expect(standardName).toBe(itemName);

    const compact = await preflightAssetLabels([asset], {
      templateId: "a4-compact",
      layoutVersion: "institutional-v2",
      headerMode: "NAME_ONLY",
    });
    if (compact.fits) {
      const compactName = compact.layouts[0]!.textRuns
        .filter((run) => run.field === "item_name")
        .map((run) => run.text)
        .join(" ")
        .replace(/\s+/gu, " ");
      expect(compactName).toBe(itemName);
    } else {
      expect(compact.diagnostics).toContainEqual(expect.objectContaining({
        asset_id: asset.id,
        field: "item_name",
        template_id: "a4-compact",
        code: "TEXT_DOES_NOT_FIT",
      }));
    }
  });

  it("accepts the final registered slot and enforces calibration and page-boundary limits", async () => {
    const template = getLabelTemplate("103")!;
    const lastSlot = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
      templateId: template.id,
      startingIndex: template.slotsPerPage - 1,
    });
    expect(lastSlot.fits).toBe(true);
    expect(lastSlot.pages[0]?.startSlot).toBe(template.slotsPerPage - 1);
    await expect(preflightAssetLabels([LABEL_ASSET_FIXTURE], {
      templateId: template.id,
      startingIndex: template.slotsPerPage,
    })).rejects.toThrow("Invalid starting_index");
    await expect(preflightAssetLabels([LABEL_ASSET_FIXTURE], {
      templateId: template.id,
      offsetXmm: 25,
    })).rejects.toThrow("pushes slot");
    await expect(preflightAssetLabels([LABEL_ASSET_FIXTURE], {
      templateId: template.id,
      offsetXmm: 25.01,
    })).rejects.toThrow("between -25 mm and +25 mm");
  });

  it("lists organizational school units through Inventory permissions without widening Staff access", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const staffCookie = await login(app, "staff");

      const unauthenticated = await app.handle(request("GET", "/api/inventory/school-units"));
      expect(unauthenticated.status).toBe(401);

      const adminResponse = await app.handle(request("GET", "/api/inventory/school-units", adminCookie));
      expect(adminResponse.status).toBe(200);
      const adminUnits = await adminResponse.json();
      expect(adminUnits).toEqual([
        { id: 1, name: "SD Edelweiss", status: "ACTIVE" },
        { id: 3, name: "SMA Edelweiss Unit Khusus", status: "INACTIVE" },
        { id: 2, name: "SMP Edelweiss", status: "ACTIVE" },
      ]);

      const inventoryStaffResponse = await app.handle(request("GET", "/api/inventory/school-units", staffCookie));
      expect(inventoryStaffResponse.status).toBe(200);
      expect(await inventoryStaffResponse.json()).toEqual(adminUnits);
      expect((await app.handle(request("GET", "/api/staff/school-units", staffCookie))).status).toBe(403);

      database.client.run("DELETE FROM school_units");
      const emptyResponse = await app.handle(request("GET", "/api/inventory/school-units", staffCookie));
      expect(emptyResponse.status).toBe(200);
      expect(await emptyResponse.json()).toEqual([]);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  // This end-to-end case includes database setup, authenticated writes, and an XLSX round trip.
  it("manages shared categories and funding sources without changing asset keys", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const mastersRes = await app.handle(request("GET", "/api/inventory/master-data", cookie));
      expect(mastersRes.status).toBe(200);
      const masters = await mastersRes.json() as any;
      expect(masters.categories.find((item: any) => item.code === "IT")).toMatchObject({
        name: "Peralatan TI / Komputer",
        is_active: true,
      });
      expect(masters.funding_sources.find((item: any) => item.code === "BOS")).toMatchObject({
        name: "BOS (ARKAS)",
        is_active: true,
      });

      const categoryRes = await app.handle(request("POST", "/api/inventory/master-data/categories", cookie, {
        code: "CUS",
        name: "  Peralatan   Khusus  ",
      }));
      expect(categoryRes.status).toBe(201);
      expect(await categoryRes.json()).toMatchObject({ code: "CUS", name: "Peralatan Khusus" });

      const duplicateNameRes = await app.handle(request("POST", "/api/inventory/master-data/categories", cookie, {
        code: "CS2",
        name: "peralatan khusus",
      }));
      expect(duplicateNameRes.status).toBe(409);
      const duplicateCodeRes = await app.handle(request("POST", "/api/inventory/master-data/categories", cookie, {
        code: "CUS",
        name: "A different category name",
      }));
      expect(duplicateCodeRes.status).toBe(409);

      const fundingRes = await app.handle(request("POST", "/api/inventory/master-data/funding-sources", cookie, {
        name: "Dana Sponsor Lokal",
      }));
      expect(fundingRes.status).toBe(201);
      const funding = await fundingRes.json() as any;
      expect(funding.code).toMatch(/^CUSTOM_[A-F0-9]{32}$/);
      const fundingOrderRes = await app.handle(request("PUT", "/api/inventory/master-data/funding-sources/order", cookie, {
        codes: [funding.code, ...masters.funding_sources.map((item: any) => item.code)],
      }));
      expect(fundingOrderRes.status).toBe(200);
      expect((await fundingOrderRes.json() as any).funding_sources[0]).toMatchObject({ code: funding.code, sort_order: 0 });

      const duplicateFundingRes = await app.handle(request("POST", "/api/inventory/master-data/funding-sources", cookie, {
        name: "dana sponsor lokal",
      }));
      expect(duplicateFundingRes.status).toBe(409);

      const createRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "CUS",
        item_name: "Perangkat Khusus",
        funding_source: funding.code,
        budget_year: 2026,
      }));
      expect(createRes.status).toBe(201);
      const created = await createRes.json() as any;
      expect(created.asset_code).toBe("SD-CUS-0001");
      expect(created.category_name).toBe("Peralatan Khusus");
      expect(created.funding_source_name).toBe("Dana Sponsor Lokal");

      const batchRes = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 1,
        category: "CUS",
        item_name: "Perangkat Khusus Batch",
        quantity: 2,
        funding_source: funding.code,
        budget_year: 2026,
      }));
      expect(batchRes.status).toBe(201);
      const batch = await batchRes.json() as any;
      expect(batch.items.map((item: any) => item.asset_code)).toEqual(["SD-CUS-0002", "SD-CUS-0003"]);
      expect(batch.items[0]).toMatchObject({ category_name: "Peralatan Khusus", funding_source_name: "Dana Sponsor Lokal" });

      const renameRes = await app.handle(request("PATCH", "/api/inventory/master-data/categories/CUS", cookie, {
        name: "Peralatan Spesial",
      }));
      expect(renameRes.status).toBe(200);
      expect(await renameRes.json()).toMatchObject({ code: "CUS", name: "Peralatan Spesial" });

      const reorderRes = await app.handle(request("PUT", "/api/inventory/master-data/categories/order", cookie, {
        codes: ["CUS", ...masters.categories.map((item: any) => item.code)],
      }));
      expect(reorderRes.status).toBe(200);
      expect((await reorderRes.json() as any).categories[0]).toMatchObject({ code: "CUS", sort_order: 0 });

      for (const [path, body] of [
        ["/api/inventory/master-data/categories/CUS", { is_active: false }],
        [`/api/inventory/master-data/funding-sources/${funding.code}`, { is_active: false }],
      ] as const) {
        const response = await app.handle(request("PATCH", path, cookie, body));
        expect(response.status).toBe(200);
      }

      const inactiveAssignmentRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "CUS",
        item_name: "Must be rejected",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(inactiveAssignmentRes.status).toBe(400);

      const inactiveBatchRes = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Must reject inactive source",
        quantity: 1,
        funding_source: funding.code,
        budget_year: 2026,
      }));
      expect(inactiveBatchRes.status).toBe(400);

      const existingEditRes = await app.handle(request("PUT", `/api/inventory/assets/${created.id}`, cookie, {
        location: "Ruang Arsip",
      }));
      expect(existingEditRes.status).toBe(200);
      expect(await existingEditRes.json()).toMatchObject({ category: "CUS", funding_source: funding.code, location: "Ruang Arsip" });

      const listedRes = await app.handle(request("GET", "/api/inventory/assets?category=CUS", cookie));
      const listed = await listedRes.json() as any;
      expect(listed.items.find((item: any) => item.id === created.id)).toMatchObject({
        asset_code: "SD-CUS-0001",
        category_name: "Peralatan Spesial",
        funding_source_name: "Dana Sponsor Lokal",
      });

      const summaryRes = await app.handle(request("GET", "/api/inventory/summary", cookie));
      const summary = await summaryRes.json() as any;
      expect(summary.by_category).toContainEqual({ category: "CUS", category_name: "Peralatan Spesial", count: 3 });
      expect(summary.by_funding).toContainEqual({ funding_source: funding.code, funding_source_name: "Dana Sponsor Lokal", count: 3 });

      const currentMasters = await (await app.handle(request("GET", "/api/inventory/master-data", cookie))).json() as any;
      expect(currentMasters.categories.find((item: any) => item.code === "CUS")).toMatchObject({ is_active: false, can_delete: false });
      expect(currentMasters.funding_sources.find((item: any) => item.code === funding.code)).toMatchObject({ is_active: false, can_delete: false });

      const exportRes = await app.handle(request("GET", "/api/inventory/export/xlsx", cookie));
      expect(exportRes.status).toBe(200);
      const workbook = await loadXlsxWorkbook(new Uint8Array(await exportRes.arrayBuffer()));
      const exportedRow = workbook.getWorksheet("Buku Inventaris")?.getRow(2);
      expect(exportedRow?.getCell(6).value).toBe("Peralatan Spesial");
      expect(exportedRow?.getCell(11).value).toBe("Dana Sponsor Lokal");

      for (const path of [
        "/api/inventory/master-data/categories/CUS",
        `/api/inventory/master-data/funding-sources/${funding.code}`,
      ]) {
        const response = await app.handle(request("DELETE", path, cookie));
        expect(response.status).toBe(409);
      }

      const unusedRes = await app.handle(request("POST", "/api/inventory/master-data/categories", cookie, {
        code: "TMP",
        name: "Temporary Category",
      }));
      expect(unusedRes.status).toBe(201);
      expect((await app.handle(request("DELETE", "/api/inventory/master-data/categories/TMP", cookie))).status).toBe(204);
      const masterAuditCount = database.client.query("SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type IN ('INVENTORY_ASSET_CATEGORY', 'INVENTORY_FUNDING_SOURCE')").get() as { count: number };
      expect(masterAuditCount.count).toBeGreaterThan(0);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 10_000);

  it("allows staff to read inventory masters but rejects master-data mutations", async () => {
    const { root, database, app } = setup();
    try {
      const staffCookie = await login(app, "staff");
      expect((await app.handle(request("GET", "/api/inventory/master-data", staffCookie))).status).toBe(200);
      expect((await app.handle(request("POST", "/api/inventory/master-data/categories", staffCookie, {
        code: "CUS",
        name: "Unauthorized",
      }))).status).toBe(403);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports BOSP sources across asset workflows, XLSX, and every label preset", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const masters = await (await app.handle(request("GET", "/api/inventory/master-data", cookie))).json() as any;
      expect(masters.funding_sources).toContainEqual(expect.objectContaining({ code: "BOSP_REGULER", name: "BOSP REGULER", is_active: true }));
      expect(masters.funding_sources).toContainEqual(expect.objectContaining({ code: "BOSP_KINERJA", name: "BOSP KINERJA", is_active: true }));

      const regularResponse = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic BOSP reguler asset",
        funding_source: "BOSP_REGULER",
        budget_year: 2026,
      }));
      expect(regularResponse.status).toBe(201);
      const regular = await regularResponse.json() as { id: string; asset_code: string; funding_source_name: string };
      expect(regular.funding_source_name).toBe("BOSP REGULER");

      const kinerjaResponse = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic BOSP kinerja asset",
        funding_source: "BOSP_KINERJA",
        budget_year: 2026,
      }));
      expect(kinerjaResponse.status).toBe(201);
      const kinerja = await kinerjaResponse.json() as { id: string; asset_code: string; funding_source_name: string };
      expect(kinerja.funding_source_name).toBe("BOSP KINERJA");

      const editResponse = await app.handle(request("PUT", `/api/inventory/assets/${kinerja.id}`, cookie, { funding_source: "BOSP_REGULER" }));
      expect(editResponse.status).toBe(200);
      expect(await editResponse.json()).toMatchObject({ funding_source: "BOSP_REGULER", funding_source_name: "BOSP REGULER" });
      const restoreResponse = await app.handle(request("PUT", `/api/inventory/assets/${kinerja.id}`, cookie, { funding_source: "BOSP_KINERJA" }));
      expect(restoreResponse.status).toBe(200);
      expect(await restoreResponse.json()).toMatchObject({ funding_source: "BOSP_KINERJA", funding_source_name: "BOSP KINERJA" });

      for (const [code, id] of [["BOSP_REGULER", regular.id], ["BOSP_KINERJA", kinerja.id]] as const) {
        const filtered = await app.handle(request("GET", `/api/inventory/assets?funding_source=${code}`, cookie));
        expect(filtered.status).toBe(200);
        expect((await filtered.json() as any).items.map((item: any) => item.id)).toEqual([id]);
      }
      const summary = await (await app.handle(request("GET", "/api/inventory/summary", cookie))).json() as any;
      expect(summary.by_funding).toContainEqual({ funding_source: "BOSP_REGULER", funding_source_name: "BOSP REGULER", count: 1 });
      expect(summary.by_funding).toContainEqual({ funding_source: "BOSP_KINERJA", funding_source_name: "BOSP KINERJA", count: 1 });

      const importTemplate = await app.handle(request("GET", "/api/inventory/import/template.xlsx", cookie));
      const referenceWorkbook = await loadXlsxWorkbook(await importTemplate.arrayBuffer());
      const fundingCodes = referenceWorkbook.getWorksheet("Referensi")!;
      const referenceCodes = [3, 4, 5, 6, 7, 8, 9, 10].map((row) => fundingCodes.getCell(row, 12).value);
      expect(referenceCodes).toContain("BOSP_REGULER");
      expect(referenceCodes).toContain("BOSP_KINERJA");

      const importFile = await createInventoryImportFile([[
        1, null, "IT", "Synthetic XLSX BOSP kinerja asset", null, null, null, null, "BOSP_KINERJA", 2026,
        null, null, null, 1250000, "BAIK", null,
      ]]);
      const previewResponse = await app.handle(uploadRequest("/api/inventory/import/preview", cookie, importFile));
      expect(previewResponse.status).toBe(200);
      const preview = await previewResponse.json() as { file_sha256: string; valid_rows: number; invalid_rows: number; can_commit: boolean };
      expect(preview).toMatchObject({ valid_rows: 1, invalid_rows: 0, can_commit: true });
      const commitResponse = await app.handle(uploadRequest("/api/inventory/import/commit", cookie, importFile, { file_sha256: preview.file_sha256 }));
      expect(commitResponse.status).toBe(201);
      expect(await commitResponse.json()).toMatchObject({ created_count: 1, idempotent_replay: false });
      expect(database.client.query("SELECT funding_source,budget_year,price FROM inventory_assets WHERE item_name='Synthetic XLSX BOSP kinerja asset'").get()).toEqual({
        funding_source: "BOSP_KINERJA",
        budget_year: 2026,
        price: 1250000,
      });

      const exportResponse = await app.handle(request("GET", "/api/inventory/export/xlsx", cookie));
      expect(exportResponse.status).toBe(200);
      const exported = await loadXlsxWorkbook(new Uint8Array(await exportResponse.arrayBuffer()));
      const inventorySheet = exported.getWorksheet("Buku Inventaris")!;
      const fundingNames = Array.from({ length: inventorySheet.rowCount - 1 }, (_, index) => inventorySheet.getRow(index + 2).getCell(11).value);
      expect(fundingNames).toContain("BOSP REGULER");
      expect(fundingNames.filter((name) => name === "BOSP KINERJA")).toHaveLength(2);

      for (const template_id of ["103", "107", "a4-standard", "a4-compact"]) {
        const labelRequest = { asset_ids: [regular.id, kinerja.id], template_id, monochrome: true };
        const preflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, labelRequest));
        expect(preflight.status).toBe(200);
        expect(await preflight.json()).toMatchObject({ fits: true, diagnostics: [] });
        const pdfResponse = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, labelRequest));
        expect(pdfResponse.status).toBe(200);
        const text = await extractPdfText(new Uint8Array(await pdfResponse.arrayBuffer()));
        expect(text).toContain("BOSP REGULER");
        expect(text).toContain("BOSP KINERJA");
        expect(text).toContain("2026");
      }
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 20_000);

  it("uses existing BOSP name aliases in registration, filtering, and label workflows", async () => {
    const { root, database, app } = setup();
    try {
      database.client.run("DELETE FROM inventory_funding_sources WHERE code IN ('BOSP_REGULER','BOSP_KINERJA')");
      database.client.run("UPDATE inventory_funding_sources SET display_name='BOSP REGULER',normalized_name='bosp reguler' WHERE code='BOS'");
      database.client.run("INSERT INTO inventory_funding_sources (code,display_name,normalized_name,is_active,sort_order) VALUES ('CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E','BOSP KINERJA','bosp kinerja',1,6)");

      const cookie = await login(app, "admin");
      const masters = await (await app.handle(request("GET", "/api/inventory/master-data", cookie))).json() as any;
      expect(masters.funding_sources).toContainEqual(expect.objectContaining({ code: "BOS", name: "BOSP REGULER", is_active: true }));
      expect(masters.funding_sources).toContainEqual(expect.objectContaining({ code: "CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E", name: "BOSP KINERJA", is_active: true }));
      expect(masters.funding_sources.some((source: any) => source.code === "BOSP_REGULER" || source.code === "BOSP_KINERJA")).toBe(false);
      const importTemplate = await app.handle(request("GET", "/api/inventory/import/template.xlsx", cookie));
      const templateWorkbook = await loadXlsxWorkbook(await importTemplate.arrayBuffer());
      const fundingCodes = templateWorkbook.getWorksheet("Referensi")!;
      const referenceCodes = [3, 4, 5, 6, 7, 8, 9, 10].map((row) => fundingCodes.getCell(row, 12).value);
      expect(referenceCodes).toContain("BOS");
      expect(referenceCodes).toContain("CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E");

      const regularResponse = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1, category: "IT", item_name: "Synthetic aliased BOSP reguler asset", funding_source: "BOS", budget_year: 2026,
      }));
      expect(regularResponse.status).toBe(201);
      const regular = await regularResponse.json() as { id: string; funding_source: string; funding_source_name: string };
      expect(regular).toMatchObject({ funding_source: "BOS", funding_source_name: "BOSP REGULER" });

      const kinerjaResponse = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1, category: "IT", item_name: "Synthetic aliased BOSP kinerja asset", funding_source: "CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E", budget_year: 2026,
      }));
      expect(kinerjaResponse.status).toBe(201);
      const kinerja = await kinerjaResponse.json() as { id: string; funding_source: string; funding_source_name: string };
      expect(kinerja).toMatchObject({ funding_source: "CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E", funding_source_name: "BOSP KINERJA" });

      const importFile = await createInventoryImportFile([
        [1, null, "IT", "Synthetic imported BOSP reguler asset", null, null, null, null, "BOS", 2026, null, null, null, 1250000, "BAIK", null],
        [1, null, "IT", "Synthetic imported BOSP kinerja asset", null, null, null, null, "CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E", 2026, null, null, null, 1750000, "BAIK", null],
      ]);
      const previewImport = await app.handle(uploadRequest("/api/inventory/import/preview", cookie, importFile));
      const importPreview = await previewImport.json() as { file_sha256: string };
      expect(importPreview).toMatchObject({ valid_rows: 2, invalid_rows: 0, can_commit: true });
      const commitImport = await app.handle(uploadRequest("/api/inventory/import/commit", cookie, importFile, { file_sha256: importPreview.file_sha256 }));
      expect(commitImport.status).toBe(201);
      expect(database.client.query("SELECT item_name,funding_source,budget_year,price FROM inventory_assets WHERE item_name LIKE 'Synthetic imported BOSP %' ORDER BY item_name").all()).toEqual([
        { item_name: "Synthetic imported BOSP kinerja asset", funding_source: "CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E", budget_year: 2026, price: 1750000 },
        { item_name: "Synthetic imported BOSP reguler asset", funding_source: "BOS", budget_year: 2026, price: 1250000 },
      ]);

      for (const [code, id, name] of [
        ["BOS", regular.id, "BOSP REGULER"],
        ["CUSTOM_1E05F9C24EA3459A9752413F81A1EB0E", kinerja.id, "BOSP KINERJA"],
      ] as const) {
        const filtered = await app.handle(request("GET", `/api/inventory/assets?funding_source=${encodeURIComponent(code)}`, cookie));
        expect((await filtered.json() as any).items.map((item: any) => item.id)).toContain(id);
        for (const template_id of ["103", "107", "a4-standard", "a4-compact"]) {
          const labelRequest = { asset_ids: [id], template_id };
          const preview = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, labelRequest));
          expect(await preview.json()).toMatchObject({ fits: true, diagnostics: [] });
          const pdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, labelRequest));
          expect(pdf.status).toBe(200);
          expect(await extractPdfText(new Uint8Array(await pdf.arrayBuffer()))).toContain(name);
        }
      }

      const exportResponse = await app.handle(request("GET", "/api/inventory/export/xlsx", cookie));
      const exportedWorkbook = await loadXlsxWorkbook(new Uint8Array(await exportResponse.arrayBuffer()));
      const inventory = exportedWorkbook.getWorksheet("Buku Inventaris")!;
      const exportedFundingNames = Array.from({ length: inventory.rowCount - 1 }, (_, index) => inventory.getRow(index + 2).getCell(11).value);
      expect(exportedFundingNames).toContain("BOSP REGULER");
      expect(exportedFundingNames).toContain("BOSP KINERJA");
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 20_000);

  it("registers single asset with sequential code and logs audit", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      const createRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Laptop ASUS Vivobook",
        brand: "ASUS",
        location: "Ruang Guru",
        funding_source: "BOS",
        budget_year: 2026,
        acquisition_date: "2026-02-15",
        price: 8500000,
        condition: "BAIK",
        notes: "Pengadaan BOS reguler tahap 1",
      }));

      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as any;
      expect(created.asset_code).toBe("SD-IT-0001");
      expect(created.school_unit_name).toBe("SD Edelweiss");
      expect(created.item_name).toBe("Laptop ASUS Vivobook");
      expect(created.status).toBe("ACTIVE");

      // Register second asset in same category -> sequence increments
      const createRes2 = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Proyektor Epson",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(createRes2.status).toBe(201);
      const created2 = (await createRes2.json()) as any;
      expect(created2.asset_code).toBe("SD-IT-0002");

      // Register asset in different category -> sequence starts at 1
      const createRes3 = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "FRN",
        item_name: "Meja Guru Kayu Jati",
        funding_source: "YAYASAN",
        budget_year: 2026,
      }));
      expect(createRes3.status).toBe(201);
      const created3 = (await createRes3.json()) as any;
      expect(created3.asset_code).toBe("SD-FRN-0001");

      // Different school unit -> sequence independent
      const createRes4 = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 2,
        category: "IT",
        item_name: "PC All-in-One SMP",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(createRes4.status).toBe(201);
      const created4 = (await createRes4.json()) as any;
      expect(created4.asset_code).toBe("SMP-IT-0001");

      // Inactive school unit rejected
      const createRes5 = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 3,
        category: "IT",
        item_name: "PC",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(createRes5.status).toBe(400);

      const unknownOwnerRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 999,
        category: "IT",
        item_name: "Unknown unit",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(unknownOwnerRes.status).toBe(400);

      const invalidBatchOwnerRes = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 999,
        category: "IT",
        item_name: "Unknown unit batch",
        quantity: 1,
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(invalidBatchOwnerRes.status).toBe(400);

      const inactiveBatchOwnerRes = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 3,
        category: "IT",
        item_name: "Inactive unit batch",
        quantity: 1,
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(inactiveBatchOwnerRes.status).toBe(400);

      database.client.run("UPDATE school_units SET status='INACTIVE' WHERE id=1");
      const historicalAssetsRes = await app.handle(request("GET", "/api/inventory/assets?school_unit_id=1", cookie));
      const historicalAssets = await historicalAssetsRes.json() as { items: Array<{ id: string; school_unit_name: string }> };
      expect(historicalAssetsRes.status).toBe(200);
      expect(historicalAssets.items.some((asset) => asset.id === created.id && asset.school_unit_name === "SD Edelweiss")).toBe(true);

      // Audit logged in operations_audit_events
      const audits = database.client.query("SELECT * FROM operations_audit_events WHERE entity_type = 'INVENTORY_ASSET'").all();
      expect(audits.length).toBeGreaterThanOrEqual(4);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("handles batch registration with atomic sequence allocation", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      const batchRes = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 1,
        category: "FRN",
        item_name: "Kursi Siswa Standar",
        quantity: 5,
        brand: "Informa",
        location: "Kelas 1A",
        funding_source: "BOS",
        budget_year: 2026,
        price_per_unit: 250000,
      }));

      expect(batchRes.status).toBe(201);
      const batchData = (await batchRes.json()) as any;
      expect(batchData.created_count).toBe(5);
      expect(batchData.items.map((i: any) => i.asset_code)).toEqual([
        "SD-FRN-0001",
        "SD-FRN-0002",
        "SD-FRN-0003",
        "SD-FRN-0004",
        "SD-FRN-0005",
      ]);

      // Next single creation picks up next sequence
      const singleRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "FRN",
        item_name: "Kursi Siswa Tambahan",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(singleRes.status).toBe(201);
      const singleData = (await singleRes.json()) as any;
      expect(singleData.asset_code).toBe("SD-FRN-0006");
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("queries and filters assets with pagination and search", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      // Register sample items
      await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Laptop Lenovo ThinkPad",
        brand: "Lenovo",
        location: "Lab Komputer",
        funding_source: "BOS",
        budget_year: 2025,
      }));
      await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "ELK",
        item_name: "AC Panasonic 1 PK",
        brand: "Panasonic",
        location: "Ruang Guru",
        funding_source: "YAYASAN",
        budget_year: 2026,
      }));

      // Filter by category
      const itRes = await app.handle(request("GET", "/api/inventory/assets?category=IT", cookie));
      expect(itRes.status).toBe(200);
      const itData = (await itRes.json()) as any;
      expect(itData.total).toBe(1);
      expect(itData.items[0].item_name).toBe("Laptop Lenovo ThinkPad");

      // Search by brand
      const searchRes = await app.handle(request("GET", "/api/inventory/assets?search=panasonic", cookie));
      expect(searchRes.status).toBe(200);
      const searchData = (await searchRes.json()) as any;
      expect(searchData.total).toBe(1);
      expect(searchData.items[0].item_name).toBe("AC Panasonic 1 PK");
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("updates asset details and preserves immutable code and origin", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      const createRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Printer Canon",
        model: "Pixma G3010",
        serial_number: "SN-CANON-1234",
        arkas_account_code: "5.2.2.01.01",
        purchase_document_reference: "BAST-2026-001",
        funding_source: "BOS",
        budget_year: 2026,
        price: 2500000,
      }));
      const created = (await createRes.json()) as any;
      expect(created.model).toBe("Pixma G3010");
      expect(created.serial_number).toBe("SN-CANON-1234");
      expect(created.arkas_account_code).toBe("5.2.2.01.01");
      expect(created.purchase_document_reference).toBe("BAST-2026-001");
      expect(created.current_unit_id).toBe(1);

      // Perform update: modify location, condition, notes, category, current_unit_id (transfer), price
      const updateRes = await app.handle(request("PUT", `/api/inventory/assets/${created.id}`, cookie, {
        category: "OFF",
        current_unit_id: 2,
        location: "Tata Usaha SMP",
        condition: "RUSAK_RINGAN",
        price: 2600000,
        model: "Pixma G3020",
        serial_number: "SN-CANON-5678",
        notes: "Dipindahkan ke unit SMP, update serial number dan harga per invoice revisi",
      }));
      expect(updateRes.status).toBe(200);
      const updated = (await updateRes.json()) as any;
      expect(updated.category).toBe("OFF");
      expect(updated.current_unit_id).toBe(2);
      expect(updated.current_unit_name).toBe("SMP Edelweiss");
      expect(updated.school_unit_id).toBe(1); // Permanent origin preserved!
      expect(updated.school_unit_name).toBe("SD Edelweiss"); // Permanent origin preserved!
      expect(updated.location).toBe("Tata Usaha SMP");
      expect(updated.condition).toBe("RUSAK_RINGAN");
      expect(updated.price).toBe(2600000);
      expect(updated.model).toBe("Pixma G3020");
      expect(updated.serial_number).toBe("SN-CANON-5678");
      expect(updated.notes).toContain("Dipindahkan ke unit SMP");
      expect(updated.asset_code).toBe("SD-IT-0001"); // Permanent code preserved!

      // Audit logged in operations_audit_events
      const audits = database.client.query("SELECT * FROM operations_audit_events WHERE entity_reference = ?").all(created.id);
      expect(audits.some((a: any) => a.operation === "UPDATE_ASSET")).toBe(true);

      // Verify DB immutability triggers directly
      expect(() => database.client.run("UPDATE inventory_assets SET asset_code = 'SMP-OFF-9999' WHERE id = ?", [created.id]))
        .toThrow("INVENTORY_ASSETS_IMMUTABLE_CODE_AND_ORIGIN");
      expect(() => database.client.run("UPDATE inventory_assets SET school_unit_id = 2 WHERE id = ?", [created.id]))
        .toThrow("INVENTORY_ASSETS_IMMUTABLE_CODE_AND_ORIGIN");
      expect(() => database.client.run("DELETE FROM inventory_assets WHERE id = ?", [created.id]))
        .toThrow("INVENTORY_ASSETS_IMMUTABLE_NO_DELETE");
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("calculates summary statistics accurately across units and categories", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      // Register asset 1: SD, IT, Baik, 8500000
      await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Laptop 1",
        price: 8500000,
        condition: "BAIK",
        funding_source: "BOS",
        budget_year: 2026,
      }));

      // Register asset 2: SD, FRN, Rusak Ringan, 1500000
      const a2Res = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "FRN",
        item_name: "Meja Guru",
        price: 1500000,
        condition: "RUSAK_RINGAN",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const a2 = (await a2Res.json()) as any;

      // Register asset 3: SMP, ELK, Baik, 500000, retired
      const a3Res = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 2,
        category: "ELK",
        item_name: "Kipas Rusak",
        price: 500000,
        condition: "RUSAK_BERAT",
        funding_source: "KOMITE",
        budget_year: 2025,
      }));
      const a3 = (await a3Res.json()) as any;
      await app.handle(request("POST", `/api/inventory/assets/${a3.id}/retire`, cookie, {
        retired_reason: "Rusak total",
      }));

      // Fetch summary
      const sumRes = await app.handle(request("GET", "/api/inventory/summary", cookie));
      expect(sumRes.status).toBe(200);
      const summary = (await sumRes.json()) as any;

      expect(summary.total_assets).toBe(3);
      expect(summary.active_count).toBe(2);
      expect(summary.retired_count).toBe(1);
      expect(summary.total_value).toBe(10500000);
      expect(summary.by_condition.baik).toBe(1);
      expect(summary.by_condition.rusak_ringan).toBe(1);
      expect(summary.by_condition.rusak_berat).toBe(1);
      expect(summary.by_category.find((c: any) => c.category === "IT")?.count).toBe(1);
      expect(summary.by_category.find((c: any) => c.category === "FRN")?.count).toBe(1);
      expect(summary.by_category.find((c: any) => c.category === "ELK")?.count).toBe(1);
      expect(summary.by_unit.find((u: any) => u.unit_id === 1)?.count).toBe(2);
      expect(summary.by_unit.find((u: any) => u.unit_id === 2)?.count).toBe(1);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("retires an asset with reason and timestamp and forbids further modification", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      const createRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "ELK",
        item_name: "Kipas Angin Dinding",
        funding_source: "KOMITE",
        budget_year: 2024,
      }));
      const created = (await createRes.json()) as any;

      const retireRes = await app.handle(request("POST", `/api/inventory/assets/${created.id}/retire`, cookie, {
        retired_reason: "Motor terbakar, biaya perbaikan melebihi nilai ekonomis",
      }));
      expect(retireRes.status).toBe(200);
      const retired = (await retireRes.json()) as any;
      expect(retired.status).toBe("RETIRED");
      expect(retired.retired_reason).toBe("Motor terbakar, biaya perbaikan melebihi nilai ekonomis");
      expect(retired.retired_at).toBeTruthy();

      // Subsequent update on retired asset is rejected
      const updateRes = await app.handle(request("PUT", `/api/inventory/assets/${created.id}`, cookie, {
        location: "Gudang",
      }));
      expect(updateRes.status).toBe(400);

      // Re-retire is rejected
      const doubleRetireRes = await app.handle(request("POST", `/api/inventory/assets/${created.id}/retire`, cookie, {
        retired_reason: "Duplicate retire",
      }));
      expect(doubleRetireRes.status).toBe(400);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("exports filtered assets to Excel (.xlsx)", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Router Mikrotik",
        funding_source: "BOS",
        budget_year: 2026,
      }));

      const exportRes = await app.handle(request("GET", "/api/inventory/export/xlsx", cookie));
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get("content-type")).toContain("spreadsheetml");
      const bytes = await exportRes.arrayBuffer();
      expect(bytes.byteLength).toBeGreaterThan(1000);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("exports the requested current-unit slice as a safe, filterable XLSX workbook", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const included = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        current_unit_id: 2,
        category: "IT",
        item_name: '=HYPERLINK("https://example.invalid","Open")',
        funding_source: "BOS",
        budget_year: 2026,
        price: 1250000,
        acquisition_date: "2026-03-04",
      }));
      expect(included.status).toBe(201);
      await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        current_unit_id: 1,
        category: "IT",
        item_name: "Other unit asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));

      const exportRes = await app.handle(request("GET", "/api/inventory/export/xlsx?current_unit_id=2", cookie));
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get("content-disposition")).toMatch(/^attachment; filename="inventaris-aset-\d{8}\.xlsx"$/);
      expect(exportRes.headers.get("cache-control")).toBe("no-store");
      const workbook = await loadXlsxWorkbook(await exportRes.arrayBuffer());
      const sheet = workbook.getWorksheet("Buku Inventaris")!;
      expect(sheet.rowCount).toBe(2);
      expect(sheet.autoFilter).toBeTruthy();
      expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
      expect(sheet.getCell("C2").value).toBe("'=HYPERLINK(\"https://example.invalid\",\"Open\")");
      expect(sheet.getCell("C2").formula).toBeUndefined();
      expect(sheet.getCell("G2").value).toBeNull();
      expect(sheet.getCell("P2").value).toBe(1250000);
      expect(sheet.getCell("P2").numFmt).toBe("#,##0");
      expect(sheet.getCell("O2").value).toBeInstanceOf(Date);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("provides an authorized import template and previews then commits assets atomically", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const staffCookie = await login(app, "staff");

      const unauthenticatedTemplate = await app.handle(request("GET", "/api/inventory/import/template.xlsx"));
      expect(unauthenticatedTemplate.status).toBe(401);
      expect((await app.handle(request("GET", "/api/inventory/import/template.xlsx", staffCookie))).status).toBe(403);

      const templateResponse = await app.handle(request("GET", "/api/inventory/import/template.xlsx", adminCookie));
      expect(templateResponse.status).toBe(200);
      expect(templateResponse.headers.get("content-type")).toContain("spreadsheetml");
      const template = await loadXlsxWorkbook(await templateResponse.arrayBuffer());
      const dataSheet = template.getWorksheet("Data Aset")!;
      expect(dataSheet.getRow(1).values).toEqual([undefined, ...INVENTORY_IMPORT_HEADERS]);
      expect(dataSheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
      expect(dataSheet.getCell("A2").dataValidation).toMatchObject({ type: "list", formulae: ["=ActiveSchoolUnitIds"] });
      expect(template.getWorksheet("Referensi")).toBeDefined();
      expect(template.getWorksheet("Panduan")).toBeDefined();

      const file = await createInventoryImportFile([[
        1, 3, "IT", "Laptop Import", "Lenovo", "ThinkPad", "000123", "Ruang Lab", "BOS", 2026,
        "5.1.02.01", "INV-IMPORT-01", "2026-03-04", 1250000, "BAIK", "Batch synthetic",
      ]]);
      const staffPreview = await app.handle(uploadRequest("/api/inventory/import/preview", staffCookie, file));
      expect(staffPreview.status).toBe(403);
      const unauthenticatedPreview = await app.handle(uploadRequest("/api/inventory/import/preview", undefined, file));
      expect(unauthenticatedPreview.status).toBe(401);

      const previewResponse = await app.handle(uploadRequest("/api/inventory/import/preview", adminCookie, file));
      expect(previewResponse.status).toBe(200);
      const preview = await previewResponse.json() as {
        file_sha256: string;
        total_rows: number;
        valid_rows: number;
        invalid_rows: number;
        can_commit: boolean;
        issues: unknown[];
      };
      expect(preview).toMatchObject({ total_rows: 1, valid_rows: 1, invalid_rows: 0, can_commit: true, issues: [] });
      expect(preview.file_sha256).toMatch(/^[a-f0-9]{64}$/);

      const commitResponse = await app.handle(uploadRequest(
        "/api/inventory/import/commit",
        adminCookie,
        file,
        { file_sha256: preview.file_sha256 },
      ));
      expect(commitResponse.status).toBe(201);
      const committed = await commitResponse.json() as { created_count: number; asset_codes: string[]; idempotent_replay: boolean };
      expect(committed).toEqual({ created_count: 1, asset_codes: ["SD-IT-0001"], idempotent_replay: false });
      expect(database.client.query("SELECT school_unit_id,current_unit_id,item_name,serial_number,price,acquisition_date FROM inventory_assets WHERE asset_code = 'SD-IT-0001'").get()).toEqual({
        school_unit_id: 1,
        current_unit_id: 3,
        item_name: "Laptop Import",
        serial_number: "000123",
        price: 1250000,
        acquisition_date: "2026-03-04",
      });

      const replayResponse = await app.handle(uploadRequest(
        "/api/inventory/import/commit",
        adminCookie,
        file,
        { file_sha256: preview.file_sha256 },
      ));
      expect(replayResponse.status).toBe(200);
      expect(await replayResponse.json()).toEqual({ created_count: 1, asset_codes: ["SD-IT-0001"], idempotent_replay: true });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 1 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("blocks the whole import when any row is invalid or the preview file changes", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const mixedFile = await createInventoryImportFile([
        [1, null, "IT", "Valid synthetic asset", null, null, null, null, "BOS", 2026, null, null, null, 100, "BAIK", null],
        [3, null, "UNKNOWN", "Invalid synthetic asset", null, null, null, null, "BOS", 2026, null, null, null, -1, "BROKEN", null],
      ]);
      const previewResponse = await app.handle(uploadRequest("/api/inventory/import/preview", cookie, mixedFile));
      expect(previewResponse.status).toBe(200);
      const preview = await previewResponse.json() as { file_sha256: string; total_rows: number; valid_rows: number; invalid_rows: number; can_commit: boolean; issues: Array<{ row_number: number; errors: unknown[] }> };
      expect(preview).toMatchObject({ total_rows: 2, valid_rows: 1, invalid_rows: 1, can_commit: false });
      expect(preview.issues).toHaveLength(1);
      expect(preview.issues[0]?.row_number).toBe(3);

      const invalidCommit = await app.handle(uploadRequest(
        "/api/inventory/import/commit",
        cookie,
        mixedFile,
        { file_sha256: preview.file_sha256 },
      ));
      expect(invalidCommit.status).toBe(422);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 0 });

      const validFile = await createInventoryImportFile([
        [1, null, "IT", "Valid asset", null, null, null, null, "BOS", 2026, null, null, null, 100, "BAIK", null],
      ]);
      const validPreview = await app.handle(uploadRequest("/api/inventory/import/preview", cookie, validFile));
      const validToken = (await validPreview.json() as { file_sha256: string }).file_sha256;
      const alteredFile = await createInventoryImportFile([
        [1, null, "IT", "Changed asset", null, null, null, null, "BOS", 2026, null, null, null, 100, "BAIK", null],
      ]);
      const mismatch = await app.handle(uploadRequest(
        "/api/inventory/import/commit",
        cookie,
        alteredFile,
        { file_sha256: validToken },
      ));
      expect(mismatch.status).toBe(409);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rolls back imported assets when the import audit record cannot be written", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const file = await createInventoryImportFile([[
        1, null, "IT", "Audit rollback asset", null, null, null, null, "BOS", 2026, null, null, null, 100, "BAIK", null,
      ]]);
      const previewResponse = await app.handle(uploadRequest("/api/inventory/import/preview", cookie, file));
      const preview = await previewResponse.json() as { file_sha256: string };
      database.client.run(`CREATE TRIGGER fail_inventory_import_audit
        BEFORE INSERT ON operations_audit_events
        WHEN NEW.operation = 'IMPORT_INVENTORY_XLSX'
        BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END`);

      const failed = await app.handle(uploadRequest(
        "/api/inventory/import/commit",
        cookie,
        file,
        { file_sha256: preview.file_sha256 },
      ));
      expect(failed.status).toBe(500);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_asset_sequences").get()).toEqual({ count: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_prefix_sequences").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("generates label preview and precision print PDF for No. 103 and No. 107", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      const c1: any = await (await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Laptop Lab 01",
        funding_source: "BOS",
        budget_year: 2026,
      }))).json();
      const c2: any = await (await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Laptop Lab 02",
        funding_source: "BOS",
        budget_year: 2026,
      }))).json();

      // Test Preview for No. 103 with starting_index = 2
      const previewRes = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [c1.id, c2.id],
        template_id: "103",
        starting_index: 2,
      }));
      expect(previewRes.status).toBe(200);
      const previewData = (await previewRes.json()) as any;
      expect(previewData.template.id).toBe("103");
      expect(previewData.total_assets).toBe(2);
      expect(previewData.starting_index).toBe(2);
      expect(previewData.items[0].slot_index).toBe(2);
      expect(previewData.items[1].slot_index).toBe(3);

      // Test PDF generation for No. 103 (with calibration offsets & monochrome)
      const pdfRes103 = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [c1.id, c2.id],
        template_id: "103",
        starting_index: 2,
        offset_x_mm: 1.5,
        offset_y_mm: -0.5,
        monochrome: false,
      }));
      expect(pdfRes103.status).toBe(200);
      expect(pdfRes103.headers.get("content-type")).toBe("application/pdf");
      const pdfBytes103 = await pdfRes103.arrayBuffer();
      expect(pdfBytes103.byteLength).toBeGreaterThan(1000);

      // Verify PDF validity with pdf-lib
      const doc103 = await PDFDocument.load(pdfBytes103);
      expect(doc103.getPageCount()).toBe(1);
      const page103 = doc103.getPage(0);
      // Dimensions in points: ~609.84 x ~841.69
      expect(Math.round(page103.getWidth())).toBe(610);
      expect(Math.round(page103.getHeight())).toBe(842);

      // Test PDF generation for No. 107 (Landscape 296.93 x 254.00 mm)
      const pdfRes107 = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [c1.id, c2.id],
        template_id: "107",
        starting_index: 0,
        monochrome: true,
      }));
      expect(pdfRes107.status).toBe(200);
      const pdfBytes107 = await pdfRes107.arrayBuffer();
      const doc107 = await PDFDocument.load(pdfBytes107);
      expect(doc107.getPageCount()).toBe(1);
      const page107 = doc107.getPage(0);
      // Landscape 841.68 x 720.00 pt
      expect(Math.round(page107.getWidth())).toBe(842);
      expect(Math.round(page107.getHeight())).toBe(720);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("records bounded PDF generations, physical confirmations, and replacement labels atomically", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const createAsset = async (name: string) => {
        const response = await app.handle(request("POST", "/api/inventory/assets", cookie, {
          school_unit_id: 1,
          category: "IT",
          item_name: name,
          funding_source: "BOS",
          budget_year: 2026,
          price: 1250000,
        }));
        expect(response.status).toBe(201);
        return await response.json() as { id: string; asset_code: string };
      };
      const first = await createAsset("Synthetic print history asset");
      const second = await createAsset("Synthetic unrelated replacement asset");
      const baseRequest = { asset_ids: [first.id, first.id], template_id: "103" };
      const assetStateBefore = database.client.query(
        "SELECT id, asset_code, price, budget_year FROM inventory_assets WHERE id IN (?, ?) ORDER BY id",
      ).all(first.id, second.id);

      expect((await app.handle(request("GET", "/api/inventory/labels/history"))).status).toBe(401);
      const missingPreflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [first.id, "missing-asset"],
        template_id: "103",
      }));
      expect(missingPreflight.status).toBe(200);
      expect(await missingPreflight.json()).toMatchObject({
        total_assets: 1,
        fits: false,
        missing_asset_ids: ["missing-asset"],
      });
      const emptyPreflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: ["missing-asset"],
        template_id: "103",
      }));
      expect(emptyPreflight.status).toBe(200);
      expect(await emptyPreflight.json()).toMatchObject({
        total_assets: 0,
        fits: false,
        missing_asset_ids: ["missing-asset"],
        items: [],
        pages: [{ page_number: 1, labels_on_page: 0, labels: [] }],
      });
      const emptyPdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: ["missing-asset"],
        template_id: "103",
      }));
      expect(emptyPdf.status).toBe(422);
      expect(await emptyPdf.json()).toMatchObject({ missing_asset_ids: ["missing-asset"] });

      const generated = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, baseRequest));
      expect(generated.status).toBe(200);
      expect(generated.headers.get("x-inventory-label-generation-id")).toBeTruthy();
      const sourceId = generated.headers.get("x-inventory-label-generation-id")!;
      const generatedBytes = await generated.arrayBuffer();
      expect(generatedBytes.byteLength).toBeGreaterThan(0);
      const repeatedRequest = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, baseRequest));
      expect(repeatedRequest.status).toBe(200);
      expect(repeatedRequest.headers.get("x-inventory-label-generation-id")).not.toBe(sourceId);
      const mixedIdsPdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: ["missing-asset", first.id],
        template_id: "103",
      }));
      expect(mixedIdsPdf.status).toBe(422);
      expect(await mixedIdsPdf.json()).toMatchObject({ missing_asset_ids: ["missing-asset"] });

      const historyResponse = await app.handle(request("GET", "/api/inventory/labels/history", cookie));
      expect(historyResponse.status).toBe(200);
      const history = await historyResponse.json() as any;
      expect(history.items).toHaveLength(2);
      expect(history.items.find((item: any) => item.id === sourceId)).toMatchObject({
        id: sourceId,
        generation_kind: "ORIGINAL",
        asset_manifest: [
          { id: first.id, asset_code: first.asset_code },
          { id: first.id, asset_code: first.asset_code },
        ],
        physical_print_confirmed_at: null,
        physical_print_confirmed_by: null,
        output_bytes: generatedBytes.byteLength,
      });
      expect(history.items[0].output_sha256).toMatch(/^[a-f0-9]{64}$/);

      const confirmPath = `/api/inventory/labels/history/${sourceId}/confirm-print`;
      database.client.run(`CREATE TRIGGER fail_inventory_label_confirmation_audit BEFORE INSERT ON operations_audit_events
        WHEN NEW.operation = 'CONFIRM_INVENTORY_LABEL_PHYSICAL_PRINT'
        BEGIN SELECT RAISE(ABORT, 'synthetic confirmation audit failure'); END`);
      const failedConfirmation = await app.handle(request("POST", confirmPath, cookie));
      expect(failedConfirmation.status).toBe(500);
      expect((database.client.query(
        "SELECT physical_print_confirmed_at, physical_print_confirmed_by FROM inventory_label_generations WHERE id = ?",
      ).get(sourceId) as any)).toEqual({ physical_print_confirmed_at: null, physical_print_confirmed_by: null });
      database.client.run("DROP TRIGGER fail_inventory_label_confirmation_audit");

      const [firstConfirmation, concurrentConfirmation] = await Promise.all([
        app.handle(request("POST", confirmPath, cookie)),
        app.handle(request("POST", confirmPath, cookie)),
      ]);
      expect(firstConfirmation.status).toBe(200);
      expect(concurrentConfirmation.status).toBe(200);
      const confirmed = await firstConfirmation.json() as any;
      expect(await concurrentConfirmation.json()).toMatchObject({
        physical_print_confirmed_at: confirmed.physical_print_confirmed_at,
        physical_print_confirmed_by: "golden-admin",
      });
      expect(confirmed.physical_print_confirmed_at).toBeTruthy();
      expect(confirmed.physical_print_confirmed_by).toBe("golden-admin");
      const confirmationAuditCount = (database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE operation = 'CONFIRM_INVENTORY_LABEL_PHYSICAL_PRINT' AND entity_reference = ?",
      ).get(sourceId) as { count: number }).count;
      const repeatedConfirmation = await app.handle(request("POST", confirmPath, cookie));
      expect(repeatedConfirmation.status).toBe(200);
      expect(await repeatedConfirmation.json()).toMatchObject({ physical_print_confirmed_at: confirmed.physical_print_confirmed_at });
      expect((database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE operation = 'CONFIRM_INVENTORY_LABEL_PHYSICAL_PRINT' AND entity_reference = ?",
      ).get(sourceId) as { count: number }).count).toBe(confirmationAuditCount);
      expect(confirmationAuditCount).toBe(1);

      const historyCountBeforeInvalidReplacement = (database.client.query(
        "SELECT COUNT(*) AS count FROM inventory_label_generations",
      ).get() as { count: number }).count;
      const blankReasonReplacement = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [first.id],
        template_id: "103",
        replacement: { generation_id: sourceId, reason: "   " },
      }));
      expect(blankReasonReplacement.status).toBe(400);
      expect((database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get() as { count: number }).count)
        .toBe(historyCountBeforeInvalidReplacement);

      const unrelatedReplacement = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [second.id],
        template_id: "103",
        replacement: { generation_id: sourceId, reason: "Aset tidak termasuk dalam label sumber" },
      }));
      expect(unrelatedReplacement.status).toBe(409);

      const replacement = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [first.id],
        template_id: "103",
        replacement: { generation_id: sourceId, reason: "Label rusak saat pemasangan" },
      }));
      expect(replacement.status).toBe(200);
      const replacementId = replacement.headers.get("x-inventory-label-generation-id")!;
      expect(replacementId).not.toBe(sourceId);
      const replacementRecord = await (await app.handle(request("GET", "/api/inventory/labels/history", cookie))).json() as any;
      expect(replacementRecord.items[0]).toMatchObject({
        id: replacementId,
        generation_kind: "REPLACEMENT",
        replacement_of_id: sourceId,
        replacement_reason: "Label rusak saat pemasangan",
        asset_manifest: [{ id: first.id, asset_code: first.asset_code }],
      });

      expect(database.client.query(
        "SELECT id, asset_code, price, budget_year FROM inventory_assets WHERE id IN (?, ?) ORDER BY id",
      ).all(first.id, second.id)).toEqual(assetStateBefore);
      const idsBeforeFailedPersistence = database.client.query("SELECT id FROM inventory_label_generations ORDER BY id").all();
      const activatedV2 = await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      expect(activatedV2.status).toBe(200);
      const failedGenerationRequest = { asset_ids: [first.id], template_id: "103" };
      const failedGenerationPreflight = await app.handle(request(
        "POST", "/api/inventory/labels/preview", cookie, failedGenerationRequest,
      ));
      expect(failedGenerationPreflight.status).toBe(200);
      const failedGenerationToken = (await failedGenerationPreflight.json() as { preview_token?: string }).preview_token;
      expect(typeof failedGenerationToken).toBe("string");
      database.client.run(`CREATE TRIGGER fail_inventory_label_audit BEFORE INSERT ON operations_audit_events
        WHEN NEW.operation = 'GENERATE_INVENTORY_LABEL_PDF'
        BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END`);
      const failed = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...failedGenerationRequest,
        preview_token: failedGenerationToken,
      }));
      expect(failed.status).toBe(500);
      expect(failed.headers.get("content-type")).not.toContain("application/pdf");
      expect(await failed.json()).toMatchObject({ detail: "The generated PDF could not be recorded securely; no PDF was returned." });
      database.client.run("DROP TRIGGER fail_inventory_label_audit");
      expect(database.client.query("SELECT id FROM inventory_label_generations ORDER BY id").all()).toEqual(idsBeforeFailedPersistence);
      expect(database.client.query(
        "SELECT id, asset_code, price, budget_year FROM inventory_assets WHERE id IN (?, ?) ORDER BY id",
      ).all(first.id, second.id)).toEqual(assetStateBefore);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("bounds generation history while retaining mandatory audit evidence", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic bounded history asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      const initial = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [asset.id], template_id: "103",
      }));
      expect(initial.status).toBe(200);
      const oldestId = initial.headers.get("x-inventory-label-generation-id")!;
      database.client.run("UPDATE inventory_label_generations SET generated_at = '2099-01-01T00:00:00.000Z' WHERE id = ?", [oldestId]);
      for (let index = 0; index < 499; index++) {
        database.client.run(
          `INSERT INTO inventory_label_generations
            (id, actor_id, actor_role, generated_at, template_id, layout_version, generation_kind,
             asset_manifest_json, starting_index, page_count, monochrome, cutting_guides,
             offset_x_mm, offset_y_mm, output_bytes, output_sha256)
           VALUES (?, 'golden-admin', 'admin', ?, '103', 'institutional-v1', 'ORIGINAL',
             ?, 0, 1, 0, 0, 0, 0, 1, ?)`,
          [`synthetic-history-${String(index).padStart(3, "0")}`, `2099-01-01T00:00:${String(index % 60).padStart(2, "0")}.${String(index).padStart(3, "0")}Z`, JSON.stringify([[asset.id, "SD-IT-0001"]]), "b".repeat(64)],
        );
      }
      expect((database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get() as { count: number }).count).toBe(500);
      const auditCountBefore = (database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION' AND entity_reference = ?",
      ).get(oldestId) as { count: number }).count;

      const [next, concurrentRetry, rejected] = await Promise.all([
        app.handle(request("POST", "/api/inventory/labels/pdf", cookie, { asset_ids: [asset.id], template_id: "103" })),
        app.handle(request("POST", "/api/inventory/labels/pdf", cookie, { asset_ids: [asset.id], template_id: "103" })),
        app.handle(request("POST", "/api/inventory/labels/pdf", cookie, { asset_ids: [asset.id], template_id: "103" })),
      ]);
      expect(next.status).toBe(200);
      expect(concurrentRetry.status).toBe(200);
      expect(rejected.status).toBe(429);
      expect(rejected.headers.get("retry-after")).toBe("1");
      expect(next.headers.get("x-inventory-label-generation-id")).not.toBe(concurrentRetry.headers.get("x-inventory-label-generation-id"));
      expect((database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get() as { count: number }).count).toBe(500);
      expect(database.client.query("SELECT id FROM inventory_label_generations WHERE id = ?").get(oldestId)).toBeNull();
      const responseHistory = await app.handle(request("GET", "/api/inventory/labels/history", cookie));
      const firstPage = await responseHistory.json() as any;
      expect(firstPage.items).toHaveLength(20);
      expect(firstPage.next_cursor).toBeTruthy();
      expect(new Set(firstPage.items.slice(0, 2).map((entry: any) => entry.id))).toEqual(new Set([
        concurrentRetry.headers.get("x-inventory-label-generation-id"),
        next.headers.get("x-inventory-label-generation-id"),
      ]));
      let cursor = firstPage.next_cursor as string | null;
      let pagedItems = [...firstPage.items];
      let pageCount = 1;
      while (cursor) {
        const nextPageResponse = await app.handle(request("GET", `/api/inventory/labels/history?cursor=${encodeURIComponent(cursor)}`, cookie));
        expect(nextPageResponse.status).toBe(200);
        const nextPage = await nextPageResponse.json() as any;
        pagedItems.push(...nextPage.items);
        cursor = nextPage.next_cursor;
        pageCount += 1;
      }
      expect(pageCount).toBe(25);
      expect(pagedItems).toHaveLength(500);
      expect(new Set(pagedItems.map((entry: any) => entry.id)).size).toBe(500);
      expect((database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION' AND entity_reference = ?",
      ).get(oldestId) as { count: number }).count).toBe(auditCountBefore);
      expect(auditCountBefore).toBe(1);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("records valid administrator usernames up to the authentication limit", async () => {
    const { root, database, app } = setup();
    try {
      const username = "i".repeat(129);
      const password = "long-actor-pass-1";
      database.client.run(
        "INSERT INTO users (username,password_hash,role,is_active) VALUES (?,?,?,1)",
        [username, testPasswordHash(password), "admin"],
      );
      const cookie = await loginAs(app, username, password);
      const created = await app.handle(request("POST", "/api/inventory/assets", await login(app, "admin"), {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic long actor label asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string };
      const generated = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [asset.id],
        template_id: "103",
      }));
      expect(generated.status).toBe(200);
      const history = await (await app.handle(request("GET", "/api/inventory/labels/history", cookie))).json() as any;
      expect(history.items[0].actor_id).toBe(username);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns a field-specific fit diagnostic for text beyond the safe rendering bound", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const itemName = "A".repeat(INVENTORY_LABEL_MAX_TEXT_CODE_POINTS + 1);
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: itemName,
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string; item_name: string };
      expect(asset.item_name).toBe(itemName);

      const preview = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [asset.id],
        template_id: "103",
      }));
      expect(preview.status).toBe(422);
      expect(await preview.json()).toMatchObject({
        diagnostics: [{ field: "item_name", template_id: "103", code: "TEXT_DOES_NOT_FIT" }],
      });

      const pdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [asset.id],
        template_id: "103",
      }));
      expect(pdf.status).toBe(422);
      expect(pdf.headers.get("content-type")).not.toContain("application/pdf");
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("checks only displayed fields and rejects embedded NUL before loading label text", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Laptop",
        brand: "B".repeat(INVENTORY_LABEL_MAX_TEXT_CODE_POINTS + 1),
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string };

      const compact = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [asset.id],
        template_id: "107",
      }));
      expect(compact.status).toBe(200);
      expect(await compact.json()).toMatchObject({ fits: true });

      const standard = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [asset.id],
        template_id: "103",
      }));
      expect(standard.status).toBe(422);
      expect(await standard.json()).toMatchObject({
        diagnostics: [{ field: "brand", template_id: "103", code: "TEXT_DOES_NOT_FIT" }],
      });

      const nulItemName = `NUL guarded${String.fromCharCode(0)}${"x".repeat(100_000)}`;
      database.client.run("UPDATE inventory_assets SET brand = NULL, item_name = ? WHERE id = ?", [nulItemName, asset.id]);
      const nulPreview = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [asset.id],
        template_id: "103",
      }));
      expect(nulPreview.status).toBe(422);
      expect(await nulPreview.json()).toMatchObject({
        diagnostics: [{ field: "item_name", template_id: "103", code: "UNSUPPORTED_GLYPH" }],
      });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reproduces the asset-name truncation through registration and the PDF endpoint", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const itemName = "Laptop Laboratorium Fisika Kelas Delapan";
      const createdResponse = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: itemName,
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(createdResponse.status).toBe(201);
      const asset = await createdResponse.json() as { id: string; item_name: string };
      expect(asset.item_name).toBe(itemName);

      const preflightResponse = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [asset.id, asset.id],
        template_id: "103",
        starting_index: 2,
        offset_x_mm: 1.5,
        offset_y_mm: -0.5,
      }));
      expect(preflightResponse.status).toBe(200);
      const preflight = await preflightResponse.json() as any;
      expect(preflight.fits).toBe(true);
      expect(preflight.diagnostics).toEqual([]);
      expect(preflight.total_assets).toBe(2);
      expect(preflight.items.map((item: any) => item.asset_code)).toEqual(["SD-IT-0001", "SD-IT-0001"]);

      const pdfResponse = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [asset.id, asset.id],
        template_id: "103",
        starting_index: 2,
        offset_x_mm: 1.5,
        offset_y_mm: -0.5,
      }));
      expect(pdfResponse.status).toBe(200);
      const renderedText = await extractPdfText(new Uint8Array(await pdfResponse.arrayBuffer()));
      expect(renderedText).toContain(itemName);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("measures complete content for all four presets with optional logo, mono, calibration, and partial sheets", async () => {
    const templateIds = ["103", "107", "a4-standard", "a4-compact"];
    for (const templateId of templateIds) {
      const template = getLabelTemplate(templateId)!;
      const options = {
        templateId,
        startingIndex: Math.min(2, template.slotsPerPage - 1),
        offsetXmm: template.defaultOffsetXMm + 0.25,
        offsetYmm: template.defaultOffsetYMm - 0.25,
        monochrome: true,
        cuttingGuides: true,
        branding: { institutionName: "Yayasan Edelweiss" },
      };
      const result = await preflightAssetLabels([LABEL_ASSET_FIXTURE], options);
      expect(result.fits, `${templateId}: ${JSON.stringify(result.diagnostics)}`).toBe(true);
      expect(result.pages[0]?.startSlot).toBe(options.startingIndex);
      expect(result.layouts).toHaveLength(1);
      const layout = result.layouts[0]!;
      expect(layout.slot.index).toBe(options.startingIndex);
      expect(layout.labelBounds.x).toBeCloseTo((layout.slot.xMm + options.offsetXmm) * (72 / 25.4), 5);
      expect(layout.labelBounds.y).toBeCloseTo(
        (template.pageHeightMm - layout.slot.yTopMm - layout.slot.heightMm + options.offsetYmm) * (72 / 25.4),
        5,
      );
      expect(layout.textRuns.map((run) => run.text).join(" ")).toContain(LABEL_ASSET_FIXTURE.asset_code);
      expect(layout.textRuns.map((run) => run.text).join(" ")).toContain(LABEL_ASSET_FIXTURE.item_name);
      expect(layout.textRuns.map((run) => run.text).join(" ")).toContain("Yayasan Edelweiss");
      expect(layout.textRuns.map((run) => run.text).join(" ")).toContain("BOS (ARKAS)");
      expect(layout.textRuns.map((run) => run.text).join(" ")).toContain("2026");
      if (template.contentPreset === "standard") {
        expect(layout.textRuns.map((run) => run.text).join(" ")).toContain("ASUS");
      }
      expect(layout.textRuns.map((run) => run.text).join(" ")).toContain("Laboratorium Fisika");
      expect(layout.textRuns.every((run) => run.color.red === run.color.green && run.color.green === run.color.blue)).toBe(true);
      for (const run of layout.textRuns) {
        expect(run.x).toBeGreaterThanOrEqual(layout.contentBounds.x - 0.01);
        expect(run.y).toBeGreaterThanOrEqual(layout.contentBounds.y - 0.01);
        expect(run.x + run.width).toBeLessThanOrEqual(layout.contentBounds.x + layout.contentBounds.width + 0.01);
        expect(run.y + run.height).toBeLessThanOrEqual(layout.contentBounds.y + layout.contentBounds.height + 0.01);
      }

      const pdf = await generateAssetLabelsPdf([LABEL_ASSET_FIXTURE], options);
      const pdfDocument = await PDFDocument.load(pdf);
      expect(pdfDocument.getPageCount()).toBe(1);
      expect(pdfDocument.getPage(0)!.getWidth()).toBeCloseTo(template.pageWidthMm * (72 / 25.4), 5);
      expect(pdfDocument.getPage(0)!.getHeight()).toBeCloseTo(template.pageHeightMm * (72 / 25.4), 5);
      const rendered = await extractPdfText(pdf);
      expect(rendered).toContain(LABEL_ASSET_FIXTURE.item_name);
      expect(rendered).toContain(LABEL_ASSET_FIXTURE.asset_code);
      expect(rendered).toContain("BOS (ARKAS)");

      const squareLogo = syntheticLogoPng(32, 32);
      const logoFixtures = [SYNTHETIC_LOGO_WIDE_PNG, squareLogo, SYNTHETIC_LOGO_TALL_PNG];
      for (const logoBytes of logoFixtures) {
        const logoResult = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
          ...options,
          monochrome: false,
          branding: { ...options.branding, logo: { format: "png", bytes: logoBytes } },
        });
        expect(logoResult.fits, `${templateId} with logo: ${JSON.stringify(logoResult.diagnostics)}`).toBe(true);
        const logoLayout = logoResult.layouts[0]!;
        expect(logoLayout.logo).not.toBeNull();
        expect(logoLayout.textRuns.find((run) => run.field === "institution_name")!.x)
          .toBeGreaterThan(layout.textRuns.find((run) => run.field === "institution_name")!.x);
        expect(logoLayout.logo!.bounds.x + logoLayout.logo!.bounds.width).toBeLessThanOrEqual(
          logoLayout.textRuns.find((run) => run.field === "institution_name")!.x,
        );
        expect(logoLayout.textRuns.find((run) => run.field === "item_name")!.x)
          .toBeCloseTo(layout.textRuns.find((run) => run.field === "item_name")!.x, 5);
        const expectedRatio = logoBytes === SYNTHETIC_LOGO_WIDE_PNG ? 64 / 24 : logoBytes === SYNTHETIC_LOGO_TALL_PNG ? 24 / 48 : 1;
        expect(logoLayout.logo!.bounds.width / logoLayout.logo!.bounds.height).toBeCloseTo(expectedRatio, 5);
      }

      const jpegLogo = readFileSync(join(import.meta.dir, "fixtures", "school-logo.synthetic.jpg"));
      const jpegResult = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
        ...options,
        monochrome: false,
        branding: { ...options.branding, logo: { format: "jpg", bytes: jpegLogo } },
      });
      expect(jpegResult.fits).toBe(true);
      expect(jpegResult.layouts[0]!.logo).not.toBeNull();
      const logoPdf = await generateAssetLabelsPdf([LABEL_ASSET_FIXTURE], {
        ...options,
        monochrome: false,
        branding: { ...options.branding, logo: { format: "png", bytes: SYNTHETIC_LOGO_WIDE_PNG } },
      });
      expect(await extractPdfText(logoPdf)).toContain(LABEL_ASSET_FIXTURE.item_name);
      expect(await extractPdfText(logoPdf)).toContain("Yayasan Edelweiss");
    }

    const transparentLogo = syntheticLogoPng(64, 32, true);
    await expect(validateSchoolLogo(transparentLogo, "image/png")).resolves.toMatchObject({ width: 64, height: 32 });
    const transparentColorPdf = await generateAssetLabelsPdf([LABEL_ASSET_FIXTURE], {
      templateId: "103",
      branding: { institutionName: "Synthetic Institution", logo: { format: "png", bytes: transparentLogo } },
    });
    expect(Buffer.from(transparentColorPdf).toString("latin1")).toContain("/SMask");
    const transparentMonoPdf = await generateAssetLabelsPdf([LABEL_ASSET_FIXTURE], {
      templateId: "103",
      monochrome: true,
      branding: { institutionName: "Synthetic Institution", logo: { format: "png", bytes: transparentLogo } },
    });
    expect(Buffer.from(transparentMonoPdf).toString("latin1")).not.toContain("/SMask");
  });

  it("blocks unfit and unsupported mandatory text with actionable preset diagnostics", async () => {
    const unfit = await preflightAssetLabels([{
      ...LABEL_ASSET_FIXTURE,
      item_name: "Nama Aset Sangat Panjang ".repeat(120),
    }], { templateId: "107" });
    expect(unfit.fits).toBe(false);
    expect(unfit.diagnostics).toContainEqual(expect.objectContaining({
      asset_id: LABEL_ASSET_FIXTURE.id,
      asset_code: LABEL_ASSET_FIXTURE.asset_code,
      field: "item_name",
      template_id: "107",
      code: "TEXT_DOES_NOT_FIT",
      recommended_template_id: "103",
    }));
    await expect(generateAssetLabelsPdf([{
      ...LABEL_ASSET_FIXTURE,
      item_name: "Nama Aset Sangat Panjang ".repeat(120),
    }], { templateId: "107" })).rejects.toBeInstanceOf(LabelContentFitError);

    const unsupported = await preflightAssetLabels([{
      ...LABEL_ASSET_FIXTURE,
      item_name: "Laptop Laboratorium 🧪",
    }], { templateId: "103" });
    expect(unsupported.fits).toBe(false);
    expect(unsupported.diagnostics).toContainEqual(expect.objectContaining({
      field: "item_name",
      template_id: "103",
      code: "UNSUPPORTED_GLYPH",
    }));

    const unfitInstitution = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
      templateId: "107",
      branding: { institutionName: "Nama Institusi Sangat Panjang ".repeat(20) },
    });
    expect(unfitInstitution.diagnostics).toContainEqual(expect.objectContaining({
      field: "institution_name",
      template_id: "107",
      code: "TEXT_DOES_NOT_FIT",
    }));
    const unsupportedInstitution = await preflightAssetLabels([LABEL_ASSET_FIXTURE], {
      templateId: "103",
      branding: { institutionName: "Yayasan 🧪" },
    });
    expect(unsupportedInstitution.diagnostics).toContainEqual(expect.objectContaining({
      field: "institution_name",
      code: "UNSUPPORTED_GLYPH",
    }));
  });

  it("renders both BOSP identities with funding-specific accents on every preset", async () => {
    for (const templateId of ["103", "107", "a4-standard", "a4-compact"]) {
      for (const funding of [
        { code: "BOSP_REGULER", name: "BOSP REGULER", accent: [0.12, 0.23, 0.54] },
        { code: "BOS", name: "BOSP REGULER", accent: [0.12, 0.23, 0.54] },
        { code: "BOSP_KINERJA", name: "BOSP KINERJA", accent: [0.75, 0.56, 0.08] },
      ] as const) {
        const asset: LabelAssetItem = {
          ...LABEL_ASSET_FIXTURE,
          funding_code: funding.code,
          funding_source: funding.name,
          item_name: "Proyektor Pembelajaran Kelas Delapan",
          brand: null,
          location: null,
        };
        const options = { templateId, branding: { institutionName: "Yayasan Edelweiss" } };
        const result = await preflightAssetLabels([asset], options);
        expect(result.fits, `${templateId}/${funding.code}: ${JSON.stringify(result.diagnostics)}`).toBe(true);
        expect(result.layouts[0]!.accentColor).toMatchObject({
          red: funding.accent[0], green: funding.accent[1], blue: funding.accent[2],
        });
        const pdf = await generateAssetLabelsPdf([asset], options);
        const rendered = await extractPdfText(pdf);
        expect(rendered).toContain(funding.name);
        expect(rendered).toContain("2026");
        expect(rendered).toContain("Proyektor Pembelajaran Kelas Delapan");
        expect(rendered).toContain("Yayasan Edelweiss");

        const logoBytes = funding.code === "BOSP_REGULER" ? SYNTHETIC_LOGO_WIDE_PNG : SYNTHETIC_LOGO_TALL_PNG;
        const brandedOptions = {
          ...options,
          branding: { ...options.branding, logo: { format: "png" as const, bytes: logoBytes } },
        };
        const branded = await preflightAssetLabels([asset], brandedOptions);
        expect(branded.fits, `${templateId}/${funding.code} with logo: ${JSON.stringify(branded.diagnostics)}`).toBe(true);
        expect(branded.layouts[0]!.logo).not.toBeNull();
        const brandedPdf = await generateAssetLabelsPdf([asset], brandedOptions);
        expect(await extractPdfText(brandedPdf)).toContain(funding.name);
        const colorPdfContent = Buffer.from(brandedPdf).toString("latin1");
        expect(colorPdfContent).toContain("/Subtype /Image");
        expect(colorPdfContent).toContain("/ColorSpace /DeviceRGB");
        const colorPixels = extractFirstPdfRgbImagePixels(brandedPdf);
        expect(Array.from({ length: colorPixels.length / 3 }, (_, pixel) => {
          const offset = pixel * 3;
          return colorPixels[offset] !== colorPixels[offset + 1] || colorPixels[offset + 1] !== colorPixels[offset + 2];
        }).some(Boolean)).toBe(true);

        const monochromeLogo = funding.code === "BOSP_REGULER"
          ? brandedOptions.branding.logo
          : { format: "jpg" as const, bytes: SYNTHETIC_LOGO_JPEG };
        const monochromeOptions = {
          ...options,
          monochrome: true,
          branding: { ...options.branding, logo: monochromeLogo },
        };
        const monochrome = await preflightAssetLabels([asset], monochromeOptions);
        expect(monochrome.fits).toBe(true);
        expect(monochrome.layouts[0]!.accentColor.red).toBe(monochrome.layouts[0]!.accentColor.green);
        expect(monochrome.layouts[0]!.accentColor.green).toBe(monochrome.layouts[0]!.accentColor.blue);
        const monochromePdf = await generateAssetLabelsPdf([asset], monochromeOptions);
        const monochromePdfContent = Buffer.from(monochromePdf).toString("latin1");
        expect(monochromePdfContent).toContain("/ColorSpace /DeviceRGB");
        const monochromePixels = extractFirstPdfRgbImagePixels(monochromePdf);
        expect(monochromePixels.length % 3).toBe(0);
        for (let pixel = 0; pixel < monochromePixels.length; pixel += 3) {
          expect(monochromePixels[pixel]).toBe(monochromePixels[pixel + 1]);
          expect(monochromePixels[pixel + 1]).toBe(monochromePixels[pixel + 2]);
        }
      }
    }
  });

  it("uses current configured logo and institution in preview and revalidates both for PDF generation", async () => {
    const { root, app, database } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Laptop Administrasi Sekolah",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string };
      const branding = database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1 ORDER BY id LIMIT 1").get() as { id: number };
      database.client.run("UPDATE report_branding_configs SET school_name = 'Yayasan Edelweiss' WHERE id = ?", [branding.id]);
      const validated = await validateSchoolLogo(SYNTHETIC_LOGO_WIDE_PNG, "image/png");
      const stored = storeReportFile(root, SYNTHETIC_LOGO_WIDE_PNG);
      expect(stored).toMatchObject({ sha256: validated.sha256, sizeBytes: validated.sizeBytes });
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [managedSchoolLogoReference(validated), branding.id]);

      const body = { asset_ids: [asset.id], template_id: "103" };
      const preview = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body));
      expect(preview.status).toBe(200);
      expect(await preview.json()).toMatchObject({ fits: true, total_assets: 1 });
      const pdfResponse = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, body));
      expect(pdfResponse.status).toBe(200);
      const pdfBytes = new Uint8Array(await pdfResponse.arrayBuffer());
      expect(await extractPdfText(pdfBytes)).toContain("Yayasan Edelweiss");
      expect(await extractPdfText(pdfBytes)).toContain("SD Edelweiss");
      expect(Buffer.from(pdfBytes).toString("latin1")).toContain("/Subtype /Image");

      database.client.run("UPDATE report_branding_configs SET school_name = ? WHERE id = ?", ["Nama Institusi Sangat Panjang ".repeat(25), branding.id]);
      const unfitPdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, body));
      expect(unfitPdf.status).toBe(422);
      expect(await unfitPdf.json()).toMatchObject({ diagnostics: [expect.objectContaining({ field: "institution_name" })] });

      database.client.run("UPDATE report_branding_configs SET school_name = 'Yayasan Edelweiss', logo_path = ? WHERE id = ?", ["/legacy/untrusted/logo.png", branding.id]);
      const legacyPreview = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body));
      expect(legacyPreview.status).toBe(200);

      database.client.run("UPDATE inventory_assets SET item_name = ? WHERE id = ?", ["Nama barang sengaja tidak muat ".repeat(50), asset.id]);
      const changedAssetPdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, body));
      expect(changedAssetPdf.status).toBe(422);
      expect(await changedAssetPdf.json()).toMatchObject({ diagnostics: [expect.objectContaining({ field: "item_name" })] });

      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [managedSchoolLogoReference(validated), branding.id]);
      writeFileSync(reportFilePath(root, validated.sha256), Buffer.from("corrupt image bytes"));
      const unavailable = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body));
      expect(unavailable.status).toBe(503);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns fit diagnostics for every selected asset and rejects the final PDF request", async () => {
    const { root, app, database } = setup();
    try {
      const cookie = await login(app, "admin");
      const itemName = "Nama Aset Laboratorium Yang Sangat Panjang ".repeat(40);
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: itemName,
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string };

      const preview = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [asset.id],
        template_id: "107",
      }));
      expect(preview.status).toBe(200);
      const preflight = await preview.json() as any;
      expect(preflight.total_assets).toBe(1);
      expect(preflight.items).toHaveLength(1);
      expect(preflight.fits).toBe(false);
      expect(preflight.diagnostics).toContainEqual(expect.objectContaining({
        asset_code: "SD-IT-0001",
        field: "item_name",
        template_id: "107",
      }));

      const pdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: [asset.id],
        template_id: "107",
      }));
      expect(pdf.status).toBe(422);
      const error = await pdf.json() as any;
      expect(error.diagnostics).toContainEqual(expect.objectContaining({
        asset_code: "SD-IT-0001",
        field: "item_name",
        template_name: expect.stringContaining("Labelindo No. 107"),
      }));
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("exposes authoritative template registry, A4 presets, multi-page pagination, and calibration PDF", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");

      // 1. Registry endpoint returns manufacturer + A4 templates
      const tplRes = await app.handle(request("GET", "/api/inventory/labels/templates", cookie));
      expect(tplRes.status).toBe(200);
      const tplData = (await tplRes.json()) as any;
      expect(tplData.items.map((t: any) => t.id)).toEqual(["103", "107", "a4-standard", "a4-compact"]);

      // Verify No. 103 & No. 107 reference geometry
      const t103 = getLabelTemplate("103")!;
      expect(t103.slotsPerPage).toBe(12);
      expect(t103.orientation).toBe("portrait");
      expect(t103.slots[0]).toMatchObject({ xMm: 5.84, yTopMm: 14.14, widthMm: 64, heightMm: 32 });
      expect(t103.slots[11]).toMatchObject({ xMm: 144.25, yTopMm: 124.82, widthMm: 64, heightMm: 32 });

      const t107 = getLabelTemplate("107")!;
      expect(t107.slotsPerPage).toBe(30);
      expect(t107.orientation).toBe("landscape");
      expect(t107.slots[0]).toMatchObject({ xMm: 10.84, yTopMm: 50.82, widthMm: 50, heightMm: 18 });
      expect(t107.slots[29]).toMatchObject({ xMm: 119.16, yTopMm: 229.2, widthMm: 50, heightMm: 18 });

      // Verify A4 Standard (210x297mm, 64x32mm -> 3x8 = 24) & A4 Compact (210x297mm, 50x18mm -> 3x13 = 39)
      const a4Std = getLabelTemplate("a4-standard")!;
      expect(a4Std.pageWidthMm).toBe(210);
      expect(a4Std.pageHeightMm).toBe(297);
      expect(a4Std.slotsPerPage).toBe(24);
      expect(a4Std.supportsCuttingGuides).toBe(true);

      const a4Cmp = getLabelTemplate("a4-compact")!;
      expect(a4Cmp.pageWidthMm).toBe(210);
      expect(a4Cmp.pageHeightMm).toBe(297);
      expect(a4Cmp.slotsPerPage).toBe(39);

      // 2. Create 15 batch assets and test multi-page partial sheet pagination (15 items starting at slot 10 on 12-slot 103 -> 3 pages)
      const batchRes = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 1,
        category: "EDU",
        item_name: "Alat Peraga Matematika",
        quantity: 15,
        funding_source: "YAYASAN",
        budget_year: 2026,
      }));
      const batch = (await batchRes.json()) as any;
      const ids = batch.items.map((i: any) => i.id);

      const previewRes = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: ids,
        template_id: "103",
        starting_index: 10,
      }));
      expect(previewRes.status).toBe(200);
      const preview = (await previewRes.json()) as any;
      expect(preview.total_pages).toBe(3);
      expect(preview.pages[0].labels_on_page).toBe(2);
      expect(preview.pages[1].labels_on_page).toBe(12);
      expect(preview.pages[2].labels_on_page).toBe(1);

      const multiPdfRes = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: ids,
        template_id: "103",
        starting_index: 10,
      }));
      expect(multiPdfRes.status).toBe(200);
      const multiDoc = await PDFDocument.load(await multiPdfRes.arrayBuffer());
      expect(multiDoc.getPageCount()).toBe(3);

      // 3. A4 Standard PDF generation with cutting guides (210 x 297 mm -> ~595 x 842 pt)
      const a4PdfRes = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: ids.slice(0, 4),
        template_id: "a4-standard",
        starting_index: 0,
        cutting_guides: true,
      }));
      expect(a4PdfRes.status).toBe(200);
      const a4Doc = await PDFDocument.load(await a4PdfRes.arrayBuffer());
      expect(a4Doc.getPageCount()).toBe(1);
      expect(Math.round(a4Doc.getPage(0).getWidth())).toBe(595);
      expect(Math.round(a4Doc.getPage(0).getHeight())).toBe(842);

      // 4. Calibration PDF generation
      const calRes = await app.handle(request("POST", "/api/inventory/labels/calibration-pdf", cookie, {
        template_id: "107",
        offset_x_mm: 1.0,
        offset_y_mm: -0.5,
      }));
      expect(calRes.status).toBe(200);
      expect(calRes.headers.get("content-type")).toBe("application/pdf");
      const calDoc = await PDFDocument.load(await calRes.arrayBuffer());
      expect(calDoc.getPageCount()).toBe(1);
      expect(Math.round(calDoc.getPage(0).getWidth())).toBe(842);
      expect(Math.round(calDoc.getPage(0).getHeight())).toBe(720);

      // 5. Reject unknown template, invalid starting_index, and unsafe calibration offsets
      const badTplRes = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: ids.slice(0, 1),
        template_id: "unknown-999",
      }));
      expect(badTplRes.status).toBe(400);

      const badSlotRes = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: ids.slice(0, 1),
        template_id: "103",
        starting_index: 12,
      }));
      expect(badSlotRes.status).toBe(400);

      const badOffsetRes = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        asset_ids: ids.slice(0, 1),
        template_id: "103",
        offset_x_mm: 20,
      }));
      expect(badOffsetRes.status).toBe(400);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports extensible synthetic templates and rejects invalid template geometry", async () => {
    // Synthetic A5 standard paper template (148 x 210 mm, 64 x 32 mm labels)
    const syntheticA5 = resolveLabelTemplate({
      id: "synthetic-a5",
      name: "A5 Synthetic Test (64 x 32 mm)",
      shortLabel: "A5 Test",
      description: "Synthetic extensibility test",
      family: "standard_paper",
      pageWidthMm: 148,
      pageHeightMm: 210,
      orientation: "portrait",
      labelWidthMm: 64,
      labelHeightMm: 32,
      contentPreset: "standard",
      safeInsetMm: 2,
      defaultOffsetXMm: 0,
      defaultOffsetYMm: 0,
      supportsCuttingGuides: true,
      defaultCuttingGuides: true,
      supportsPartialSheet: true,
      verificationStatus: "verified_standard_paper",
      verificationNote: "Synthetic",
      gridSpec: { minMarginXMm: 6, minMarginYMm: 8, gapXMm: 4, gapYMm: 4 },
    });
    expect(syntheticA5.columns).toBe(2);
    expect(syntheticA5.rows).toBe(5);
    expect(syntheticA5.slotsPerPage).toBe(10);

    const pdfBytes = await generateAssetLabelsPdf(
      [
        {
          id: "ast_syn_1",
          asset_code: "SD-IT-0099",
          item_name: "Router Sekolah",
          school_unit_name: "SD Edelweiss",
          category: "IT",
          funding_code: "HIBAH",
          funding_source: "HIBAH",
          budget_year: 2026,
          condition: "BAIK",
        },
      ],
      { templateId: syntheticA5.id, templateOverride: syntheticA5 },
    );
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(1);
    expect(Math.round(doc.getPage(0).getWidth())).toBe(Math.round((148 * 72) / 25.4));

    // Reject overlapping slots
    expect(() =>
      resolveLabelTemplate({
        id: "bad-overlap",
        name: "Bad",
        shortLabel: "Bad",
        description: "Bad",
        family: "manufacturer",
        pageWidthMm: 210,
        pageHeightMm: 297,
        orientation: "portrait",
        labelWidthMm: 50,
        labelHeightMm: 20,
        contentPreset: "compact",
        safeInsetMm: 1,
        defaultOffsetXMm: 0,
        defaultOffsetYMm: 0,
        supportsCuttingGuides: false,
        defaultCuttingGuides: false,
        supportsPartialSheet: true,
        verificationStatus: "verified_pdf_provisional_physical",
        verificationNote: "Bad",
        explicitSlots: [
          { index: 0, row: 0, col: 0, xMm: 10, yTopMm: 10, widthMm: 50, heightMm: 20 },
          { index: 1, row: 0, col: 1, xMm: 40, yTopMm: 10, widthMm: 50, heightMm: 20 },
        ],
      }),
    ).toThrow("overlap");

    // Reject out-of-bounds slots
    expect(() =>
      resolveLabelTemplate({
        id: "bad-oob",
        name: "Bad",
        shortLabel: "Bad",
        description: "Bad",
        family: "manufacturer",
        pageWidthMm: 100,
        pageHeightMm: 100,
        orientation: "portrait",
        labelWidthMm: 50,
        labelHeightMm: 20,
        contentPreset: "compact",
        safeInsetMm: 1,
        defaultOffsetXMm: 0,
        defaultOffsetYMm: 0,
        supportsCuttingGuides: false,
        defaultCuttingGuides: false,
        supportsPartialSheet: true,
        verificationStatus: "verified_pdf_provisional_physical",
        verificationNote: "Bad",
        explicitSlots: [
          { index: 0, row: 0, col: 0, xMm: 60, yTopMm: 10, widthMm: 50, heightMm: 20 },
        ],
      }),
    ).toThrow("exceeds page bounds");

    expect(getRegisteredLabelTemplates().length).toBe(4);
  });

  it("enforces role-based capabilities on inventory routes", async () => {
    const { root, database, app } = setup();
    try {
      const staffCookie = await login(app, "staff");

      // Staff can view assets
      const viewRes = await app.handle(request("GET", "/api/inventory/assets", staffCookie));
      expect(viewRes.status).toBe(200);

      // Staff cannot manage (create/update/retire)
      const createRes = await app.handle(request("POST", "/api/inventory/assets", staffCookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Forbidden Item",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(createRes.status).toBe(403);

      // Staff cannot export
      const exportRes = await app.handle(request("GET", "/api/inventory/export/xlsx", staffCookie));
      expect(exportRes.status).toBe(403);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("allocates collision-free codes across multiple school units sharing the same derived prefix", async () => {
    const { root, database, app } = setup();
    try {
      database.client.run("INSERT INTO school_units (id, name, status) VALUES (101, 'SD Alpha', 'ACTIVE'), (102, 'SD Beta', 'ACTIVE')");
      const cookie = await login(app, "admin");

      const firstRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 101,
        category: "IT",
        item_name: "Laptop SD Alpha",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(firstRes.status).toBe(201);
      const first = await firstRes.json() as { asset_code: string; school_unit_id: number };
      expect(first.asset_code).toBe("SD-IT-0001");
      expect(first.school_unit_id).toBe(101);

      const secondRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 102,
        category: "IT",
        item_name: "Laptop SD Beta",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(secondRes.status).toBe(201);
      const second = await secondRes.json() as { asset_code: string; school_unit_id: number };
      expect(second.asset_code).toBe("SD-IT-0002");
      expect(second.school_unit_id).toBe(102);

      const batchRes = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 101,
        category: "IT",
        item_name: "Tablet SD Alpha",
        quantity: 2,
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(batchRes.status).toBe(201);
      const batch = await batchRes.json() as { items: Array<{ asset_code: string }> };
      expect(batch.items.map((item) => item.asset_code)).toEqual(["SD-IT-0003", "SD-IT-0004"]);

      const importFile = await createInventoryImportFile([[
        102, null, "IT", "Projector SD Beta", null, null, null, null, "BOS", 2026, null, null, null, 5000000, "BAIK", null,
      ]]);
      const previewRes = await app.handle(uploadRequest("/api/inventory/import/preview", cookie, importFile));
      const preview = await previewRes.json() as { file_sha256: string };
      const commitRes = await app.handle(uploadRequest("/api/inventory/import/commit", cookie, importFile, { file_sha256: preview.file_sha256 }));
      expect(commitRes.status).toBe(201);
      const commit = await commitRes.json() as { asset_codes: string[] };
      expect(commit.asset_codes).toEqual(["SD-IT-0005"]);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("allocates unique codes for concurrent single, batch, and XLSX registrations", async () => {
    const { root, database, app } = setup();
    try {
      database.client.run("INSERT INTO school_units (id, name, status) VALUES (101, 'SD Alpha', 'ACTIVE'), (102, 'SD Beta', 'ACTIVE')");
      const cookie = await login(app, "admin");
      const importFile = await createInventoryImportFile([[
        102, null, "IT", "Concurrent XLSX", null, null, null, null, "BOS", 2026, null, null, null, 5000000, "BAIK", null,
      ]]);
      const previewResponse = await app.handle(uploadRequest("/api/inventory/import/preview", cookie, importFile));
      expect(previewResponse.status).toBe(200);
      const preview = await previewResponse.json() as { file_sha256: string };

      const [singleResponse, batchResponse, importResponse] = await Promise.all([
        app.handle(request("POST", "/api/inventory/assets", cookie, {
          school_unit_id: 101,
          category: "IT",
          item_name: "Concurrent Single",
          funding_source: "BOS",
          budget_year: 2026,
        })),
        app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
          school_unit_id: 101,
          category: "IT",
          item_name: "Concurrent Batch",
          quantity: 2,
          funding_source: "BOS",
          budget_year: 2026,
        })),
        app.handle(uploadRequest("/api/inventory/import/commit", cookie, importFile, { file_sha256: preview.file_sha256 })),
      ]);

      expect([singleResponse.status, batchResponse.status, importResponse.status]).toEqual([201, 201, 201]);
      const single = await singleResponse.json() as { asset_code: string; school_unit_id: number };
      const batch = await batchResponse.json() as { items: Array<{ asset_code: string; school_unit_id: number }> };
      const imported = await importResponse.json() as { asset_codes: string[] };
      const codes = [single.asset_code, ...batch.items.map((item) => item.asset_code), ...imported.asset_codes].sort();
      expect(codes).toEqual(["SD-IT-0001", "SD-IT-0002", "SD-IT-0003", "SD-IT-0004"]);
      expect(new Set(codes).size).toBe(4);
      expect([single.school_unit_id, ...batch.items.map((item) => item.school_unit_id)]).toEqual([101, 101, 101]);
      expect(database.client.query("SELECT asset_code,school_unit_id FROM inventory_assets ORDER BY asset_code").all()).toHaveLength(4);
      expect(imported.asset_codes).toHaveLength(1);
      const importedAssetCode = imported.asset_codes[0];
      if (importedAssetCode === undefined) throw new Error("XLSX registration did not return an asset code");
      expect(database.client.query("SELECT school_unit_id FROM inventory_assets WHERE asset_code = ?").get(importedAssetCode)).toEqual({ school_unit_id: 102 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("preserves historical sequence high-water marks when allocating new codes", async () => {
    const { root, database, app } = setup();
    try {
      database.client.run("INSERT INTO school_units (id, name, status) VALUES (101, 'SD Alpha', 'ACTIVE'), (102, 'SD Beta', 'ACTIVE'), (103, 'North Valley Academy', 'ACTIVE')");
      database.client.run("INSERT INTO inventory_prefix_sequences (prefix, category, last_sequence) VALUES ('SD', 'IT', 7), ('NORT', 'IT', 7)");
      const cookie = await login(app, "admin");

      const res = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 102,
        category: "IT",
        item_name: "Printer SD Beta",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(res.status).toBe(201);
      const created = await res.json() as { asset_code: string };
      expect(created.asset_code).toBe("SD-IT-0008");

      const fallbackRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 103,
        category: "IT",
        item_name: "North Valley Printer",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(fallbackRes.status).toBe(201);
      const fallback = await fallbackRes.json() as { asset_code: string; school_unit_id: number };
      expect(fallback).toMatchObject({ asset_code: "NORT-IT-0008", school_unit_id: 103 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rolls back asset and sequence mutations when mandatory audit persistence fails", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const baselineRes = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Existing Asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(baselineRes.status).toBe(201);
      const baseline = await baselineRes.json() as { id: string; item_name: string };

      database.client.run(`CREATE TRIGGER fail_mandatory_inventory_audit
        BEFORE INSERT ON operations_audit_events
        WHEN NEW.operation IN ('CREATE_ASSET', 'UPDATE_ASSET')
        BEGIN SELECT RAISE(ABORT, 'synthetic mandatory audit failure'); END`);

      const createFail = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Should Roll Back",
        funding_source: "BOS",
        budget_year: 2026,
      }, { "Idempotency-Key": "audit-failed-create" }));
      expect(createFail.status).toBe(500);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 1 });
      expect(database.client.query("SELECT last_sequence FROM inventory_prefix_sequences WHERE prefix = 'SD' AND category = 'IT'").get()).toEqual({ last_sequence: 1 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_idempotency_keys WHERE idempotency_key = 'audit-failed-create'").get()).toEqual({ count: 0 });

      const updateFail = await app.handle(request("PUT", `/api/inventory/assets/${baseline.id}`, cookie, {
        item_name: "Mutated Name",
      }));
      expect(updateFail.status).toBe(500);
      expect(database.client.query("SELECT item_name FROM inventory_assets WHERE id = ?").get(baseline.id)).toEqual({ item_name: "Existing Asset" });

      database.client.run("DROP TRIGGER fail_mandatory_inventory_audit");
      const retry = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Should Roll Back",
        funding_source: "BOS",
        budget_year: 2026,
      }, { "Idempotency-Key": "audit-failed-create" }));
      expect(retry.status).toBe(201);
      expect(await retry.json()).toMatchObject({ asset_code: "SD-IT-0002", item_name: "Should Roll Back" });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_idempotency_keys WHERE idempotency_key = 'audit-failed-create'").get()).toEqual({ count: 1 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("replays idempotent single and batch registrations and rejects payload mismatches", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const singlePayload = {
        school_unit_id: 1,
        category: "IT",
        item_name: "Idempotent Laptop",
        funding_source: "BOS",
        budget_year: 2026,
      };
      const [first, concurrentRetry] = await Promise.all([
        app.handle(request("POST", "/api/inventory/assets", cookie, singlePayload, { "Idempotency-Key": "single-key-1" })),
        app.handle(request("POST", "/api/inventory/assets", cookie, singlePayload, { "Idempotency-Key": "single-key-1" })),
      ]);
      expect(first.status).toBe(201);
      expect(concurrentRetry.status).toBe(201);
      const firstBody = await first.json() as { id: string; asset_code: string };
      expect(await concurrentRetry.json()).toEqual(firstBody);

      const replay = await app.handle(request("POST", "/api/inventory/assets", cookie, singlePayload, { "Idempotency-Key": "single-key-1" }));
      expect(replay.status).toBe(201);
      expect(await replay.json()).toEqual(firstBody);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 1 });

      const conflict = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        ...singlePayload,
        item_name: "Different Payload",
      }, { "Idempotency-Key": "single-key-1" }));
      expect(conflict.status).toBe(409);

      const batchPayload = {
        school_unit_id: 1,
        category: "IT",
        item_name: "Idempotent Batch",
        quantity: 2,
        funding_source: "BOS",
        budget_year: 2026,
      };
      const [batchFirst, concurrentBatchRetry] = await Promise.all([
        app.handle(request("POST", "/api/inventory/assets/batch", cookie, batchPayload, { "Idempotency-Key": "batch-key-1" })),
        app.handle(request("POST", "/api/inventory/assets/batch", cookie, batchPayload, { "Idempotency-Key": "batch-key-1" })),
      ]);
      expect(batchFirst.status).toBe(201);
      expect(concurrentBatchRetry.status).toBe(201);
      const batchBody = await batchFirst.json() as { created_count: number; items: Array<{ id: string }> };
      expect(await concurrentBatchRetry.json()).toEqual(batchBody);

      database.client.run("UPDATE school_units SET status='INACTIVE' WHERE id=1");
      const batchReplay = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, batchPayload, { "Idempotency-Key": "batch-key-1" }));
      expect(batchReplay.status).toBe(201);
      expect(await batchReplay.json()).toEqual(batchBody);
      const batchConflict = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, { ...batchPayload, quantity: 3 }, { "Idempotency-Key": "batch-key-1" }));
      expect(batchConflict.status).toBe(409);
      const newBatch = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, batchPayload, { "Idempotency-Key": "batch-new-key" }));
      expect(newBatch.status).toBe(400);
      database.client.run("UPDATE school_units SET status='ACTIVE' WHERE id=1");
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 3 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("replays keyed registrations across unit changes while preserving actor and authorization boundaries", async () => {
    const { root, database, app } = setup();
    try {
      const adminCookie = await login(app, "admin");
      const payload = {
        school_unit_id: 1,
        category: "IT",
        item_name: "Replay After Unit Change",
        funding_source: "BOS",
        budget_year: 2026,
      };
      const first = await app.handle(request("POST", "/api/inventory/assets", adminCookie, payload, { "Idempotency-Key": "unit-change-key" }));
      expect(first.status).toBe(201);
      const firstBody = await first.json() as { id: string; asset_code: string };

      database.client.run("UPDATE school_units SET status='INACTIVE' WHERE id=1");
      const replay = await app.handle(request("POST", "/api/inventory/assets", adminCookie, payload, { "Idempotency-Key": "unit-change-key" }));
      expect(replay.status).toBe(201);
      expect(await replay.json()).toEqual(firstBody);
      const conflict = await app.handle(request("POST", "/api/inventory/assets", adminCookie, {
        ...payload,
        item_name: "Different Payload",
      }, { "Idempotency-Key": "unit-change-key" }));
      expect(conflict.status).toBe(409);
      const newOperation = await app.handle(request("POST", "/api/inventory/assets", adminCookie, payload, { "Idempotency-Key": "new-key" }));
      expect(newOperation.status).toBe(400);

      database.client.run("UPDATE school_units SET status='ACTIVE' WHERE id=1");
      database.client.run("INSERT INTO users (username,password_hash,role,is_active) VALUES ('golden-other-admin',?,'admin',1)", [testPasswordHash("golden-other-admin-pass-1")]);
      const otherAdminCookie = await loginAs(app, "golden-other-admin", "golden-other-admin-pass-1");
      const otherActor = await app.handle(request("POST", "/api/inventory/assets", otherAdminCookie, payload, { "Idempotency-Key": "unit-change-key" }));
      expect(otherActor.status).toBe(201);
      const otherActorBody = await otherActor.json() as { id: string; asset_code: string };
      expect(otherActorBody.id).not.toBe(firstBody.id);
      expect(otherActorBody.asset_code).toBe("SD-IT-0002");

      const staffCookie = await login(app, "staff");
      const unauthorizedReplay = await app.handle(request("POST", "/api/inventory/assets", staffCookie, payload, { "Idempotency-Key": "unit-change-key" }));
      expect(unauthorizedReplay.status).toBe(403);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 2 });
      expect(database.client.query("SELECT actor_id FROM inventory_idempotency_keys WHERE idempotency_key='unit-change-key' ORDER BY actor_id").all()).toEqual([
        { actor_id: "golden-admin" },
        { actor_id: "golden-other-admin" },
      ]);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("canonicalizes retry payloads and expires inventory receipts after the documented retry window", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const payload = {
        school_unit_id: 1,
        category: "IT",
        item_name: "Canonical Retry",
        funding_source: "BOS",
        budget_year: 2026,
      };
      const first = await app.handle(request("POST", "/api/inventory/assets", cookie, payload, { "Idempotency-Key": "canonical-key" }));
      expect(first.status).toBe(201);
      const firstBody = await first.json();

      const reorderedPayload = {
        budget_year: 2026,
        funding_source: "BOS",
        item_name: "Canonical Retry",
        category: "IT",
        school_unit_id: 1,
      };
      const reorderedRetry = await app.handle(request("POST", "/api/inventory/assets", cookie, reorderedPayload, { "Idempotency-Key": "canonical-key" }));
      expect(reorderedRetry.status).toBe(201);
      expect(await reorderedRetry.json()).toEqual(firstBody);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 1 });

      database.client.run("UPDATE inventory_idempotency_keys SET created_at = '2000-01-01 00:00:00' WHERE idempotency_key = 'canonical-key'");
      const afterExpiry = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        ...payload,
        item_name: "Registration After Retry Window",
      }, { "Idempotency-Key": "canonical-key" }));
      expect(afterExpiry.status).toBe(201);
      expect(await afterExpiry.json()).toMatchObject({ item_name: "Registration After Retry Window", asset_code: "SD-IT-0002" });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 2 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_idempotency_keys").get()).toEqual({ count: 1 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("replays active receipts written with the previous JSON.stringify payload hash", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const payload = {
        school_unit_id: 1,
        category: "IT",
        item_name: "Legacy Receipt Replay",
        funding_source: "BOS",
        budget_year: 2026,
      };
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, payload));
      expect(created.status).toBe(201);
      const createdBody = await created.json();
      const legacyHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      database.client.run(
        `INSERT INTO inventory_idempotency_keys
          (actor_id, operation, idempotency_key, payload_sha256, response_status, response_json)
         VALUES ('golden-admin', 'CREATE_ASSET', 'legacy-payload-hash', ?, 201, ?)`,
        [legacyHash, JSON.stringify(createdBody)],
      );

      const replay = await app.handle(request("POST", "/api/inventory/assets", cookie, payload, {
        "Idempotency-Key": "legacy-payload-hash",
      }));
      expect(replay.status).toBe(201);
      expect(await replay.json()).toEqual(createdBody);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 1 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("purges expired registration receipts when the API starts", async () => {
    const { root, database, app } = setup();
    try {
      database.client.run(
        `INSERT INTO inventory_idempotency_keys
          (actor_id, operation, idempotency_key, payload_sha256, response_status, response_json, created_at)
         VALUES ('synthetic-admin', 'CREATE_ASSET', 'startup-expired-key', ?, 201, '{}', '2000-01-01 00:00:00')`,
        ["0".repeat(64)],
      );

      app.listen({ hostname: "127.0.0.1", port: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_idempotency_keys").get()).toEqual({ count: 0 });
    } finally {
      await app.stop();
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rolls back keyed registrations whose persisted receipt would exceed its bounded size", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const response = await app.handle(request("POST", "/api/inventory/assets/batch", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Oversized receipt ".padEnd(800, "x"),
        quantity: 100,
        funding_source: "BOS",
        budget_year: 2026,
      }, { "Idempotency-Key": "oversized-batch-key" }));
      expect(response.status).toBe(413);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM operations_audit_events WHERE operation = 'BATCH_CREATE_ASSET'").get()).toEqual({ count: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_idempotency_keys").get()).toEqual({ count: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_prefix_sequences").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("bounds active idempotency receipts and rolls back keyed registrations at capacity", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const insertReceipt = database.client.query(
        `INSERT INTO inventory_idempotency_keys
          (actor_id, operation, idempotency_key, payload_sha256, response_status, response_json)
         VALUES (?, 'CREATE_ASSET', ?, ?, 201, '{}')`,
      );
      for (let index = 0; index < 512; index++) {
        insertReceipt.run("synthetic-admin", `capacity-${index}`, "0".repeat(64));
      }

      const response = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Receipt capacity fixture",
        funding_source: "BOS",
        budget_year: 2026,
      }, { "Idempotency-Key": "capacity-blocked-key" }));

      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ detail: "Idempotency receipt capacity is full; retry after existing receipts expire" });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_assets").get()).toEqual({ count: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM operations_audit_events WHERE operation = 'CREATE_ASSET'").get()).toEqual({ count: 0 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_idempotency_keys").get()).toEqual({ count: 512 });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_prefix_sequences").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Inventory label preview consistency", () => {
  it("accepts the configured PDF byte limit and rejects the first byte over it", () => {
    expect(inventoryLabelPdfSizeIsAdmissible(INVENTORY_LABEL_PDF_MAX_BYTES)).toBe(true);
    expect(inventoryLabelPdfSizeIsAdmissible(INVENTORY_LABEL_PDF_MAX_BYTES + 1)).toBe(false);
    expect(inventoryLabelPdfSizeIsAdmissible(-1)).toBe(false);
  });

  it("returns authoritative V2 PDF previews for every registered template", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic Loop 05 visual preview sample asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string };
      const activated = await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      expect(activated.status).toBe(200);

      const historyBefore = database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get();
      const auditBefore = database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION'",
      ).get();
      for (const templateId of ["103", "107", "a4-standard", "a4-compact"]) {
        const body = { asset_ids: [asset.id], template_id: templateId };
        const preflightResponse = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body));
        expect(preflightResponse.status).toBe(200);
        const preflight = await preflightResponse.json() as { fits: boolean; preview_token?: string };
        expect(preflight.fits).toBe(true);
        expect(typeof preflight.preview_token).toBe("string");

        const visualPreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
          ...body,
          preview_token: preflight.preview_token,
        }));
        expect(visualPreview.status).toBe(200);
        expect(visualPreview.headers.get("content-type")).toContain("application/pdf");
        expect(visualPreview.headers.get("cache-control")).toContain("no-store");
        const pdfBytes = new Uint8Array(await visualPreview.arrayBuffer());
        const document = await PDFDocument.load(pdfBytes);
        const template = getLabelTemplate(templateId)!;
        expect(document.getPageCount()).toBe(1);
        expect(document.getPage(0).getWidth()).toBeCloseTo(template.pageWidthMm * 72 / 25.4, 4);
        expect(document.getPage(0).getHeight()).toBeCloseTo(template.pageHeightMm * 72 / 25.4, 4);
        expect(await extractPdfText(pdfBytes)).toContain("Synthetic Loop 05 visual preview sample asset");
        saveLoop05PreviewArtifact(templateId, "name-only", pdfBytes);
      }
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual(historyBefore);
      expect(database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION'",
      ).get()).toEqual(auditBefore);
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("issues a verifiable V2 visual preview without history and records only its matching final PDF", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic preview-to-generation asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      expect(created.status).toBe(201);
      const asset = await created.json() as { id: string };
      const activated = await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      expect(activated.status).toBe(200);

      const body = { asset_ids: [asset.id, asset.id], template_id: "103", starting_index: 1, monochrome: true };
      const preflightResponse = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body));
      expect(preflightResponse.status).toBe(200);
      const preflight = await preflightResponse.json() as { fits: boolean; preview_token?: string };
      expect(preflight.fits).toBe(true);
      expect(typeof preflight.preview_token).toBe("string");

      const beforePreviewHistory = database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get();
      const beforePreviewAudit = database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION'",
      ).get();
      const visualPreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        preview_token: preflight.preview_token,
      }));
      expect(visualPreview.status).toBe(200);
      expect(visualPreview.headers.get("content-type")).toContain("application/pdf");
      expect(visualPreview.headers.get("cache-control")).toContain("no-store");
      const previewBytes = new Uint8Array(await visualPreview.arrayBuffer());
      expect(await extractPdfText(previewBytes)).toContain("Synthetic preview-to-generation asset");
      saveLoop10AppearanceArtifact("v2-103-name-only-api-preview.pdf", previewBytes);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual(beforePreviewHistory);
      expect(database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION'",
      ).get()).toEqual(beforePreviewAudit);

      const missingToken = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, body));
      expect(missingToken.status).toBe(409);
      expect(await missingToken.json()).toMatchObject({ code: "LABEL_PREVIEW_REQUIRED" });

      const finalPdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: preflight.preview_token,
      }));
      expect(finalPdf.status).toBe(200);
      const finalBytes = new Uint8Array(await finalPdf.arrayBuffer());
      expect(await extractPdfText(finalBytes)).toBe(await extractPdfText(previewBytes));
      saveLoop10AppearanceArtifact("v2-103-name-only-api-final.pdf", finalBytes);
      const [previewDocument, finalDocument] = await Promise.all([PDFDocument.load(previewBytes), PDFDocument.load(finalBytes)]);
      expect(finalDocument.getPages().map((page) => page.getSize())).toEqual(previewDocument.getPages().map((page) => page.getSize()));
      expect(await extractPdfPageCommands(finalBytes)).toEqual(await extractPdfPageCommands(previewBytes));
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 1 });
      expect(database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION'",
      ).get()).toEqual({ count: 1 });
      expect(database.client.query("SELECT physical_print_confirmed_at FROM inventory_label_generations").get()).toEqual({ physical_print_confirmed_at: null });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects tampered and stale V2 preview tokens with actionable machine codes", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic stale preview asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      const body = { asset_ids: [asset.id], template_id: "103" };
      const preflight = await (await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body))).json() as { preview_token?: string };
      expect(typeof preflight.preview_token).toBe("string");

      const tampered = `${preflight.preview_token}x`;
      const invalid = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        preview_token: tampered,
      }));
      expect(invalid.status).toBe(409);
      expect(await invalid.json()).toMatchObject({ code: "LABEL_PREVIEW_INVALID" });

      database.client.run("UPDATE inventory_assets SET item_name = ? WHERE id = ?", ["Changed after visual preview", asset.id]);
      const stale = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: preflight.preview_token,
      }));
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("invalidates previews when rendered options, branding, or settings change", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic snapshot fields asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      const body = { asset_ids: [asset.id], template_id: "103", monochrome: true };
      const tokenFor = () => previewToken(app, cookie, body);

      const optionToken = await tokenFor();
      const changedOption = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        offset_x_mm: 1,
        preview_token: optionToken,
      }));
      expect(changedOption.status).toBe(409);
      expect(await changedOption.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const changedTemplateToken = await tokenFor();
      const changedTemplate = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        template_id: "107",
        preview_token: changedTemplateToken,
      }));
      expect(changedTemplate.status).toBe(409);
      expect(await changedTemplate.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const changedSlotToken = await tokenFor();
      const changedSlot = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        starting_index: 1,
        preview_token: changedSlotToken,
      }));
      expect(changedSlot.status).toBe(409);
      expect(await changedSlot.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const changedOutputOptionToken = await tokenFor();
      const changedOutputOption = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        monochrome: false,
        preview_token: changedOutputOptionToken,
      }));
      expect(changedOutputOption.status).toBe(409);
      expect(await changedOutputOption.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const secondCreated = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Second synthetic ordering asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const secondAsset = await secondCreated.json() as { id: string };
      const orderedBody = { ...body, asset_ids: [asset.id, secondAsset.id] };
      const orderedToken = await previewToken(app, cookie, orderedBody);
      const changedOrder = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...orderedBody,
        asset_ids: [...orderedBody.asset_ids].reverse(),
        preview_token: orderedToken,
      }));
      expect(changedOrder.status).toBe(409);
      expect(await changedOrder.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const masterDataToken = await tokenFor();
      database.client.run("UPDATE school_units SET name = 'Renamed synthetic origin unit' WHERE id = 1");
      const changedMasterData = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: masterDataToken,
      }));
      expect(changedMasterData.status).toBe(409);
      expect(await changedMasterData.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const brandingToken = await tokenFor();
      database.client.run("UPDATE report_branding_configs SET school_name = 'Renamed Synthetic School' WHERE is_default = 1");
      const changedBranding = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: brandingToken,
      }));
      expect(changedBranding.status).toBe(409);
      expect(await changedBranding.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const brandingIdentityToken = await tokenFor();
      const branding = database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number };
      database.client.run("UPDATE report_branding_configs SET id = id + 100 WHERE id = ?", [branding.id]);
      const changedBrandingIdentity = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: brandingIdentityToken,
      }));
      expect(changedBrandingIdentity.status).toBe(409);
      expect(await changedBrandingIdentity.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });

      const settingsToken = await tokenFor();
      database.client.run(
        "UPDATE inventory_label_settings SET layout_version = 'institutional-v1', header_mode = 'LOGO_AND_NAME', updated_at = '2099-01-01T00:00:00.000Z' WHERE id = 1",
      );
      const changedSettings = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: settingsToken,
      }));
      expect(changedSettings.status).toBe(409);
      expect(await changedSettings.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps NAME_ONLY previews independent of an unavailable logo and rejects unauthenticated preview calls", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Name-only preview asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      database.client.run("UPDATE report_branding_configs SET logo_path = 'legacy/missing-school-logo.png' WHERE is_default = 1");
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      const body = { asset_ids: [asset.id], template_id: "103" };
      const token = await previewToken(app, cookie, body);
      database.client.run("UPDATE report_branding_configs SET logo_path = NULL WHERE is_default = 1");
      const visualPreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        preview_token: token,
      }));
      expect(visualPreview.status).toBe(200);
      const pdfBytes = new Uint8Array(await visualPreview.arrayBuffer());
      expect(Buffer.from(pdfBytes).toString("latin1")).not.toContain("/Subtype /Image");
      expect(await extractPdfText(pdfBytes)).toContain("Synthetic School");

      const unauthorized = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", undefined, {
        ...body,
        preview_token: token,
      }));
      expect(unauthorized.status).toBe(401);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("binds LOGO_ONLY previews to the actual managed-logo content", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic managed-logo snapshot asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      const branding = database.client.query("SELECT id FROM report_branding_configs WHERE is_default = 1").get() as { id: number };
      const originalBytes = syntheticLogoPng(64, 32);
      const originalInfo = await validateSchoolLogo(originalBytes, "image/png");
      storeReportFile(root, originalBytes);
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [
        managedSchoolLogoReference(originalInfo), branding.id,
      ]);
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "LOGO_ONLY",
      }));

      for (const templateId of ["103", "107", "a4-standard", "a4-compact"]) {
        const body = { asset_ids: [asset.id], template_id: templateId };
        const token = await previewToken(app, cookie, body);
        const visualPreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
          ...body,
          preview_token: token,
        }));
        expect(visualPreview.status).toBe(200);
        const visualPreviewBytes = new Uint8Array(await visualPreview.arrayBuffer());
        const document = await PDFDocument.load(visualPreviewBytes);
        const template = getLabelTemplate(templateId)!;
        expect(document.getPageCount()).toBe(1);
        expect(document.getPage(0).getWidth()).toBeCloseTo(template.pageWidthMm * 72 / 25.4, 4);
        expect(document.getPage(0).getHeight()).toBeCloseTo(template.pageHeightMm * 72 / 25.4, 4);
        expect(Buffer.from(visualPreviewBytes).toString("latin1")).toContain("/Subtype /Image");
        expect(await extractPdfText(visualPreviewBytes)).toContain("Synthetic managed-logo snapshot asset");
        saveLoop05PreviewArtifact(templateId, "logo-only", visualPreviewBytes);
      }

      const monochromeBody = { asset_ids: [asset.id], template_id: "103", monochrome: true };
      const monochromeToken = await previewToken(app, cookie, monochromeBody);
      const monochromePreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...monochromeBody,
        preview_token: monochromeToken,
      }));
      expect(monochromePreview.status).toBe(200);
      const monochromeBytes = new Uint8Array(await monochromePreview.arrayBuffer());
      expect(await extractPdfText(monochromeBytes)).toContain("Synthetic managed-logo snapshot asset");
      saveLoop05PreviewArtifact("103", "logo-only-monochrome", monochromeBytes);

      const secondAssetResponse = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Second ordered managed-logo sample asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const secondAsset = await secondAssetResponse.json() as { id: string };
      const multiPageBody = {
        asset_ids: [...Array.from({ length: 12 }, () => asset.id), secondAsset.id],
        template_id: "103",
      };
      const multiPageToken = await previewToken(app, cookie, multiPageBody);
      const multiPagePreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...multiPageBody,
        preview_token: multiPageToken,
      }));
      expect(multiPagePreview.status).toBe(200);
      const multiPageBytes = new Uint8Array(await multiPagePreview.arrayBuffer());
      const multiPageCommands = await extractPdfPageCommands(multiPageBytes);
      const multiPageTexts = await extractPdfPageTexts(multiPageBytes);
      expect(multiPageCommands).toHaveLength(2);
      expect(multiPageCommands.every((commands) => /\/Image-[^\s]+ Do/u.test(commands))).toBe(true);
      expect(multiPageTexts[0]).toContain("Synthetic managed-logo snapshot asset");
      expect(multiPageTexts[0]).not.toContain("Second ordered managed-logo sample asset");
      expect(multiPageTexts[1]).toContain("Second ordered managed-logo sample asset");
      saveLoop05PreviewArtifact("103", "logo-only-multipage", multiPageBytes);

      const body = { asset_ids: [asset.id], template_id: "103" };
      const token = await previewToken(app, cookie, body);
      const changedBytes = syntheticLogoPng(32, 64);
      const changedInfo = await validateSchoolLogo(changedBytes, "image/png");
      storeReportFile(root, changedBytes);
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE id = ?", [
        managedSchoolLogoReference(changedInfo), branding.id,
      ]);

      const stale = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: token,
      }));
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects database changes that land between asynchronous snapshot validation and PDF rendering", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Preflight race asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));

      const body = { asset_ids: [asset.id], template_id: "103" };
      const token = await previewToken(app, cookie, body);
      const originalTransaction = database.client.transaction.bind(database.client);
      let deferredReads = 0;
      database.client.transaction = ((callback: () => unknown) => {
        const transaction = originalTransaction(callback);
        return Object.assign(() => transaction(), {
          deferred: () => {
            const result = transaction.deferred();
            deferredReads++;
            if (deferredReads === 2) {
              database.client.run("UPDATE inventory_assets SET item_name = 'Changed during PDF rendering' WHERE id = ?", [asset.id]);
            }
            return result;
          },
          immediate: () => transaction.immediate(),
          exclusive: () => transaction.exclusive(),
        });
      }) as typeof database.client.transaction;

      const response = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        preview_token: token,
      }));
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rechecks the preview snapshot inside the atomic history and audit transaction", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Atomic label generation race asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      const body = { asset_ids: [asset.id], template_id: "103" };
      const token = await previewToken(app, cookie, body);

      const originalTransaction = database.client.transaction.bind(database.client);
      let injected = false;
      database.client.transaction = ((callback: () => unknown) => {
        const transaction = originalTransaction(callback);
        return Object.assign(() => transaction(), {
          deferred: () => transaction.deferred(),
          immediate: () => {
            if (!injected) {
              injected = true;
              database.client.run("UPDATE inventory_assets SET item_name = 'Changed before generation commit' WHERE id = ?", [asset.id]);
            }
            return transaction.immediate();
          },
          exclusive: () => transaction.exclusive(),
        });
      }) as typeof database.client.transaction;

      const finalPdf = await app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
        ...body,
        preview_token: token,
      }));
      expect(finalPdf.status).toBe(409);
      expect(await finalPdf.json()).toMatchObject({ code: "LABEL_PREVIEW_STALE" });
      expect(finalPdf.headers.get("content-type")).not.toContain("application/pdf");
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
      expect(database.client.query(
        "SELECT COUNT(*) AS count FROM operations_audit_events WHERE entity_type = 'INVENTORY_LABEL_GENERATION'",
      ).get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports repeated IDs across label pages without creating history for the preview", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic multi-page label asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));
      const body = { asset_ids: Array.from({ length: 13 }, () => asset.id), template_id: "103", starting_index: 11 };
      const preflightResponse = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, body));
      const preflight = await preflightResponse.json() as { fits: boolean; preview_token?: string; total_pages: number; pages: Array<{ labels_on_page: number }> };
      expect(preflightResponse.status).toBe(200);
      expect(preflight.fits).toBe(true);
      expect(preflight.total_pages).toBe(2);
      expect(preflight.pages.map((page) => page.labels_on_page)).toEqual([1, 12]);
      const preview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...body,
        preview_token: preflight.preview_token,
      }));
      expect(preview.status).toBe(200);
      const previewBytes = new Uint8Array(await preview.arrayBuffer());
      const previewDocument = await PDFDocument.load(previewBytes);
      expect(previewDocument.getPages()).toHaveLength(2);
      expect(await extractPdfText(previewBytes)).toContain("Synthetic multi-page label asset");
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps preview asset, manifest, PDF, and concurrent-render bounds", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const created = await app.handle(request("POST", "/api/inventory/assets", cookie, {
        school_unit_id: 1,
        category: "IT",
        item_name: "Synthetic bounded preview asset",
        funding_source: "BOS",
        budget_year: 2026,
      }));
      const asset = await created.json() as { id: string };
      await app.handle(request("PUT", "/api/inventory/labels/settings", cookie, {
        layout_version: "institutional-v2",
        header_mode: "NAME_ONLY",
      }));

      const emptyIdsPreflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: [],
        template_id: "103",
      }));
      expect(emptyIdsPreflight.status).toBe(400);

      const oneIdRequest = { asset_ids: [asset.id], template_id: "103" };
      const oneIdPreflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, oneIdRequest));
      expect(oneIdPreflight.status).toBe(200);
      const oneIdResult = await oneIdPreflight.json() as { fits: boolean; total_assets: number; total_pages: number; preview_token?: string };
      expect(oneIdResult).toMatchObject({ fits: true, total_assets: 1, total_pages: 1 });
      const oneIdPreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...oneIdRequest,
        preview_token: oneIdResult.preview_token,
      }));
      expect(oneIdPreview.status).toBe(200);

      const request299Ids = {
        asset_ids: Array.from({ length: 299 }, () => asset.id),
        template_id: "103",
      };
      const preflight299Ids = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, request299Ids));
      expect(preflight299Ids.status).toBe(200);
      const result299Ids = await preflight299Ids.json() as { fits: boolean; total_assets: number; total_pages: number; preview_token?: string };
      expect(result299Ids).toMatchObject({ fits: true, total_assets: 299, total_pages: 25 });
      const preview299Ids = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...request299Ids,
        preview_token: result299Ids.preview_token,
      }));
      expect(preview299Ids.status).toBe(200);

      const maxRequest = {
        asset_ids: Array.from({ length: 300 }, () => asset.id),
        template_id: "103",
      };
      const maxPreflightResponse = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, maxRequest));
      expect(maxPreflightResponse.status).toBe(200);
      const maxPreflight = await maxPreflightResponse.json() as { fits: boolean; total_assets: number; total_pages: number; preview_token?: string };
      expect(maxPreflight).toMatchObject({ fits: true, total_assets: 300, total_pages: 25 });
      expect(typeof maxPreflight.preview_token).toBe("string");
      const maxPdfResponse = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...maxRequest,
        preview_token: maxPreflight.preview_token,
      }));
      expect(maxPdfResponse.status).toBe(200);
      const maxPdf = new Uint8Array(await maxPdfResponse.arrayBuffer());
      expect(maxPdf.byteLength).toBeGreaterThan(0);
      expect(maxPdf.byteLength).toBeLessThanOrEqual(10 * 1024 * 1024);
      expect(await PDFDocument.load(maxPdf).then((document) => document.getPageCount())).toBe(25);

      const tooManyIds = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        asset_ids: Array.from({ length: 301 }, () => asset.id),
        template_id: "103",
        preview_token: maxPreflight.preview_token,
      }));
      expect(tooManyIds.status).toBe(400);
      const tooManyIdsPreflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, {
        asset_ids: Array.from({ length: 301 }, () => asset.id),
        template_id: "103",
      }));
      expect(tooManyIdsPreflight.status).toBe(400);

      const assetCode = (database.client.query("SELECT asset_code FROM inventory_assets WHERE id = ?").get(asset.id) as { asset_code: string }).asset_code;
      const manifestBytesWithoutId = Buffer.byteLength(JSON.stringify([["", assetCode]]), "utf8");
      const exactLimitAssetId = "x".repeat(32 * 1024 - manifestBytesWithoutId);
      database.client.run("UPDATE inventory_assets SET id = ? WHERE id = ?", [exactLimitAssetId, asset.id]);
      const exactLimitManifestRequest = { asset_ids: [exactLimitAssetId], template_id: "103" };
      const exactLimitPreflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, exactLimitManifestRequest));
      expect(exactLimitPreflight.status).toBe(200);
      const exactLimitToken = (await exactLimitPreflight.json() as { preview_token?: string }).preview_token;
      const exactLimitPreview = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...exactLimitManifestRequest,
        preview_token: exactLimitToken,
      }));
      expect(exactLimitPreview.status).toBe(200);

      const oversizedAssetId = `${exactLimitAssetId}x`;
      database.client.run("UPDATE inventory_assets SET id = ? WHERE id = ?", [oversizedAssetId, exactLimitAssetId]);
      const oversizedManifestRequest = { asset_ids: [oversizedAssetId], template_id: "103" };
      const manifestPreflight = await app.handle(request("POST", "/api/inventory/labels/preview", cookie, oversizedManifestRequest));
      expect(manifestPreflight.status).toBe(200);
      const manifestToken = (await manifestPreflight.json() as { preview_token?: string }).preview_token;
      const oversizedManifest = await app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
        ...oversizedManifestRequest,
        preview_token: manifestToken,
      }));
      expect(oversizedManifest.status).toBe(413);
      expect(await oversizedManifest.json()).toMatchObject({ detail: expect.stringContaining("32 KiB") });

      const concurrentAssetId = "synthetic_concurrent_preview_asset";
      database.client.run("UPDATE inventory_assets SET id = ? WHERE id = ?", [concurrentAssetId, oversizedAssetId]);
      const concurrentRequest = { asset_ids: [concurrentAssetId], template_id: "103" };
      const concurrentToken = await previewToken(app, cookie, concurrentRequest);
      const concurrentOperations = await Promise.all([
        app.handle(request("POST", "/api/inventory/labels/pdf", cookie, {
          ...concurrentRequest,
          preview_token: concurrentToken,
        })),
        app.handle(request("POST", "/api/inventory/labels/preview-pdf", cookie, {
          ...concurrentRequest,
          preview_token: concurrentToken,
        })),
        app.handle(request("POST", "/api/inventory/labels/preview", cookie, concurrentRequest)),
      ]);
      expect(concurrentOperations.map((response) => response.status).sort()).toEqual([200, 200, 429]);
      expect(database.client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 1 });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("inventory label selection manifest", () => {
  it("resolves filtered assets in authoritative order and preserves requested repeats without dropping missing IDs", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      const createSelectionAsset = async (name: string) => {
        const response = await app.handle(request("POST", "/api/inventory/assets", cookie, {
          school_unit_id: 1,
          category: "IT",
          item_name: `selection-manifest-case ${name}`,
          funding_source: "BOS",
          budget_year: 2026,
        }));
        expect(response.status).toBe(201);
        return await response.json() as { id: string };
      };
      const first = await createSelectionAsset("first");
      const second = await createSelectionAsset("second");

      const filteredResponse = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "FILTERS",
        filters: { search: "selection-manifest-case", status: "ACTIVE" },
      }));
      expect(filteredResponse.status).toBe(200);
      const filtered = await filteredResponse.json() as { items: Array<{ id: string; asset_code: string }>; missing_asset_ids: string[] };
      const expectedOrder = database.client.query(
        "SELECT id FROM inventory_assets WHERE item_name LIKE ? ORDER BY created_at DESC, id DESC",
      ).all("%selection-manifest-case%") as Array<{ id: string }>;
      expect(filtered.items.map(({ id }) => id)).toEqual(expectedOrder.map(({ id }) => id));
      expect(filtered.items).toHaveLength(2);
      expect(filtered.missing_asset_ids).toEqual([]);

      const requestedResponse = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "IDS",
        asset_ids: [first.id, "missing-selection-id", first.id, second.id],
      }));
      expect(requestedResponse.status).toBe(200);
      expect(await requestedResponse.json()).toMatchObject({
        items: [
          { id: first.id },
          { id: first.id },
          { id: second.id },
        ],
        missing_asset_ids: ["missing-selection-id"],
      });

      const unauthenticated = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", "", {
        scope: "IDS",
        asset_ids: [first.id],
      }));
      expect(unauthenticated.status).toBe(401);

      const mismatchedScope = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "IDS",
        asset_ids: [first.id],
        filters: { status: "ACTIVE" },
      }));
      expect(mismatchedScope.status).toBe(422);
      expect(await mismatchedScope.json()).toMatchObject({ code: "LABEL_SELECTION_INVALID" });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("accepts selections immediately below and at 11,700, rejects oversized filtered and ID scopes without truncation", async () => {
    const { root, database, app } = setup();
    try {
      const cookie = await login(app, "admin");
      expect(INVENTORY_LABEL_SELECTION_MAX_ITEMS).toBe(11_700);

      const insert = database.client.query(`INSERT INTO inventory_assets
        (id,asset_code,school_unit_id,current_unit_id,category,item_name,funding_source,budget_year)
        VALUES (?, ?, 1, 1, 'IT', 'selection-limit-fixture', 'BOS', 2026)`);
      database.client.exec("BEGIN IMMEDIATE");
      try {
        for (let index = 1; index <= INVENTORY_LABEL_SELECTION_MAX_ITEMS + 1; index++) {
          const padded = String(index).padStart(5, "0");
          insert.run(`selection-limit-${padded}`, `SD-IT-LIMIT-${padded}`);
        }
        database.client.exec("COMMIT");
      } catch (error) {
        database.client.exec("ROLLBACK");
        throw error;
      }

      const ids = (database.client.query(
        "SELECT id FROM inventory_assets WHERE item_name = 'selection-limit-fixture' ORDER BY id",
      ).all() as Array<{ id: string }>).map(({ id }) => id);
      expect(ids).toHaveLength(INVENTORY_LABEL_SELECTION_MAX_ITEMS + 1);

      const filters = { search: "selection-limit-fixture", status: "ACTIVE" };
      const overFiltered = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "FILTERS",
        filters,
      }));
      expect(overFiltered.status).toBe(413);
      expect(await overFiltered.json()).toMatchObject({
        code: "LABEL_SELECTION_TOO_LARGE",
        detail: expect.stringContaining("11700"),
      });

      const retireMostRecent = (id: string) => database.client.run(
        "UPDATE inventory_assets SET status = 'RETIRED', retired_at = '2026-12-08', retired_reason = 'Synthetic boundary fixture' WHERE id = ?",
        [id],
      );
      retireMostRecent(ids[0]!);
      const atBoundary = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "FILTERS",
        filters,
      }));
      expect(atBoundary.status).toBe(200);
      const atItems = (await atBoundary.json() as { items: Array<{ id: string }>; missing_asset_ids: string[] }).items;
      expect(atItems).toHaveLength(INVENTORY_LABEL_SELECTION_MAX_ITEMS);
      expect(atItems.map(({ id }) => id)).toEqual(database.client.query(
        `SELECT id FROM inventory_assets WHERE item_name = 'selection-limit-fixture' AND status = 'ACTIVE'
         ORDER BY created_at DESC, id DESC`,
      ).all().map((row: any) => row.id));

      retireMostRecent(ids[1]!);
      const belowBoundary = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "FILTERS",
        filters,
      }));
      expect(belowBoundary.status).toBe(200);
      expect((await belowBoundary.json() as { items: Array<{ id: string }> }).items).toHaveLength(
        INVENTORY_LABEL_SELECTION_MAX_ITEMS - 1,
      );

      const exactIdBoundary = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "IDS",
        asset_ids: ids.slice(0, INVENTORY_LABEL_SELECTION_MAX_ITEMS),
      }));
      expect(exactIdBoundary.status).toBe(200);
      expect((await exactIdBoundary.json() as { items: Array<{ id: string }> }).items.map(({ id }) => id))
        .toEqual(ids.slice(0, INVENTORY_LABEL_SELECTION_MAX_ITEMS));

      const oversizedIdBoundary = await app.handle(request("POST", "/api/inventory/labels/selection-manifest", cookie, {
        scope: "IDS",
        asset_ids: ids,
      }));
      const oversizedIdError = await oversizedIdBoundary.json();
      expect(oversizedIdBoundary.status).toBe(400);
      expect(oversizedIdError).toEqual({ error: {
        code: "VALIDATION_ERROR",
        message: "Request failed schema validation.",
      } });
    } finally {
      database.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
