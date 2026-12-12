import { t, type Elysia } from "elysia";
import type { AuthContext, CurrentUser } from "../auth/service";
import { actor } from "./core";
import type { SqliteClient, SqliteBinding } from "@operatoros/db";
import {
  AssetQuery,
  InventoryLabelSelectionRequest,
  InventoryLabelSelectionManifestResponse,
  INVENTORY_LABEL_SELECTION_MAX_ITEMS,
  CreateAssetRequest,
  BatchCreateAssetRequest,
  UpdateAssetRequest,
  RetireAssetRequest,
  LabelPrintRequest,
  type LabelPrintRequestDto,
  LabelPrintPreflightResponse,
  LabelPrintContentFitError,
  LabelPrintPdfError,
  LabelPrintOperationError,
  LabelPrintConflictError,
  InventoryLabelHistoryEntry,
  InventoryLabelHistoryQuery,
  InventoryLabelHistoryResponse,
  InventoryLabelSettingsResponse,
  InventoryLabelSettingsUpdateRequest,
  LabelCalibrationRequest,
  InventoryMasterDataResponse,
  CreateAssetCategoryRequest,
  CreateFundingSourceRequest,
  UpdateInventoryMasterEntryRequest,
  ReorderInventoryMasterEntriesRequest,
  InventorySchoolUnitListResponse,
  InventoryImportPreviewResponse,
  InventoryImportCommitResponse,
  getLabelTemplate,
  getRegisteredLabelTemplates,
  paginateLabelItems,
  validateCalibrationOffsets,
  type AssetDtoType,
  type InventoryLabelSelectionRequestDto,
  type InventoryLabelSelectionFiltersDto,
  type AssetCategoryDto,
  type FundingSourceDto,
  type AssetConditionDto,
  type AssetStatusDto,
  type InventoryLabelHistoryEntryDto,
  type InventoryLabelSettingsResponseDto,
  type InventoryLabelSettingsUpdateRequestDto,
  type LabelFitDiagnosticDto,
  type LabelPreviewConsistencyErrorDto,
  type InventoryImportCommitResponseDto,
  type InventoryImportPreviewResponseDto,
} from "@operatoros/contracts/inventory";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  generateAssetLabelsPdf,
  generateCalibrationPdf,
  preflightAssetLabels,
  LabelContentFitError,
  LabelLogoPreparationError,
  INVENTORY_LABEL_LAYOUT_V2_VERSION,
  INVENTORY_LABEL_RENDERER_VERSION,
  INVENTORY_LABEL_MAX_TEXT_CODE_POINTS,
  makeLabelTextLimitDiagnostic,
  makeLabelUnsupportedGlyphDiagnostic,
  type LabelBranding,
  type LabelAssetItem,
} from "./inventory-labels";
import { parseManagedSchoolLogo, validateSchoolLogo } from "./report-branding-logo";
import { readStoredReportFile } from "./upp-report-files";
import {
  createWorkbook,
  addWorksheet,
  appendRow,
  appendRows,
  styleHeader,
  autoSizeColumns,
  writeXlsxWorkbook,
  XLSX_MIME_TYPE,
  safeExportFilename,
  EXCEL_RESOURCE_LIMITS,
} from "@operatoros/excel";
import { createAdmittedXlsxResponse, ExcelAdmissionError } from "../import/excel-admission";
import {
  createInventoryImportTemplate,
  InventoryImportWorkbookError,
  readInventoryImportWorkbook,
  validateInventoryImportWorkbook,
  type InventoryImportReferenceData,
  type ValidInventoryImportRow,
} from "./inventory-xlsx";

type Row = Record<string, any>;
type Context = any;
type InventorySummaryRow = {
  total_assets: number;
  total_value: number;
  active_count: number | null;
  retired_count: number | null;
  baik_count: number | null;
  rusak_ringan_count: number | null;
  rusak_berat_count: number | null;
};

const INVENTORY_LABEL_HISTORY_LIMIT = 500;
const INVENTORY_LABEL_HISTORY_RESPONSE_LIMIT = 20;
const INVENTORY_LABEL_MANIFEST_MAX_BYTES = 32 * 1024;
export const INVENTORY_LABEL_PDF_MAX_BYTES = 10 * 1024 * 1024;
const INVENTORY_LABEL_RENDER_MAX_ACTIVE = 2;
let activeInventoryLabelRenders = 0;

export function inventoryLabelPdfSizeIsAdmissible(byteCount: number): boolean {
  return Number.isSafeInteger(byteCount) && byteCount >= 0 && byteCount <= INVENTORY_LABEL_PDF_MAX_BYTES;
}

function acquireInventoryLabelRender(): (() => void) | null {
  if (activeInventoryLabelRenders >= INVENTORY_LABEL_RENDER_MAX_ACTIVE) return null;
  activeInventoryLabelRenders += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeInventoryLabelRenders -= 1;
  };
}

type InventoryLabelAssetManifestEntry = { id: string; asset_code: string };
type InventoryLabelGenerationKind =
  | { generationKind: "ORIGINAL"; replacementOfId: null; replacementReason: null }
  | { generationKind: "REPLACEMENT"; replacementOfId: string; replacementReason: string };

function parseInventoryLabelManifest(value: string): InventoryLabelAssetManifestEntry[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 300 || parsed.some((entry) =>
    !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || typeof entry[1] !== "string")) {
    throw new Error("INVENTORY_LABEL_HISTORY_CORRUPT");
  }
  return parsed.map(([id, asset_code]) => ({ id, asset_code }));
}

function validateInventoryLabelReplacement(
  db: SqliteClient,
  generationId: string,
  requestedAssetIds: readonly string[],
  assets: readonly LabelAssetItem[],
): { kind: "ERROR"; status: 404 | 409 | 500; detail: string } | { kind: "VALID"; sourceManifestSha256: string } {
  if (assets.length !== requestedAssetIds.length) {
    return { kind: "ERROR", status: 409, detail: "Replacement assets must still exist before labels can be generated." };
  }
  const source = db.query(
    "SELECT asset_manifest_json FROM inventory_label_generations WHERE id = ?",
  ).get(generationId) as { asset_manifest_json: string } | null;
  if (!source) return { kind: "ERROR", status: 404, detail: "The source label generation has expired or was not found." };
  try {
    const sourceAssetIds = new Set(parseInventoryLabelManifest(source.asset_manifest_json).map(({ id }) => id));
    if (requestedAssetIds.some((assetId) => !sourceAssetIds.has(assetId))) {
      return { kind: "ERROR", status: 409, detail: "Replacement labels can only include assets from the selected source generation." };
    }
  } catch {
    return { kind: "ERROR", status: 500, detail: "The source label generation is invalid." };
  }
  return {
    kind: "VALID",
    sourceManifestSha256: createHash("sha256").update(source.asset_manifest_json).digest("hex"),
  };
}

function mapInventoryLabelHistory(row: Row): InventoryLabelHistoryEntryDto {
  return {
    id: String(row.id),
    actor_id: String(row.actor_id),
    actor_role: String(row.actor_role),
    generated_at: String(row.generated_at),
    template_id: String(row.template_id),
    layout_version: String(row.layout_version),
    generation_kind: String(row.generation_kind) as "ORIGINAL" | "REPLACEMENT",
    replacement_of_id: row.replacement_of_id == null ? null : String(row.replacement_of_id),
    replacement_reason: row.replacement_reason == null ? null : String(row.replacement_reason),
    asset_manifest: parseInventoryLabelManifest(String(row.asset_manifest_json)),
    starting_index: Number(row.starting_index),
    page_count: Number(row.page_count),
    monochrome: Boolean(row.monochrome),
    cutting_guides: Boolean(row.cutting_guides),
    offset_x_mm: Number(row.offset_x_mm),
    offset_y_mm: Number(row.offset_y_mm),
    output_bytes: Number(row.output_bytes),
    output_sha256: String(row.output_sha256),
    physical_print_confirmed_at: row.physical_print_confirmed_at == null ? null : String(row.physical_print_confirmed_at),
    physical_print_confirmed_by: row.physical_print_confirmed_by == null ? null : String(row.physical_print_confirmed_by),
  };
}

function persistInventoryLabelGeneration(db: SqliteClient, user: CurrentUser, record: {
  id: string;
  generatedAt: string;
  templateId: string;
  layoutVersion: string;
  assets: LabelAssetItem[];
  startingIndex: number;
  pageCount: number;
  monochrome: boolean;
  cuttingGuides: boolean;
  offsetXmm: number;
  offsetYmm: number;
  pdfBytes: Uint8Array;
  snapshot: ResolvedLabelPrintSnapshot;
} & InventoryLabelGenerationKind): string {
  const manifest = record.assets.map(({ id, asset_code }) => [id, asset_code]);
  const manifestJson = JSON.stringify(manifest);
  if (Buffer.byteLength(manifestJson, "utf8") > INVENTORY_LABEL_MANIFEST_MAX_BYTES) {
    throw new Error("INVENTORY_LABEL_HISTORY_MANIFEST_TOO_LARGE");
  }
  if (record.pdfBytes.byteLength > INVENTORY_LABEL_PDF_MAX_BYTES) {
    throw new Error("INVENTORY_LABEL_PDF_TOO_LARGE");
  }

  const pdfSha256 = createHash("sha256").update(record.pdfBytes).digest("hex");
  const manifestSha256 = createHash("sha256").update(manifestJson).digest("hex");
  db.transaction(() => {
    const currentState = readLabelPrintStateInTransaction(db, record.snapshot.state);
    if (labelStateFingerprint(currentState, user) !== labelStateFingerprint(record.snapshot.state, user)) {
      throw new LabelPreviewStateError("LABEL_PREVIEW_STALE");
    }
    db.run(
      `INSERT INTO inventory_label_generations
        (id, actor_id, actor_role, generated_at, template_id, layout_version, generation_kind,
         replacement_of_id, replacement_reason, asset_manifest_json, starting_index, page_count,
         monochrome, cutting_guides, offset_x_mm, offset_y_mm, output_bytes, output_sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, user.username, user.role, record.generatedAt, record.templateId, record.layoutVersion,
        record.generationKind, record.replacementOfId, record.replacementReason, manifestJson,
        record.startingIndex, record.pageCount, record.monochrome, record.cuttingGuides,
        record.offsetXmm, record.offsetYmm, record.pdfBytes.byteLength, pdfSha256],
    );
    audit(db, user, "GENERATE_INVENTORY_LABEL_PDF", record.id, ["generation"], {
      generation_id: record.id,
      generation_kind: record.generationKind,
      replacement_of_id: record.replacementOfId,
      replacement_reason: record.replacementReason,
      asset_codes: record.assets.map(({ asset_code }) => asset_code),
      asset_manifest_sha256: manifestSha256,
      template_id: record.templateId,
      layout_version: record.layoutVersion,
      page_count: record.pageCount,
      starting_index: record.startingIndex,
      monochrome: record.monochrome,
      cutting_guides: record.cuttingGuides,
      output_bytes: record.pdfBytes.byteLength,
      output_sha256: pdfSha256,
    }, "view_inventory", "LOW", "INVENTORY_LABEL_GENERATION");
    db.run(
      `DELETE FROM inventory_label_generations
       WHERE id IN (
         SELECT id FROM inventory_label_generations
         ORDER BY sequence DESC LIMIT -1 OFFSET ?
       )`,
      [INVENTORY_LABEL_HISTORY_LIMIT],
    );
  }).immediate();
  return pdfSha256;
}

type LoadedLabelAssets = {
  assets: LabelAssetItem[];
  assetUnits: Array<{ id: string; schoolUnitId: number; categoryCode: string }>;
  missingAssetIds: string[];
};

function loadLabelAssets(
  db: SqliteClient,
  assetIds: readonly string[],
  template: NonNullable<ReturnType<typeof getLabelTemplate>>,
): LoadedLabelAssets {
  const placeholders = assetIds.map(() => "?").join(", ");
  const includeBrand = template.contentPreset === "standard";
  const rows = db.query(
    `SELECT a.id, a.school_unit_id, a.category AS category_code, a.asset_code, a.item_name, c.display_name AS category,
            ${includeBrand ? "a.brand" : "NULL"} AS brand,
            a.location, a.funding_source AS funding_code, f.display_name AS funding_source, a.budget_year, a.condition, u.name AS school_unit_name
     FROM inventory_assets a
     JOIN school_units u ON u.id = a.school_unit_id
     JOIN inventory_asset_categories c ON c.code = a.category
     JOIN inventory_funding_sources f ON f.code = a.funding_source
     WHERE a.id IN (${placeholders})`,
  ).all(...assetIds) as Row[];
  const assetMap = new Map(rows.map((row) => [String(row.id), row]));
  const assets = assetIds.flatMap((id) => {
    const row = assetMap.get(id);
    return row ? [{
      id: String(row.id),
      asset_code: String(row.asset_code),
      item_name: String(row.item_name),
      school_unit_name: String(row.school_unit_name),
      category: String(row.category),
      funding_code: String(row.funding_code),
      brand: row.brand ? String(row.brand) : null,
      location: row.location ? String(row.location) : null,
      funding_source: String(row.funding_source),
      budget_year: Number(row.budget_year),
      condition: String(row.condition),
    }] : [];
  });
  const assetUnits = assetIds.flatMap((id) => {
    const row = assetMap.get(id);
    return row ? [{ id, schoolUnitId: Number(row.school_unit_id), categoryCode: String(row.category_code) }] : [];
  });
  const missingAssetIds = [...new Set(assetIds.filter((id) => !assetMap.has(id)))];
  return { assets, assetUnits, missingAssetIds };
}

function labelTextLimitDiagnostics(
  db: SqliteClient,
  assetIds: readonly string[],
  template: NonNullable<ReturnType<typeof getLabelTemplate>>,
): LabelFitDiagnosticDto[] {
  const placeholders = assetIds.map(() => "?").join(", ");
  const includeBrand = template.contentPreset === "standard";
  const rows = db.query(
    `SELECT a.id, a.asset_code,
            length(a.asset_code) AS asset_code_length, instr(a.asset_code, char(0)) > 0 AS asset_code_has_nul,
            length(a.item_name) AS item_name_length, instr(a.item_name, char(0)) > 0 AS item_name_has_nul,
            ${includeBrand ? "length(a.brand) AS brand_length, instr(a.brand, char(0)) > 0 AS brand_has_nul," : ""}
            length(a.location) AS location_length, instr(a.location, char(0)) > 0 AS location_has_nul,
            length(u.name) AS school_unit_name_length, instr(u.name, char(0)) > 0 AS school_unit_name_has_nul,
            length(f.display_name) AS funding_source_length, instr(f.display_name, char(0)) > 0 AS funding_source_has_nul
     FROM inventory_assets a
     JOIN school_units u ON u.id = a.school_unit_id
     JOIN inventory_asset_categories c ON c.code = a.category
     JOIN inventory_funding_sources f ON f.code = a.funding_source
     WHERE a.id IN (${placeholders})`,
  ).all(...assetIds) as Row[];
  const fields: Array<[LabelFitDiagnosticDto["field"], string, string]> = [
    ["asset_code", "asset_code_length", "asset_code_has_nul"],
    ["item_name", "item_name_length", "item_name_has_nul"],
    ...(includeBrand ? [["brand", "brand_length", "brand_has_nul"] as [LabelFitDiagnosticDto["field"], string, string]] : []),
    ["location", "location_length", "location_has_nul"],
    ["school_unit_name", "school_unit_name_length", "school_unit_name_has_nul"],
    ["funding_source", "funding_source_length", "funding_source_has_nul"],
  ];
  const diagnostics: LabelFitDiagnosticDto[] = [];
  for (const row of rows) {
    for (const [field, lengthKey, nulKey] of fields) {
      const length = row[lengthKey];
      if (Number(row[nulKey]) === 1) {
        diagnostics.push(makeLabelUnsupportedGlyphDiagnostic(String(row.id), String(row.asset_code), template, field));
      } else if (length !== null && Number(length) > INVENTORY_LABEL_MAX_TEXT_CODE_POINTS) {
        diagnostics.push(makeLabelTextLimitDiagnostic(String(row.id), String(row.asset_code), template, field));
      }
    }
  }
  return diagnostics;
}

class LabelBrandingUnavailableError extends Error {
  constructor() {
    super("INVENTORY_LABEL_BRANDING_UNAVAILABLE");
    this.name = "LabelBrandingUnavailableError";
  }
}

class LabelLogoRequiredError extends Error {
  constructor() {
    super("INVENTORY_LABEL_LOGO_REQUIRED");
    this.name = "LabelLogoRequiredError";
  }
}

class LabelBrandingChangedError extends Error {
  constructor() {
    super("INVENTORY_LABEL_BRANDING_CHANGED");
    this.name = "LabelBrandingChangedError";
  }
}

type InventoryLabelSettings = InventoryLabelSettingsResponseDto;

type InventoryLabelBrandingConfig = {
  id: number;
  school_name: string;
  logo_path?: string | null;
};

function getInventoryLabelSettings(db: SqliteClient): InventoryLabelSettings {
  const row = db.query(
    "SELECT layout_version, header_mode, updated_at FROM inventory_label_settings WHERE id = 1",
  ).get() as { layout_version: InventoryLabelSettingsResponseDto["layout_version"]; header_mode: InventoryLabelSettingsResponseDto["header_mode"]; updated_at: string } | null;
  if (!row) throw new Error("INVENTORY_LABEL_SETTINGS_MISSING");
  return { layout_version: row.layout_version, header_mode: row.header_mode, updated_at: String(row.updated_at) };
}

function readInventoryLabelBrandingConfig(
  db: SqliteClient,
  settings: Pick<InventoryLabelSettings, "layout_version" | "header_mode">,
): InventoryLabelBrandingConfig | null {
  const isNameOnly = settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION && settings.header_mode === "NAME_ONLY";
  const row = db.query(
    `SELECT id, school_name${isNameOnly ? "" : ", logo_path"}
     FROM report_branding_configs ORDER BY is_default DESC, id ASC LIMIT 1`,
  ).get() as { id: number; school_name: string | null; logo_path?: string | null } | null;
  if (!row) return null;
  return {
    id: Number(row.id),
    school_name: String(row.school_name ?? ""),
    ...(isNameOnly ? {} : { logo_path: row.logo_path ?? null }),
  };
}

function sameInventoryLabelBrandingConfig(
  left: InventoryLabelBrandingConfig | null,
  right: InventoryLabelBrandingConfig | null,
  settings: Pick<InventoryLabelSettings, "layout_version" | "header_mode">,
): boolean {
  if (left === null || right === null) return left === right;
  if (left.id !== right.id || left.school_name !== right.school_name) return false;
  return settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION && settings.header_mode === "NAME_ONLY"
    ? true
    : left.logo_path === right.logo_path;
}

async function loadInventoryLabelBranding(
  db: SqliteClient,
  storageDir: string | undefined,
  settings: Pick<InventoryLabelSettings, "layout_version" | "header_mode">,
  configured = readInventoryLabelBrandingConfig(db, settings),
): Promise<LabelBranding | undefined> {
  const isV2 = settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION;
  const isNameOnly = isV2 && settings.header_mode === "NAME_ONLY";
  if (!configured) {
    if (!isV2) return undefined;
    if (settings.header_mode === "LOGO_ONLY") throw new LabelLogoRequiredError();
    throw new LabelBrandingUnavailableError();
  }

  const institutionName = String(configured.school_name ?? "");
  if (isV2 && settings.header_mode !== "LOGO_ONLY" && !institutionName.trim()) {
    throw new LabelBrandingUnavailableError();
  }
  const branding: LabelBranding = {};
  if (!isV2 || settings.header_mode !== "LOGO_ONLY") branding.institutionName = institutionName;
  if (isNameOnly) return branding;

  let logo: ReturnType<typeof parseManagedSchoolLogo>;
  try { logo = parseManagedSchoolLogo(configured.logo_path); }
  catch { throw new LabelBrandingUnavailableError(); }
  if (isV2 && typeof configured.logo_path === "string" && configured.logo_path.trim() && !logo) {
    throw new LabelBrandingUnavailableError();
  }
  if (isV2 && settings.header_mode === "LOGO_ONLY" && !logo) throw new LabelLogoRequiredError();
  if (logo) {
    if (!storageDir) throw new LabelBrandingUnavailableError();
    try {
      const bytes = readStoredReportFile(storageDir, logo);
      await validateSchoolLogo(bytes, logo.mimeType);
      branding.logo = {
        format: logo.mimeType === "image/png" ? "png" : "jpg",
        bytes,
      };
    } catch {
      throw new LabelBrandingUnavailableError();
    }
  }
  return branding;
}

type NormalizedLabelPrintRequest = {
  body: LabelPrintRequestDto;
  template: NonNullable<ReturnType<typeof getLabelTemplate>>;
  startingIndex: number;
  offsetXmm: number;
  offsetYmm: number;
  monochrome: boolean;
  cuttingGuides: boolean;
  generation: InventoryLabelGenerationKind;
};

type LabelPrintState = NormalizedLabelPrintRequest & {
  settings: InventoryLabelSettings;
  assets: LabelAssetItem[];
  assetUnits: Array<{ id: string; schoolUnitId: number; categoryCode: string }>;
  missingAssetIds: string[];
  textLimitDiagnostics: LabelFitDiagnosticDto[];
  brandingConfig: InventoryLabelBrandingConfig | null;
  sourceManifestSha256: string | null;
  replacementError: { status: 404 | 409 | 500; detail: string } | null;
};

type ResolvedLabelPrintSnapshot = {
  state: LabelPrintState;
  branding: LabelBranding | undefined;
  fingerprint: string;
};

function normalizeLabelPrintRequest(body: LabelPrintRequestDto):
  | { kind: "INVALID"; status: 400; detail: string }
  | { kind: "VALID"; request: NormalizedLabelPrintRequest } {
  const template = getLabelTemplate(body.template_id);
  if (!template) return { kind: "INVALID", status: 400, detail: `Unknown label template: ${body.template_id}` };

  const startingIndex = body.starting_index ?? 0;
  if (startingIndex < 0 || startingIndex >= template.slotsPerPage) {
    return {
      kind: "INVALID",
      status: 400,
      detail: `Invalid starting_index ${startingIndex} for template ${template.id} (valid: 0..${template.slotsPerPage - 1})`,
    };
  }

  const offsetXmm = body.offset_x_mm ?? template.defaultOffsetXMm;
  const offsetYmm = body.offset_y_mm ?? template.defaultOffsetYMm;
  try {
    validateCalibrationOffsets(template, offsetXmm, offsetYmm);
  } catch (error) {
    return { kind: "INVALID", status: 400, detail: error instanceof Error ? error.message : "Invalid label calibration offsets." };
  }

  let generation: InventoryLabelGenerationKind = {
    generationKind: "ORIGINAL",
    replacementOfId: null,
    replacementReason: null,
  };
  if (body.replacement) {
    const reason = body.replacement.reason.trim();
    if (!reason || reason.length > 240) {
      return { kind: "INVALID", status: 400, detail: "A replacement reason of 1 to 240 characters is required." };
    }
    generation = {
      generationKind: "REPLACEMENT",
      replacementOfId: body.replacement.generation_id,
      replacementReason: reason,
    };
  }

  return {
    kind: "VALID",
    request: {
      body,
      template,
      startingIndex,
      offsetXmm,
      offsetYmm,
      monochrome: body.monochrome ?? false,
      cuttingGuides: template.supportsCuttingGuides && (body.cutting_guides ?? template.defaultCuttingGuides),
      generation,
    },
  };
}

function readLabelPrintStateInTransaction(db: SqliteClient, request: NormalizedLabelPrintRequest): LabelPrintState {
  const settings = getInventoryLabelSettings(db);
  const textLimitDiagnostics = labelTextLimitDiagnostics(db, request.body.asset_ids, request.template);
  const loaded = loadLabelAssets(db, request.body.asset_ids, request.template);
  let sourceManifestSha256: string | null = null;
  let replacementError: LabelPrintState["replacementError"] = null;
  if (request.body.replacement && loaded.missingAssetIds.length === 0) {
    const validation = validateInventoryLabelReplacement(
      db,
      request.body.replacement.generation_id,
      request.body.asset_ids,
      loaded.assets,
    );
    if (validation.kind === "ERROR") replacementError = validation;
    else sourceManifestSha256 = validation.sourceManifestSha256;
  }
  return {
    ...request,
    settings,
    assets: loaded.assets,
    assetUnits: loaded.assetUnits,
    missingAssetIds: loaded.missingAssetIds,
    textLimitDiagnostics,
    brandingConfig: readInventoryLabelBrandingConfig(db, settings),
    sourceManifestSha256,
    replacementError,
  };
}

function readLabelPrintState(db: SqliteClient, request: NormalizedLabelPrintRequest): LabelPrintState {
  return db.transaction(() => readLabelPrintStateInTransaction(db, request)).deferred();
}

function labelPrintStatePayload(state: LabelPrintState, user: CurrentUser) {
  const nameOnly = state.settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION && state.settings.header_mode === "NAME_ONLY";
  const geometry = state.template;
  return {
    rendererVersion: INVENTORY_LABEL_RENDERER_VERSION,
    actor: { username: user.username, role: user.role },
    request: {
      assetIds: state.body.asset_ids,
      templateId: state.template.id,
      startingIndex: state.startingIndex,
      offsetXmm: state.offsetXmm,
      offsetYmm: state.offsetYmm,
      monochrome: state.monochrome,
      cuttingGuides: state.cuttingGuides,
    },
    settings: {
      layoutVersion: state.settings.layout_version,
      headerMode: state.settings.header_mode,
      updatedAt: state.settings.updated_at,
    },
    branding: state.brandingConfig
      ? {
        id: state.brandingConfig.id,
        schoolName: state.brandingConfig.school_name,
        logoReference: nameOnly ? "ignored-by-name-only" : state.brandingConfig.logo_path ?? null,
      }
      : null,
    assets: state.assets.map((asset, index) => ({
      ...asset,
      schoolUnitId: state.assetUnits[index]?.schoolUnitId,
      categoryCode: state.assetUnits[index]?.categoryCode,
    })),
    template: {
      id: geometry.id,
      family: geometry.family,
      contentPreset: geometry.contentPreset,
      pageWidthMm: geometry.pageWidthMm,
      pageHeightMm: geometry.pageHeightMm,
      orientation: geometry.orientation,
      labelWidthMm: geometry.labelWidthMm,
      labelHeightMm: geometry.labelHeightMm,
      safeInsetMm: geometry.safeInsetMm,
      supportsCuttingGuides: geometry.supportsCuttingGuides,
      slots: geometry.slots,
    },
    generation: {
      kind: state.generation.generationKind,
      replacementOfId: state.generation.replacementOfId,
      replacementReason: state.generation.replacementReason,
      sourceManifestSha256: state.sourceManifestSha256,
    },
  };
}

function labelStateFingerprint(state: LabelPrintState, user: CurrentUser): string {
  return createHash("sha256").update(JSON.stringify(labelPrintStatePayload(state, user))).digest("hex");
}

function labelPrintSnapshotFingerprint(
  state: LabelPrintState,
  branding: LabelBranding | undefined,
  user: CurrentUser,
): string {
  const nameOnly = state.settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION && state.settings.header_mode === "NAME_ONLY";
  const logo = nameOnly
    ? { state: "ignored" }
    : branding?.logo
      ? {
        state: "managed",
        mimeType: branding.logo.format === "png" ? "image/png" : "image/jpeg",
        byteCount: branding.logo.bytes.byteLength,
        sha256: createHash("sha256").update(branding.logo.bytes).digest("hex"),
      }
      : { state: "none" };
  return createHash("sha256").update(JSON.stringify({ state: labelPrintStatePayload(state, user), logo })).digest("hex");
}

class LabelPreviewStateError extends Error {
  constructor(readonly code: "LABEL_PREVIEW_INVALID" | "LABEL_PREVIEW_STALE") {
    super(code);
  }
}

async function resolveLabelPrintSnapshot(
  db: SqliteClient,
  storageDir: string | undefined,
  request: NormalizedLabelPrintRequest,
  user: CurrentUser,
  state = readLabelPrintState(db, request),
): Promise<ResolvedLabelPrintSnapshot> {
  const branding = await loadInventoryLabelBranding(db, storageDir, state.settings, state.brandingConfig);
  if (labelStateFingerprint(readLabelPrintState(db, request), user) !== labelStateFingerprint(state, user)) {
    throw new LabelPreviewStateError("LABEL_PREVIEW_STALE");
  }
  return { state, branding, fingerprint: labelPrintSnapshotFingerprint(state, branding, user) };
}

function issueLabelPreviewToken(fingerprint: string, user: CurrentUser, secret: string): string {
  const signature = createHmac("sha256", secret)
    .update(`operatoros:inventory-label-preview:v1:${user.username}:${user.role}:${fingerprint}`)
    .digest("base64url");
  return `${fingerprint}.${signature}`;
}

function validateLabelPreviewToken(
  token: string | undefined,
  snapshot: ResolvedLabelPrintSnapshot,
  user: CurrentUser,
  secret: string,
  required: boolean,
): LabelPreviewConsistencyErrorDto | null {
  if (!token) {
    return required
      ? { code: "LABEL_PREVIEW_REQUIRED", detail: "Preview these labels before final generation." }
      : null;
  }
  const [fingerprint, signature, extra] = token.split(".");
  if (extra !== undefined || !fingerprint || !/^[a-f0-9]{64}$/.test(fingerprint) || !signature || !/^[A-Za-z0-9_-]{43}$/.test(signature)) {
    return { code: "LABEL_PREVIEW_INVALID", detail: "The label preview could not be verified. Create a new preview." };
  }
  const expected = createHmac("sha256", secret)
    .update(`operatoros:inventory-label-preview:v1:${user.username}:${user.role}:${fingerprint}`)
    .digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.byteLength !== expected.byteLength || !timingSafeEqual(actual, expected)) {
    return { code: "LABEL_PREVIEW_INVALID", detail: "The label preview could not be verified. Create a new preview." };
  }
  if (fingerprint !== snapshot.fingerprint) {
    return { code: "LABEL_PREVIEW_STALE", detail: "Label inputs changed after preview. Review a new visual preview before generating the PDF." };
  }
  return null;
}

function labelPreviewStateErrorResponse(set: any, error: LabelPreviewStateError): LabelPreviewConsistencyErrorDto {
  set.status = 409;
  return error.code === "LABEL_PREVIEW_STALE"
    ? { code: error.code, detail: "Label inputs changed during preview preparation. Create a new preview." }
    : { code: error.code, detail: "The label preview could not be verified. Create a new preview." };
}

function inventoryLabelPdfOptions(snapshot: ResolvedLabelPrintSnapshot) {
  const { state, branding } = snapshot;
  return {
    templateId: state.template.id,
    layoutVersion: state.settings.layout_version,
    headerMode: state.settings.header_mode,
    startingIndex: state.startingIndex,
    offsetXmm: state.offsetXmm,
    offsetYmm: state.offsetYmm,
    monochrome: state.monochrome,
    cuttingGuides: state.cuttingGuides,
    branding,
  };
}

function assertLabelSnapshotCurrent(db: SqliteClient, snapshot: ResolvedLabelPrintSnapshot, user: CurrentUser): void {
  const current = readLabelPrintState(db, snapshot.state);
  if (labelStateFingerprint(current, user) !== labelStateFingerprint(snapshot.state, user)) {
    throw new LabelPreviewStateError("LABEL_PREVIEW_STALE");
  }
}

function inventoryLabelManifestByteLength(assets: readonly LabelAssetItem[]): number {
  return Buffer.byteLength(JSON.stringify(assets.map(({ id, asset_code }) => [id, asset_code])), "utf8");
}

function mapInventoryLabelPreflight(
  snapshot: ResolvedLabelPrintSnapshot,
  preflight: Awaited<ReturnType<typeof preflightAssetLabels>>,
  previewToken?: string,
) {
  const { state } = snapshot;
  const pages = preflight.pages;
  return {
    layout_version: state.settings.layout_version,
    header_mode: state.settings.header_mode,
    template: {
      id: state.template.id,
      name: state.template.name,
      family: state.template.family,
      columns: state.template.columns,
      rows: state.template.rows,
      slots_per_page: state.template.slotsPerPage,
      page_width_mm: state.template.pageWidthMm,
      page_height_mm: state.template.pageHeightMm,
      orientation: state.template.orientation,
      label_width_mm: state.template.labelWidthMm,
      label_height_mm: state.template.labelHeightMm,
      supports_cutting_guides: state.template.supportsCuttingGuides,
      verification_status: state.template.verificationStatus,
    },
    total_assets: state.assets.length,
    starting_index: state.startingIndex,
    total_pages: pages.length,
    fits: preflight.fits && state.missingAssetIds.length === 0,
    ...(previewToken ? { preview_token: previewToken } : {}),
    missing_asset_ids: state.missingAssetIds,
    diagnostics: preflight.diagnostics,
    items: pages.flatMap((page) => page.slots.map(({ slot, item: asset }) => ({
      page_number: page.pageNumber,
      slot_index: slot.index,
      asset_code: asset.asset_code,
      item_name: asset.item_name,
      school_unit_name: asset.school_unit_name,
    }))),
    pages: pages.map((page) => ({
      page_number: page.pageNumber,
      start_slot: page.startSlot,
      labels_on_page: page.slots.length,
      labels: page.slots.map(({ slot, item: asset }) => ({
        slot_index: slot.index,
        asset_code: asset.asset_code,
        item_name: asset.item_name,
        school_unit_name: asset.school_unit_name,
      })),
    })),
  };
}

function failUnavailableLabelBranding(set: any, error: unknown) {
  if (error instanceof LabelLogoRequiredError) {
    set.status = 409;
    return { detail: "LOGO_ONLY requires a valid managed school logo. Configure one in Settings or choose another header mode." };
  }
  if (!(error instanceof LabelBrandingUnavailableError) && !(error instanceof LabelLogoPreparationError)) return null;
  set.status = 503;
  return { detail: "Configured school branding is unavailable. Check Settings before printing labels." };
}

function inTransaction<T>(db: SqliteClient, fn: () => T): T {
  db.run("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.run("COMMIT");
    return result;
  } catch (err) {
    db.run("ROLLBACK");
    throw err;
  }
}

function deriveSchoolUnitPrefix(name: string): string {
  const upper = name.toUpperCase().trim();
  if (upper.includes("SD")) return "SD";
  if (upper.includes("SMP")) return "SMP";
  if (upper.includes("SMA")) return "SMA";
  if (upper.includes("SMK")) return "SMK";
  if (upper.includes("TK")) return "TK";
  const cleaned = upper.replace(/[^A-Z0-9]/g, "");
  return cleaned.slice(0, 4) || "ASET";
}

function workbookDateValue(value: unknown, dateOnly = false): Date | string | null {
  if (value == null || value === "") return null;
  const stored = String(value);
  const date = new Date(dateOnly ? `${stored}T00:00:00.000Z` : stored);
  return Number.isNaN(date.getTime()) ? stored : date;
}

function allocateSequences(
  client: SqliteClient,
  unitName: string,
  category: string,
  count: number,
): number[] {
  const prefix = deriveSchoolUnitPrefix(unitName);
  const codePrefix = `${prefix}-${category}-`;
  const existingRow = client
    .query(
      `SELECT COALESCE(MAX(CAST(substr(asset_code, ?) AS INTEGER)), 0) AS max_seq
       FROM inventory_assets
       WHERE category = ?
         AND asset_code LIKE ? || '%'
         AND length(substr(asset_code, ?)) > 0
         AND substr(asset_code, ?) NOT GLOB '*[^0-9]*'`,
    )
    .get(
      codePrefix.length + 1,
      category,
      codePrefix,
      codePrefix.length + 1,
      codePrefix.length + 1,
    ) as { max_seq: number } | null;

  const assetHighWaterMark = existingRow ? Number(existingRow.max_seq) : 0;
  const row = client
    .query(
      `INSERT INTO inventory_prefix_sequences (prefix, category, last_sequence)
       VALUES (?, ?, ? + ?)
       ON CONFLICT(prefix, category) DO UPDATE SET
         last_sequence = MAX(inventory_prefix_sequences.last_sequence, excluded.last_sequence - ?) + ?,
         updated_at = CURRENT_TIMESTAMP
       RETURNING last_sequence`,
    )
    .get(prefix, category, assetHighWaterMark, count, count, count) as { last_sequence: number };

  const end = Number(row.last_sequence);
  const start = end - count + 1;
  const result: number[] = [];
  for (let s = start; s <= end; s++) {
    result.push(s);
  }
  return result;
}

class InventoryIdempotencyConflictError extends Error {
  constructor() {
    super("Idempotency-Key was already used with a different payload");
  }
}

class InventoryIdempotencyResponseTooLargeError extends Error {
  constructor() {
    super("Idempotency-Key response exceeds the 64 KiB receipt limit");
  }
}

class InventoryIdempotencyCapacityError extends Error {
  constructor() {
    super("Idempotency receipt capacity is full; retry after existing receipts expire");
  }
}

const INVENTORY_IDEMPOTENCY_RETENTION_HOURS = 24;
const INVENTORY_IDEMPOTENCY_RETENTION_MODIFIER = `-${INVENTORY_IDEMPOTENCY_RETENTION_HOURS} hours`;
const MAX_INVENTORY_IDEMPOTENCY_RESPONSE_BYTES = 64 * 1024;
const MAX_ACTIVE_INVENTORY_IDEMPOTENCY_RECEIPTS = 512;
const INVENTORY_IDEMPOTENCY_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

function readIdempotencyKey(request?: Request): { key: string | null; invalid: boolean } {
  const raw = request?.headers?.get("idempotency-key");
  if (raw == null) return { key: null, invalid: false };
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return { key: null, invalid: true };
  return { key: trimmed, invalid: false };
}

function canonicalizePayload(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(canonicalizePayload);
  if (payload !== null && typeof payload === "object") {
    return Object.fromEntries(
      Object.keys(payload)
        .sort()
        .map((key) => [key, canonicalizePayload((payload as Record<string, unknown>)[key])]),
    );
  }
  return payload;
}

function canonicalPayloadHash(payload: unknown): string {
  const serialized = JSON.stringify(canonicalizePayload(payload));
  if (serialized === undefined) throw new Error("Validated idempotency payload is not JSON serializable");
  return createHash("sha256").update(serialized).digest("hex");
}

function legacyPayloadHash(payload: unknown): string {
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) throw new Error("Validated idempotency payload is not JSON serializable");
  return createHash("sha256").update(serialized).digest("hex");
}

function serializeIdempotencyResponse(response: unknown): string {
  const serialized = JSON.stringify(response);
  if (serialized === undefined || new TextEncoder().encode(serialized).byteLength > MAX_INVENTORY_IDEMPOTENCY_RESPONSE_BYTES) {
    throw new InventoryIdempotencyResponseTooLargeError();
  }
  return serialized;
}

function purgeExpiredIdempotencyResults(db: SqliteClient): void {
  db.run(
    "DELETE FROM inventory_idempotency_keys WHERE created_at <= datetime('now', ?)",
    [INVENTORY_IDEMPOTENCY_RETENTION_MODIFIER],
  );
}

function assertIdempotencyCapacity(db: SqliteClient): void {
  purgeExpiredIdempotencyResults(db);
  const row = db.query(
    `SELECT COUNT(*) AS count FROM inventory_idempotency_keys
     WHERE created_at > datetime('now', ?)`,
  ).get(INVENTORY_IDEMPOTENCY_RETENTION_MODIFIER) as { count: number };
  if (Number(row.count) >= MAX_ACTIVE_INVENTORY_IDEMPOTENCY_RECEIPTS) {
    throw new InventoryIdempotencyCapacityError();
  }
}

function findIdempotencyResult({
  db,
  actorId,
  operation,
  key,
  payloadHash,
  legacyHash,
}: {
  db: SqliteClient;
  actorId: string;
  operation: string;
  key: string;
  payloadHash: string;
  legacyHash: string;
}): { status: number; response: unknown } | null {
  purgeExpiredIdempotencyResults(db);
  const existing = db.query(
    `SELECT payload_sha256, response_status, response_json
     FROM inventory_idempotency_keys
     WHERE actor_id = ? AND operation = ? AND idempotency_key = ?
       AND created_at > datetime('now', ?)`,
  ).get(actorId, operation, key, INVENTORY_IDEMPOTENCY_RETENTION_MODIFIER) as { payload_sha256: string; response_status: number; response_json: string } | null;
  if (!existing) return null;
  if (existing.payload_sha256 !== payloadHash && existing.payload_sha256 !== legacyHash) {
    throw new InventoryIdempotencyConflictError();
  }
  const response: unknown = JSON.parse(existing.response_json);
  return { status: existing.response_status, response };
}

function audit(
  db: SqliteClient,
  user: CurrentUser,
  operation: string,
  reference: string,
  changedFields: string[],
  metadata: Record<string, any>,
  capability: string = "manage_inventory",
  riskLevel: "LOW" | "MEDIUM" | "HIGH" = "MEDIUM",
  entityType: string = "INVENTORY_ASSET",
) {
  db.run(
    `INSERT INTO operations_audit_events
      (event_id, actor_id, actor_role, capability, entity_type, entity_reference, operation, risk_level, source, success, changed_fields, metadata, schema_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'API', 1, ?, ?, '1')`,
    [
      randomUUID(),
      user.username,
      user.role,
      capability,
      entityType,
      reference,
      operation,
      riskLevel,
      JSON.stringify(changedFields),
      JSON.stringify(metadata),
    ],
  );
}

function auditTelemetry(
  db: SqliteClient,
  user: CurrentUser,
  operation: string,
  reference: string,
  changedFields: string[],
  metadata: Record<string, any>,
  capability: string,
  riskLevel: "LOW" | "MEDIUM" | "HIGH" = "LOW",
  entityType: string = "INVENTORY_ASSET",
) {
  try {
    audit(db, user, operation, reference, changedFields, metadata, capability, riskLevel, entityType);
  } catch (err) {
    console.error("[INVENTORY_TELEMETRY_ERROR]", err);
  }
}

function normalizeMasterName(value: string): { displayName: string; normalizedName: string } | null {
  const displayName = value.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!displayName || displayName.length > 80) return null;
  return { displayName, normalizedName: displayName.toLowerCase() };
}

function isUniqueConstraintError(error: unknown): boolean {
  return String((error as { message?: unknown })?.message ?? error).includes("UNIQUE constraint failed");
}

function masterRows(db: SqliteClient, table: "inventory_asset_categories" | "inventory_funding_sources") {
  const referenceSql = table === "inventory_asset_categories"
    ? "EXISTS (SELECT 1 FROM inventory_assets a WHERE a.category = m.code) OR EXISTS (SELECT 1 FROM inventory_asset_sequences s WHERE s.category = m.code) OR EXISTS (SELECT 1 FROM inventory_prefix_sequences ps WHERE ps.category = m.code)"
    : "EXISTS (SELECT 1 FROM inventory_assets a WHERE a.funding_source = m.code)";
  return db.query(
    `SELECT m.code, m.display_name AS name, m.is_active, m.sort_order,
            NOT (${referenceSql}) AS can_delete
       FROM ${table} m
      ORDER BY m.sort_order, m.display_name COLLATE NOCASE, m.code`,
  ).all() as Array<{ code: string; name: string; is_active: number; sort_order: number; can_delete: number }>;
}

function masterDto(row: { code: string; name: string; is_active: number; sort_order: number; can_delete: number }) {
  return {
    code: String(row.code),
    name: String(row.name),
    is_active: Boolean(row.is_active),
    sort_order: Number(row.sort_order),
    can_delete: Boolean(row.can_delete),
  };
}

function requireActiveMaster(
  db: SqliteClient,
  table: "inventory_asset_categories" | "inventory_funding_sources",
  code: string,
  currentCode?: string,
): string {
  const row = db.query(`SELECT display_name, is_active FROM ${table} WHERE code = ?`).get(code) as { display_name: string; is_active: number } | null;
  if (!row || (!row.is_active && code !== currentCode)) {
    throw new Error(table === "inventory_asset_categories" ? "CATEGORY_NOT_ACTIVE" : "FUNDING_SOURCE_NOT_ACTIVE");
  }
  return String(row.display_name);
}

function inactiveMasterError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? error);
  return message === "CATEGORY_NOT_ACTIVE" || message === "FUNDING_SOURCE_NOT_ACTIVE";
}

function inventoryImportReferences(db: SqliteClient): InventoryImportReferenceData {
  const schoolUnits = db.query(
    "SELECT id, name, status FROM school_units ORDER BY name COLLATE NOCASE, id",
  ).all() as InventoryImportReferenceData["schoolUnits"];
  const categories = db.query(
    "SELECT code, display_name AS name FROM inventory_asset_categories WHERE is_active = 1 ORDER BY sort_order, code",
  ).all() as InventoryImportReferenceData["categories"];
  const fundingSources = db.query(
    "SELECT code, display_name AS name FROM inventory_funding_sources WHERE is_active = 1 ORDER BY sort_order, code",
  ).all() as InventoryImportReferenceData["fundingSources"];
  return { schoolUnits, categories, fundingSources };
}

type InventoryImportReceipt = Pick<InventoryImportCommitResponseDto, "created_count" | "asset_codes">;

function previousInventoryImport(db: SqliteClient, fileSha256: string): InventoryImportReceipt | null {
  const row = db.query(
    `SELECT metadata FROM operations_audit_events
     WHERE entity_type = 'INVENTORY_ASSET_IMPORT'
       AND operation = 'IMPORT_INVENTORY_XLSX'
       AND entity_reference = ?
       AND success = 1
     ORDER BY occurred_at DESC, id DESC LIMIT 1`,
  ).get(fileSha256) as { metadata: string } | null;
  if (!row) return null;

  try {
    const metadata: unknown = JSON.parse(row.metadata);
    if (metadata && typeof metadata === "object" && "created_count" in metadata && "asset_codes" in metadata) {
      const receipt = metadata as { created_count: unknown; asset_codes: unknown };
      if (Number.isSafeInteger(receipt.created_count) && Array.isArray(receipt.asset_codes) && receipt.asset_codes.every((code) => typeof code === "string")) {
        return { created_count: Number(receipt.created_count), asset_codes: receipt.asset_codes };
      }
    }
  } catch {
    // Fail closed when an existing idempotency record cannot be trusted.
  }
  throw new Error("INVENTORY_IMPORT_REPLAY_RECORD_INVALID");
}

function importIssues(validation: ReturnType<typeof validateInventoryImportWorkbook>): InventoryImportPreviewResponseDto["issues"] {
  return validation.rows.flatMap((row) => row.kind === "invalid"
    ? [{ row_number: row.rowNumber, item_name: row.itemName, errors: row.errors }]
    : []);
}

function writeInventoryImportAudit(
  db: SqliteClient,
  user: CurrentUser,
  fileSha256: string,
  receipt: InventoryImportReceipt,
): void {
  db.run(
    `INSERT INTO operations_audit_events
      (event_id, actor_id, actor_role, capability, entity_type, entity_reference, operation, risk_level, source, success, changed_fields, metadata, schema_version)
     VALUES (?, ?, ?, 'manage_inventory', 'INVENTORY_ASSET_IMPORT', ?, 'IMPORT_INVENTORY_XLSX', 'MEDIUM', 'API', 1, ?, ?, '1')`,
    [
      randomUUID(),
      user.username,
      user.role,
      fileSha256,
      JSON.stringify(["inventory_assets", "asset_sequences"]),
      JSON.stringify(receipt),
    ],
  );
}

function mapRowToAssetDto(row: Row): AssetDtoType {
  return {
    id: String(row.id),
    asset_code: String(row.asset_code),
    school_unit_id: Number(row.school_unit_id),
    school_unit_name: String(row.school_unit_name || ""),
    current_unit_id: row.current_unit_id != null ? Number(row.current_unit_id) : Number(row.school_unit_id),
    current_unit_name: row.current_unit_name ? String(row.current_unit_name) : String(row.school_unit_name || ""),
    category: row.category as AssetCategoryDto,
    category_name: String(row.category_name || row.category),
    item_name: String(row.item_name),
    brand: row.brand ? String(row.brand) : null,
    model: row.model ? String(row.model) : null,
    serial_number: row.serial_number ? String(row.serial_number) : null,
    location: row.location ? String(row.location) : null,
    funding_source: row.funding_source as FundingSourceDto,
    funding_source_name: String(row.funding_source_name || row.funding_source),
    budget_year: Number(row.budget_year),
    arkas_account_code: row.arkas_account_code ? String(row.arkas_account_code) : null,
    purchase_document_reference: row.purchase_document_reference ? String(row.purchase_document_reference) : null,
    acquisition_date: row.acquisition_date ? String(row.acquisition_date) : null,
    price: row.price != null ? Number(row.price) : null,
    condition: row.condition as AssetConditionDto,
    status: row.status as AssetStatusDto,
    retired_at: row.retired_at ? String(row.retired_at) : null,
    retired_reason: row.retired_reason ? String(row.retired_reason) : null,
    notes: row.notes ? String(row.notes) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function inventoryAssetWhere(query: InventoryLabelSelectionFiltersDto): {
  whereClause: string;
  params: SqliteBinding[];
} {
  const conditions = ["1=1"];
  const params: SqliteBinding[] = [];
  if (query.school_unit_id) {
    conditions.push("(a.school_unit_id = ? OR a.current_unit_id = ?)");
    params.push(Number(query.school_unit_id), Number(query.school_unit_id));
  }
  if (query.current_unit_id) {
    conditions.push("a.current_unit_id = ?");
    params.push(Number(query.current_unit_id));
  }
  if (query.category) {
    conditions.push("a.category = ?");
    params.push(query.category);
  }
  if (query.funding_source) {
    conditions.push("a.funding_source = ?");
    params.push(query.funding_source);
  }
  if (query.condition) {
    conditions.push("a.condition = ?");
    params.push(query.condition);
  }
  if (query.status) {
    conditions.push("a.status = ?");
    params.push(query.status);
  }
  if (query.budget_year) {
    conditions.push("a.budget_year = ?");
    params.push(Number(query.budget_year));
  }
  if (query.search) {
    const term = `%${query.search.trim()}%`;
    conditions.push("(a.item_name LIKE ? OR a.asset_code LIKE ? OR a.brand LIKE ? OR a.model LIKE ? OR a.serial_number LIKE ? OR a.location LIKE ?)");
    params.push(term, term, term, term, term, term);
  }
  return { whereClause: conditions.join(" AND "), params };
}

export function inventoryRoutes(app: any, context: AuthContext, reportStorageDir?: string) {
  const db = context.database.client;
  let idempotencyCleanupTimer: ReturnType<typeof setInterval> | undefined;
  app.onStart(() => {
    try { purgeExpiredIdempotencyResults(db); }
    catch { console.error("INVENTORY_IDEMPOTENCY_RETENTION_CLEANUP_FAILED"); }
    idempotencyCleanupTimer = setInterval(() => {
      try { purgeExpiredIdempotencyResults(db); }
      catch { console.error("INVENTORY_IDEMPOTENCY_RETENTION_CLEANUP_FAILED"); }
    }, INVENTORY_IDEMPOTENCY_CLEANUP_INTERVAL_MS);
    idempotencyCleanupTimer.unref?.();
  });
  app.onStop(() => {
    if (idempotencyCleanupTimer) clearInterval(idempotencyCleanupTimer);
    idempotencyCleanupTimer = undefined;
  });

  app.get("/api/inventory/school-units", ({ set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    return context.database.client.query(
      "SELECT id, name, status FROM school_units ORDER BY name COLLATE NOCASE, id",
    ).all();
  }, { response: InventorySchoolUnitListResponse });

  app.get("/api/inventory/master-data", ({ set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    const db = context.database.client;
    return {
      categories: masterRows(db, "inventory_asset_categories").map(masterDto),
      funding_sources: masterRows(db, "inventory_funding_sources").map(masterDto),
    };
  }, { response: InventoryMasterDataResponse });

  app.post("/api/inventory/master-data/categories", ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    const name = normalizeMasterName(body.name);
    if (!name) {
      set.status = 400;
      return { detail: "Category name must contain 1 to 80 characters" };
    }

    const db = context.database.client;
    try {
      let created: ReturnType<typeof masterDto> | null = null;
      inTransaction(db, () => {
        const order = db.query("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM inventory_asset_categories").get() as { next_order: number };
        db.run(
          "INSERT INTO inventory_asset_categories (code, display_name, normalized_name, sort_order) VALUES (?, ?, ?, ?)",
          [body.code, name.displayName, name.normalizedName, order.next_order],
        );
        audit(db, user, "CREATE_ASSET_CATEGORY", body.code, ["code", "display_name"], { display_name: name.displayName }, "manage_inventory", "LOW", "INVENTORY_ASSET_CATEGORY");
        created = { code: body.code, name: name.displayName, is_active: true, sort_order: order.next_order, can_delete: true };
      });
      set.status = 201;
      return created;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        set.status = 409;
        return { detail: "Category code or normalized name already exists" };
      }
      throw error;
    }
  }, { body: CreateAssetCategoryRequest });

  app.post("/api/inventory/master-data/funding-sources", ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    const name = normalizeMasterName(body.name);
    if (!name) {
      set.status = 400;
      return { detail: "Funding source name must contain 1 to 80 characters" };
    }

    const db = context.database.client;
    const code = `CUSTOM_${randomUUID().replace(/-/g, "").toUpperCase()}`;
    try {
      let created: ReturnType<typeof masterDto> | null = null;
      inTransaction(db, () => {
        const order = db.query("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM inventory_funding_sources").get() as { next_order: number };
        db.run(
          "INSERT INTO inventory_funding_sources (code, display_name, normalized_name, sort_order) VALUES (?, ?, ?, ?)",
          [code, name.displayName, name.normalizedName, order.next_order],
        );
        audit(db, user, "CREATE_FUNDING_SOURCE", code, ["code", "display_name"], { display_name: name.displayName }, "manage_inventory", "LOW", "INVENTORY_FUNDING_SOURCE");
        created = { code, name: name.displayName, is_active: true, sort_order: order.next_order, can_delete: true };
      });
      set.status = 201;
      return created;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        set.status = 409;
        return { detail: "Funding source name already exists" };
      }
      throw error;
    }
  }, { body: CreateFundingSourceRequest });

  app.patch("/api/inventory/master-data/categories/:code", ({ params, body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    if (body.name === undefined && body.is_active === undefined) {
      set.status = 400;
      return { detail: "At least one category field must be provided" };
    }
    const name = body.name === undefined ? undefined : normalizeMasterName(body.name);
    if (body.name !== undefined && !name) {
      set.status = 400;
      return { detail: "Category name must contain 1 to 80 characters" };
    }
    const db = context.database.client;
    try {
      let updated: ReturnType<typeof masterDto> | null = null;
      inTransaction(db, () => {
        const before = db.query("SELECT code, display_name AS name, is_active, sort_order FROM inventory_asset_categories WHERE code = ?").get(params.code) as Row | null;
        if (!before) throw new Error("MASTER_ENTRY_NOT_FOUND");
        const displayName = name?.displayName ?? String(before.name);
        const normalizedName = name?.normalizedName ?? displayName.toLowerCase();
        const isActive = body.is_active ?? Boolean(before.is_active);
        db.run(
          `UPDATE inventory_asset_categories
           SET display_name = ?, normalized_name = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
           WHERE code = ?`,
          [displayName, normalizedName, Number(isActive), params.code],
        );
        const changedFields = [
          ...(name ? ["display_name"] : []),
          ...(body.is_active !== undefined ? ["is_active"] : []),
        ];
        audit(
          db,
          user,
          "UPDATE_ASSET_CATEGORY",
          params.code,
          changedFields,
          {
            before: { display_name: before.name, is_active: Boolean(before.is_active) },
            after: { display_name: displayName, is_active: isActive },
          },
          "manage_inventory",
          "LOW",
          "INVENTORY_ASSET_CATEGORY",
        );
        const row = masterRows(db, "inventory_asset_categories").find((item) => item.code === params.code)!;
        updated = masterDto(row);
      });
      return updated;
    } catch (error) {
      if (String((error as Error).message) === "MASTER_ENTRY_NOT_FOUND") {
        set.status = 404;
        return { detail: "Category not found" };
      }
      if (isUniqueConstraintError(error)) {
        set.status = 409;
        return { detail: "Category name already exists" };
      }
      throw error;
    }
  }, { body: UpdateInventoryMasterEntryRequest });

  app.patch("/api/inventory/master-data/funding-sources/:code", ({ params, body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    if (body.name === undefined && body.is_active === undefined) {
      set.status = 400;
      return { detail: "At least one funding source field must be provided" };
    }
    const name = body.name === undefined ? undefined : normalizeMasterName(body.name);
    if (body.name !== undefined && !name) {
      set.status = 400;
      return { detail: "Funding source name must contain 1 to 80 characters" };
    }
    const db = context.database.client;
    try {
      let updated: ReturnType<typeof masterDto> | null = null;
      inTransaction(db, () => {
        const before = db.query("SELECT code, display_name AS name, is_active, sort_order FROM inventory_funding_sources WHERE code = ?").get(params.code) as Row | null;
        if (!before) throw new Error("MASTER_ENTRY_NOT_FOUND");
        const displayName = name?.displayName ?? String(before.name);
        const normalizedName = name?.normalizedName ?? displayName.toLowerCase();
        const isActive = body.is_active ?? Boolean(before.is_active);
        db.run(
          `UPDATE inventory_funding_sources
           SET display_name = ?, normalized_name = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
           WHERE code = ?`,
          [displayName, normalizedName, Number(isActive), params.code],
        );
        const changedFields = [
          ...(name ? ["display_name"] : []),
          ...(body.is_active !== undefined ? ["is_active"] : []),
        ];
        audit(
          db,
          user,
          "UPDATE_FUNDING_SOURCE",
          params.code,
          changedFields,
          {
            before: { display_name: before.name, is_active: Boolean(before.is_active) },
            after: { display_name: displayName, is_active: isActive },
          },
          "manage_inventory",
          "LOW",
          "INVENTORY_FUNDING_SOURCE",
        );
        const row = masterRows(db, "inventory_funding_sources").find((item) => item.code === params.code)!;
        updated = masterDto(row);
      });
      return updated;
    } catch (error) {
      if (String((error as Error).message) === "MASTER_ENTRY_NOT_FOUND") {
        set.status = 404;
        return { detail: "Funding source not found" };
      }
      if (isUniqueConstraintError(error)) {
        set.status = 409;
        return { detail: "Funding source name already exists" };
      }
      throw error;
    }
  }, { body: UpdateInventoryMasterEntryRequest });

  app.put("/api/inventory/master-data/categories/order", ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    const db = context.database.client;
    let invalidOrder = false;
    inTransaction(db, () => {
      const current = masterRows(db, "inventory_asset_categories");
      if (new Set(body.codes).size !== body.codes.length || body.codes.length !== current.length || current.some((item) => !body.codes.includes(item.code))) {
        invalidOrder = true;
        return;
      }
      body.codes.forEach((code: string, index: number) => db.run(
        "UPDATE inventory_asset_categories SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE code = ?",
        [index, code],
      ));
      audit(db, user, "REORDER_ASSET_CATEGORIES", "ALL", ["sort_order"], { codes: body.codes }, "manage_inventory", "LOW", "INVENTORY_ASSET_CATEGORY");
    });
    if (invalidOrder) {
      set.status = 400;
      return { detail: "Category order must contain every current code exactly once" };
    }
    return { categories: masterRows(db, "inventory_asset_categories").map(masterDto) };
  }, { body: ReorderInventoryMasterEntriesRequest });

  app.put("/api/inventory/master-data/funding-sources/order", ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    const db = context.database.client;
    let invalidOrder = false;
    inTransaction(db, () => {
      const current = masterRows(db, "inventory_funding_sources");
      if (new Set(body.codes).size !== body.codes.length || body.codes.length !== current.length || current.some((item) => !body.codes.includes(item.code))) {
        invalidOrder = true;
        return;
      }
      body.codes.forEach((code: string, index: number) => db.run(
        "UPDATE inventory_funding_sources SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE code = ?",
        [index, code],
      ));
      audit(db, user, "REORDER_FUNDING_SOURCES", "ALL", ["sort_order"], { codes: body.codes }, "manage_inventory", "LOW", "INVENTORY_FUNDING_SOURCE");
    });
    if (invalidOrder) {
      set.status = 400;
      return { detail: "Funding source order must contain every current code exactly once" };
    }
    return { funding_sources: masterRows(db, "inventory_funding_sources").map(masterDto) };
  }, { body: ReorderInventoryMasterEntriesRequest });

  app.delete("/api/inventory/master-data/categories/:code", ({ params, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    const db = context.database.client;
    let conflict = false;
    inTransaction(db, () => {
      const row = db.query("SELECT code, display_name FROM inventory_asset_categories WHERE code = ?").get(params.code) as Row | null;
      if (!row) { set.status = 404; return; }
      const refs = db.query(
        `SELECT EXISTS (SELECT 1 FROM inventory_assets WHERE category = ?)
           OR EXISTS (SELECT 1 FROM inventory_asset_sequences WHERE category = ?)
           OR EXISTS (SELECT 1 FROM inventory_prefix_sequences WHERE category = ?) AS referenced`,
      ).get(params.code, params.code, params.code) as { referenced: number };
      if (refs.referenced) { conflict = true; return; }
      audit(db, user, "DELETE_ASSET_CATEGORY", params.code, ["code", "display_name"], { display_name: row.display_name }, "manage_inventory", "LOW", "INVENTORY_ASSET_CATEGORY");
      db.run("DELETE FROM inventory_asset_categories WHERE code = ?", [params.code]);
    });
    if (set.status === 404) return { detail: "Category not found" };
    if (conflict) { set.status = 409; return { detail: "Category has asset or sequence history and cannot be deleted" }; }
    set.status = 204;
    return null;
  });

  app.delete("/api/inventory/master-data/funding-sources/:code", ({ params, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    const db = context.database.client;
    let conflict = false;
    inTransaction(db, () => {
      const row = db.query("SELECT code, display_name FROM inventory_funding_sources WHERE code = ?").get(params.code) as Row | null;
      if (!row) { set.status = 404; return; }
      const refs = db.query("SELECT EXISTS (SELECT 1 FROM inventory_assets WHERE funding_source = ?) AS referenced").get(params.code) as { referenced: number };
      if (refs.referenced) { conflict = true; return; }
      audit(db, user, "DELETE_FUNDING_SOURCE", params.code, ["code", "display_name"], { display_name: row.display_name }, "manage_inventory", "LOW", "INVENTORY_FUNDING_SOURCE");
      db.run("DELETE FROM inventory_funding_sources WHERE code = ?", [params.code]);
    });
    if (set.status === 404) return { detail: "Funding source not found" };
    if (conflict) { set.status = 409; return { detail: "Funding source is referenced by assets and cannot be deleted" }; }
    set.status = 204;
    return null;
  });

  // Summary statistics
  app.get("/api/inventory/summary", ({ query, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    const db = context.database.client;
    const conditions: string[] = ["1=1"];
    const params: SqliteBinding[] = [];

    if (query.school_unit_id) {
      conditions.push("(a.school_unit_id = ? OR a.current_unit_id = ?)");
      params.push(Number(query.school_unit_id), Number(query.school_unit_id));
    }
    if (query.funding_source) {
      conditions.push("a.funding_source = ?");
      params.push(String(query.funding_source));
    }
    if (query.budget_year) {
      conditions.push("a.budget_year = ?");
      params.push(Number(query.budget_year));
    }

    const whereClause = conditions.join(" AND ");

    const totalRow = db.query<InventorySummaryRow>(
      `SELECT 
         COUNT(*) AS total_assets,
         COALESCE(SUM(CASE WHEN price IS NOT NULL THEN price ELSE 0 END), 0) AS total_value,
         SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active_count,
         SUM(CASE WHEN status = 'RETIRED' THEN 1 ELSE 0 END) AS retired_count,
         SUM(CASE WHEN condition = 'BAIK' THEN 1 ELSE 0 END) AS baik_count,
         SUM(CASE WHEN condition = 'RUSAK_RINGAN' THEN 1 ELSE 0 END) AS rusak_ringan_count,
         SUM(CASE WHEN condition = 'RUSAK_BERAT' THEN 1 ELSE 0 END) AS rusak_berat_count
       FROM inventory_assets a
       WHERE ${whereClause}`,
    ).get(...params);

    const categoryRows = db.query(
      `SELECT a.category, c.display_name AS category_name, COUNT(*) AS count
       FROM inventory_assets a
       JOIN inventory_asset_categories c ON c.code = a.category
       WHERE ${whereClause}
       GROUP BY a.category, c.display_name`,
    ).all(...params) as { category: string; category_name: string; count: number }[];

    const fundingRows = db.query(
      `SELECT a.funding_source, f.display_name AS funding_source_name, COUNT(*) AS count
       FROM inventory_assets a
       JOIN inventory_funding_sources f ON f.code = a.funding_source
       WHERE ${whereClause}
       GROUP BY a.funding_source, f.display_name`,
    ).all(...params) as { funding_source: string; funding_source_name: string; count: number }[];

    const unitRows = db.query(
      `SELECT u.id AS unit_id, u.name AS unit_name, COUNT(a.id) AS count
       FROM school_units u
       LEFT JOIN inventory_assets a ON (a.current_unit_id = u.id OR (a.current_unit_id IS NULL AND a.school_unit_id = u.id))
       WHERE u.status = 'ACTIVE'
       GROUP BY u.id, u.name`,
    ).all() as { unit_id: number; unit_name: string; count: number }[];

    return {
      total_assets: totalRow?.total_assets ? Number(totalRow.total_assets) : 0,
      total_value: totalRow?.total_value ? Number(totalRow.total_value) : 0,
      active_count: totalRow?.active_count ? Number(totalRow.active_count) : 0,
      retired_count: totalRow?.retired_count ? Number(totalRow.retired_count) : 0,
      by_condition: {
        baik: totalRow?.baik_count ? Number(totalRow.baik_count) : 0,
        rusak_ringan: totalRow?.rusak_ringan_count ? Number(totalRow.rusak_ringan_count) : 0,
        rusak_berat: totalRow?.rusak_berat_count ? Number(totalRow.rusak_berat_count) : 0,
      },
      by_category: categoryRows.map((r) => ({ category: r.category as AssetCategoryDto, category_name: r.category_name, count: Number(r.count) })),
      by_funding: fundingRows.map((r) => ({ funding_source: r.funding_source as FundingSourceDto, funding_source_name: r.funding_source_name, count: Number(r.count) })),
      by_unit: unitRows.map((r) => ({ unit_id: Number(r.unit_id), unit_name: String(r.unit_name), count: Number(r.count) })),
    };
  });

  app.get("/api/inventory/assets", ({ query, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    const db = context.database.client;
    const { whereClause, params } = inventoryAssetWhere(query);

    const totalRow = db.query(
      `SELECT COUNT(*) AS count FROM inventory_assets a WHERE ${whereClause}`,
    ).get(...params) as { count: number };
    const total = totalRow.count;

    const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 1000);
    const offset = Math.max(Number(query.offset ?? 0), 0);

    const assetRows = db.query(
      `SELECT a.*, c.display_name AS category_name, f.display_name AS funding_source_name,
              u.name AS school_unit_name, COALESCE(cu.name, u.name) AS current_unit_name
       FROM inventory_assets a
       JOIN school_units u ON u.id = a.school_unit_id
       JOIN inventory_asset_categories c ON c.code = a.category
       JOIN inventory_funding_sources f ON f.code = a.funding_source
       LEFT JOIN school_units cu ON cu.id = a.current_unit_id
       WHERE ${whereClause}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ? OFFSET ?`,
    ).all(...params, limit, offset) as Row[];

    return {
      items: assetRows.map(mapRowToAssetDto),
      total,
      limit,
      offset,
    };
  }, { query: AssetQuery });

  app.post("/api/inventory/labels/selection-manifest", ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };
    const request = body as InventoryLabelSelectionRequestDto;
    const db = context.database.client;
    let rows: Array<{ id: string; asset_code: string }>;
    let missingAssetIds: string[] = [];

    if (request.scope === "FILTERS") {
      if (!request.filters || request.asset_ids) {
        set.status = 422;
        return { code: "LABEL_SELECTION_INVALID", detail: "Provide filters only for a FILTERS selection." };
      }
      const { whereClause, params } = inventoryAssetWhere(request.filters);
      rows = db.query(
        `SELECT a.id, a.asset_code FROM inventory_assets a
         WHERE ${whereClause}
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT ?`,
      ).all(...params, INVENTORY_LABEL_SELECTION_MAX_ITEMS + 1) as Array<{ id: string; asset_code: string }>;
      if (rows.length > INVENTORY_LABEL_SELECTION_MAX_ITEMS) {
        set.status = 413;
        return {
          code: "LABEL_SELECTION_TOO_LARGE",
          detail: `The matching selection exceeds the bounded limit of ${INVENTORY_LABEL_SELECTION_MAX_ITEMS} assets. Narrow the filters before printing.`,
        };
      }
    } else {
      if (!request.asset_ids || request.filters) {
        set.status = 422;
        return { code: "LABEL_SELECTION_INVALID", detail: "Provide asset IDs only for an IDS selection." };
      }
      const rowsById = new Map<string, string>();
      for (let offset = 0; offset < request.asset_ids.length; offset += 500) {
        const chunk = request.asset_ids.slice(offset, offset + 500);
        const placeholders = chunk.map(() => "?").join(", ");
        const found = db.query(
          `SELECT id, asset_code FROM inventory_assets WHERE id IN (${placeholders})`,
        ).all(...chunk) as Array<{ id: string; asset_code: string }>;
        for (const row of found) rowsById.set(String(row.id), String(row.asset_code));
      }
      missingAssetIds = [...new Set(request.asset_ids.filter((id) => !rowsById.has(id)))];
      rows = request.asset_ids.flatMap((id) => {
        const assetCode = rowsById.get(id);
        return assetCode === undefined ? [] : [{ id, asset_code: assetCode }];
      });
    }

    return { items: rows.map(({ id, asset_code }) => ({ id: String(id), asset_code: String(asset_code) })), missing_asset_ids: missingAssetIds };
  }, { body: InventoryLabelSelectionRequest, response: {
    200: InventoryLabelSelectionManifestResponse,
    413: t.Object({ code: t.String(), detail: t.String() }),
    422: t.Object({ code: t.Literal("LABEL_SELECTION_INVALID"), detail: t.String() }),
  } });

  app.get("/api/inventory/assets/:id", ({ params, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    const db = context.database.client;
    const assetRow = db.query(
      `SELECT a.*, c.display_name AS category_name, f.display_name AS funding_source_name,
              u.name AS school_unit_name, COALESCE(cu.name, u.name) AS current_unit_name
       FROM inventory_assets a
       JOIN school_units u ON u.id = a.school_unit_id
       JOIN inventory_asset_categories c ON c.code = a.category
       JOIN inventory_funding_sources f ON f.code = a.funding_source
       LEFT JOIN school_units cu ON cu.id = a.current_unit_id
       WHERE a.id = ?`,
    ).get(params.id) as Row | null;

    if (!assetRow) {
      set.status = 404;
      return { detail: "Asset not found" };
    }

    return mapRowToAssetDto(assetRow);
  });

  app.post("/api/inventory/assets", ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    const db = context.database.client;
    const idempotency = readIdempotencyKey((ctx as any).request);
    if (idempotency.invalid) {
      set.status = 400;
      return { detail: "Idempotency-Key header must be a non-empty string up to 128 characters" };
    }
    const payloadHash = idempotency.key ? canonicalPayloadHash(body) : null;
    const legacyHash = idempotency.key ? legacyPayloadHash(body) : null;
    if (idempotency.key && payloadHash && legacyHash) {
      try {
        const replay = findIdempotencyResult({ db, actorId: user.username, operation: "CREATE_ASSET", key: idempotency.key, payloadHash, legacyHash });
        if (replay) {
          set.status = replay.status;
          return replay.response as AssetDtoType;
        }
      } catch (error) {
        if (error instanceof InventoryIdempotencyConflictError) {
          set.status = 409;
          return { detail: error.message };
        }
        throw error;
      }
    }

    const unit = db.query("SELECT id, name, status FROM school_units WHERE id = ?").get(body.school_unit_id) as Row | null;
    if (!unit || unit.status !== "ACTIVE") {
      set.status = 400;
      return { detail: "Invalid or inactive school unit" };
    }

    if (body.funding_source === "BOS" && (!body.budget_year || body.budget_year < 2000)) {
      set.status = 400;
      return { detail: "Budget year is required for BOS-funded acquisitions" };
    }

    const currentUnitId = body.current_unit_id ?? unit.id;
    if (body.current_unit_id) {
      const assigned = db.query("SELECT id FROM school_units WHERE id = ?").get(body.current_unit_id) as Row | null;
      if (!assigned) {
        set.status = 400;
        return { detail: "Invalid assigned school unit" };
      }
    }

    const prefix = deriveSchoolUnitPrefix(unit.name);
    const assetId = `ast_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

    let newAsset: AssetDtoType | null = null;

    try {
      inTransaction(db, () => {
      if (idempotency.key && payloadHash && legacyHash) {
        const replay = findIdempotencyResult({ db, actorId: user.username, operation: "CREATE_ASSET", key: idempotency.key, payloadHash, legacyHash });
        if (replay) {
          set.status = replay.status;
          newAsset = replay.response as AssetDtoType;
          return;
        }
        assertIdempotencyCapacity(db);
      }
      requireActiveMaster(db, "inventory_asset_categories", body.category);
      requireActiveMaster(db, "inventory_funding_sources", body.funding_source);
      const [seq] = allocateSequences(db, unit.name, body.category, 1);
      const assetCode = `${prefix}-${body.category}-${String(seq).padStart(4, "0")}`;

      db.run(
        `INSERT INTO inventory_assets
          (id, asset_code, school_unit_id, current_unit_id, category, item_name, brand, model, serial_number, location, funding_source, budget_year, arkas_account_code, purchase_document_reference, acquisition_date, price, condition, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          assetId,
          assetCode,
          unit.id,
          currentUnitId,
          body.category,
          body.item_name.trim(),
          body.brand?.trim() || null,
          body.model?.trim() || null,
          body.serial_number?.trim() || null,
          body.location?.trim() || null,
          body.funding_source,
          body.budget_year,
          body.arkas_account_code?.trim() || null,
          body.purchase_document_reference?.trim() || null,
          body.acquisition_date || null,
          body.price != null ? body.price : null,
          body.condition ?? "BAIK",
          body.notes?.trim() || null,
        ],
      );

      audit(
        db,
        user,
        "CREATE_ASSET",
        assetId,
        ["id", "asset_code", "item_name", "school_unit_id", "category"],
        { asset_code: assetCode, item_name: body.item_name, school_unit_id: unit.id },
      );

      const inserted = db.query(
        `SELECT a.*, c.display_name AS category_name, f.display_name AS funding_source_name,
                u.name AS school_unit_name, COALESCE(cu.name, u.name) AS current_unit_name
         FROM inventory_assets a
         JOIN school_units u ON u.id = a.school_unit_id
         JOIN inventory_asset_categories c ON c.code = a.category
         JOIN inventory_funding_sources f ON f.code = a.funding_source
         LEFT JOIN school_units cu ON cu.id = a.current_unit_id
         WHERE a.id = ?`,
      ).get(assetId) as Row;

      newAsset = mapRowToAssetDto(inserted);
      if (idempotency.key && payloadHash) {
        const responseJson = serializeIdempotencyResponse(newAsset);
        db.run(
          `INSERT INTO inventory_idempotency_keys
            (actor_id, operation, idempotency_key, payload_sha256, response_status, response_json)
           VALUES (?, 'CREATE_ASSET', ?, ?, 201, ?)`,
          [user.username, idempotency.key, payloadHash, responseJson],
        );
      }
      });
    } catch (error) {
      if (error instanceof InventoryIdempotencyConflictError) {
        set.status = 409;
        return { detail: error.message };
      }
      if (error instanceof InventoryIdempotencyResponseTooLargeError) {
        set.status = 413;
        return { detail: error.message };
      }
      if (error instanceof InventoryIdempotencyCapacityError) {
        set.status = 503;
        return { detail: error.message };
      }
      if (inactiveMasterError(error)) {
        set.status = 400;
        return { detail: "Inactive categories or funding sources cannot be assigned to new assets" };
      }
      throw error;
    }

    set.status = 201;
    return newAsset!;
  }, { body: CreateAssetRequest });

  app.post("/api/inventory/assets/batch", ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    const db = context.database.client;
    const idempotency = readIdempotencyKey((ctx as any).request);
    if (idempotency.invalid) {
      set.status = 400;
      return { detail: "Idempotency-Key header must be a non-empty string up to 128 characters" };
    }
    const payloadHash = idempotency.key ? canonicalPayloadHash(body) : null;
    const legacyHash = idempotency.key ? legacyPayloadHash(body) : null;
    if (idempotency.key && payloadHash && legacyHash) {
      try {
        const replay = findIdempotencyResult({ db, actorId: user.username, operation: "CREATE_ASSET_BATCH", key: idempotency.key, payloadHash, legacyHash });
        if (replay) {
          set.status = replay.status;
          return replay.response as { items: AssetDtoType[]; created_count: number };
        }
      } catch (error) {
        if (error instanceof InventoryIdempotencyConflictError) {
          set.status = 409;
          return { detail: error.message };
        }
        throw error;
      }
    }

    const unit = db.query("SELECT id, name, status FROM school_units WHERE id = ?").get(body.school_unit_id) as Row | null;
    if (!unit || unit.status !== "ACTIVE") {
      set.status = 400;
      return { detail: "Invalid or inactive school unit" };
    }

    if (body.funding_source === "BOS" && (!body.budget_year || body.budget_year < 2000)) {
      set.status = 400;
      return { detail: "Budget year is required for BOS-funded acquisitions" };
    }

    const currentUnitId = body.current_unit_id ?? unit.id;
    if (body.current_unit_id) {
      const assigned = db.query("SELECT id FROM school_units WHERE id = ?").get(body.current_unit_id) as Row | null;
      if (!assigned) {
        set.status = 400;
        return { detail: "Invalid assigned school unit" };
      }
    }

    const quantity = Math.min(Math.max(body.quantity, 1), 100);
    const prefix = deriveSchoolUnitPrefix(unit.name);
    let createdItems: AssetDtoType[] = [];

    try {
      inTransaction(db, () => {
      if (idempotency.key && payloadHash && legacyHash) {
        const replay = findIdempotencyResult({ db, actorId: user.username, operation: "CREATE_ASSET_BATCH", key: idempotency.key, payloadHash, legacyHash });
        if (replay) {
          set.status = replay.status;
          createdItems = (replay.response as { items: AssetDtoType[]; created_count: number }).items;
          return;
        }
        assertIdempotencyCapacity(db);
      }
      const categoryName = requireActiveMaster(db, "inventory_asset_categories", body.category);
      const fundingSourceName = requireActiveMaster(db, "inventory_funding_sources", body.funding_source);
      const sequences = allocateSequences(db, unit.name, body.category, quantity);

      for (let i = 0; i < quantity; i++) {
        const seq = sequences[i]!;
        const assetId = `ast_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
        const assetCode = `${prefix}-${body.category}-${String(seq).padStart(4, "0")}`;

        db.run(
          `INSERT INTO inventory_assets
            (id, asset_code, school_unit_id, current_unit_id, category, item_name, brand, model, serial_number, location, funding_source, budget_year, arkas_account_code, purchase_document_reference, acquisition_date, price, condition, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            assetId,
            assetCode,
            unit.id,
            currentUnitId,
            body.category,
            body.item_name.trim(),
            body.brand?.trim() || null,
            body.model?.trim() || null,
            body.serial_number?.trim() || null,
            body.location?.trim() || null,
            body.funding_source,
            body.budget_year,
            body.arkas_account_code?.trim() || null,
            body.purchase_document_reference?.trim() || null,
            body.acquisition_date || null,
            body.price_per_unit != null ? body.price_per_unit : null,
            body.condition ?? "BAIK",
            body.notes?.trim() || null,
          ],
        );

        createdItems.push({
          id: assetId,
          asset_code: assetCode,
          school_unit_id: unit.id,
          school_unit_name: unit.name,
          current_unit_id: currentUnitId,
          current_unit_name: unit.name,
          category: body.category,
          category_name: categoryName,
          item_name: body.item_name.trim(),
          brand: body.brand?.trim() || null,
          model: body.model?.trim() || null,
          serial_number: body.serial_number?.trim() || null,
          location: body.location?.trim() || null,
          funding_source: body.funding_source,
          funding_source_name: fundingSourceName,
          budget_year: body.budget_year,
          arkas_account_code: body.arkas_account_code?.trim() || null,
          purchase_document_reference: body.purchase_document_reference?.trim() || null,
          acquisition_date: body.acquisition_date || null,
          price: body.price_per_unit != null ? body.price_per_unit : null,
          condition: body.condition ?? "BAIK",
          status: "ACTIVE",
          retired_at: null,
          retired_reason: null,
          notes: body.notes?.trim() || null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }

      audit(
        db,
        user,
        "BATCH_CREATE_ASSET",
        `${prefix}-${body.category}`,
        ["batch_create", "quantity"],
        {
          quantity,
          category: body.category,
          school_unit_id: unit.id,
          start_code: createdItems[0]?.asset_code,
          end_code: createdItems[createdItems.length - 1]?.asset_code,
        },
      );
      if (idempotency.key && payloadHash) {
        const responseJson = serializeIdempotencyResponse({ items: createdItems, created_count: createdItems.length });
        db.run(
          `INSERT INTO inventory_idempotency_keys
            (actor_id, operation, idempotency_key, payload_sha256, response_status, response_json)
           VALUES (?, 'CREATE_ASSET_BATCH', ?, ?, 201, ?)`,
          [
            user.username,
            idempotency.key,
            payloadHash,
            responseJson,
          ],
        );
      }
      });
    } catch (error) {
      if (error instanceof InventoryIdempotencyConflictError) {
        set.status = 409;
        return { detail: error.message };
      }
      if (error instanceof InventoryIdempotencyResponseTooLargeError) {
        set.status = 413;
        return { detail: error.message };
      }
      if (error instanceof InventoryIdempotencyCapacityError) {
        set.status = 503;
        return { detail: error.message };
      }
      if (inactiveMasterError(error)) {
        set.status = 400;
        return { detail: "Inactive categories or funding sources cannot be assigned to new assets" };
      }
      throw error;
    }

    set.status = 201;
    return {
      items: createdItems,
      created_count: createdItems.length,
    };
  }, { body: BatchCreateAssetRequest });

  app.put("/api/inventory/assets/:id", ({ params, body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    const db = context.database.client;
    const existing = db.query("SELECT * FROM inventory_assets WHERE id = ?").get(params.id) as Row | null;
    if (!existing) {
      set.status = 404;
      return { detail: "Asset not found" };
    }
    if (existing.status === "RETIRED") {
      set.status = 400;
      return { detail: "Cannot modify a retired asset" };
    }

    const updates: string[] = ["updated_at = CURRENT_TIMESTAMP"];
    const values: SqliteBinding[] = [];
    const changedFields: string[] = [];

    if (body.item_name !== undefined) {
      updates.push("item_name = ?");
      values.push(body.item_name.trim());
      changedFields.push("item_name");
    }
    if (body.category !== undefined) {
      updates.push("category = ?");
      values.push(body.category);
      changedFields.push("category");
    }
    if (body.current_unit_id !== undefined) {
      if (body.current_unit_id !== null) {
        const u = db.query("SELECT id FROM school_units WHERE id = ?").get(body.current_unit_id) as Row | null;
        if (!u) {
          set.status = 400;
          return { detail: "Invalid school unit for transfer" };
        }
      }
      updates.push("current_unit_id = ?");
      values.push(body.current_unit_id);
      changedFields.push("current_unit_id");
    }
    if (body.brand !== undefined) {
      updates.push("brand = ?");
      values.push(body.brand ? body.brand.trim() : null);
      changedFields.push("brand");
    }
    if (body.model !== undefined) {
      updates.push("model = ?");
      values.push(body.model ? body.model.trim() : null);
      changedFields.push("model");
    }
    if (body.serial_number !== undefined) {
      updates.push("serial_number = ?");
      values.push(body.serial_number ? body.serial_number.trim() : null);
      changedFields.push("serial_number");
    }
    if (body.location !== undefined) {
      updates.push("location = ?");
      values.push(body.location ? body.location.trim() : null);
      changedFields.push("location");
    }
    if (body.funding_source !== undefined) {
      updates.push("funding_source = ?");
      values.push(body.funding_source);
      changedFields.push("funding_source");
    }
    if (body.budget_year !== undefined) {
      updates.push("budget_year = ?");
      values.push(body.budget_year);
      changedFields.push("budget_year");
    }
    if (body.arkas_account_code !== undefined) {
      updates.push("arkas_account_code = ?");
      values.push(body.arkas_account_code ? body.arkas_account_code.trim() : null);
      changedFields.push("arkas_account_code");
    }
    if (body.purchase_document_reference !== undefined) {
      updates.push("purchase_document_reference = ?");
      values.push(body.purchase_document_reference ? body.purchase_document_reference.trim() : null);
      changedFields.push("purchase_document_reference");
    }
    if (body.acquisition_date !== undefined) {
      updates.push("acquisition_date = ?");
      values.push(body.acquisition_date || null);
      changedFields.push("acquisition_date");
    }
    if (body.price !== undefined) {
      updates.push("price = ?");
      values.push(body.price != null ? body.price : null);
      changedFields.push("price");
    }
    if (body.condition !== undefined) {
      updates.push("condition = ?");
      values.push(body.condition);
      changedFields.push("condition");
    }
    if (body.notes !== undefined) {
      updates.push("notes = ?");
      values.push(body.notes ? body.notes.trim() : null);
      changedFields.push("notes");
    }

    values.push(params.id);

    try {
      inTransaction(db, () => {
      const current = db.query("SELECT category, funding_source FROM inventory_assets WHERE id = ?").get(params.id) as Row;
      if (body.category !== undefined) requireActiveMaster(db, "inventory_asset_categories", body.category, String(current.category));
      if (body.funding_source !== undefined) requireActiveMaster(db, "inventory_funding_sources", body.funding_source, String(current.funding_source));
      db.run(`UPDATE inventory_assets SET ${updates.join(", ")} WHERE id = ?`, values);

      audit(
        db,
        user,
        "UPDATE_ASSET",
        params.id,
        changedFields,
        {
          asset_code: existing.asset_code,
          before_price: existing.price,
          after_price: body.price !== undefined ? body.price : existing.price,
        },
      );
      });
    } catch (error) {
      if (inactiveMasterError(error)) {
        set.status = 400;
        return { detail: "Inactive categories or funding sources cannot be assigned to assets" };
      }
      throw error;
    }

    const updated = db.query(
      `SELECT a.*, c.display_name AS category_name, f.display_name AS funding_source_name,
              u.name AS school_unit_name, COALESCE(cu.name, u.name) AS current_unit_name
       FROM inventory_assets a
       JOIN school_units u ON u.id = a.school_unit_id
       JOIN inventory_asset_categories c ON c.code = a.category
       JOIN inventory_funding_sources f ON f.code = a.funding_source
       LEFT JOIN school_units cu ON cu.id = a.current_unit_id
       WHERE a.id = ?`,
    ).get(params.id) as Row;

    return mapRowToAssetDto(updated);
  }, { body: UpdateAssetRequest });

  app.post("/api/inventory/assets/:id/retire", ({ params, body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    const db = context.database.client;
    const existing = db.query("SELECT * FROM inventory_assets WHERE id = ?").get(params.id) as Row | null;
    if (!existing) {
      set.status = 404;
      return { detail: "Asset not found" };
    }
    if (existing.status === "RETIRED") {
      set.status = 400;
      return { detail: "Asset is already retired" };
    }

    const retiredAt = body.retired_at || new Date().toISOString();
    const retiredReason = body.retired_reason.trim();

    inTransaction(db, () => {
      db.run(
        `UPDATE inventory_assets
         SET status = 'RETIRED', retired_at = ?, retired_reason = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [retiredAt, retiredReason, params.id],
      );

      audit(
        db,
        user,
        "RETIRE_ASSET",
        params.id,
        ["status", "retired_at", "retired_reason"],
        { asset_code: existing.asset_code, reason: retiredReason },
      );
    });

    const updated = db.query(
      `SELECT a.*, c.display_name AS category_name, f.display_name AS funding_source_name,
              u.name AS school_unit_name, COALESCE(cu.name, u.name) AS current_unit_name
       FROM inventory_assets a
       JOIN school_units u ON u.id = a.school_unit_id
       JOIN inventory_asset_categories c ON c.code = a.category
       JOIN inventory_funding_sources f ON f.code = a.funding_source
       LEFT JOIN school_units cu ON cu.id = a.current_unit_id
       WHERE a.id = ?`,
    ).get(params.id) as Row;

    return mapRowToAssetDto(updated);
  }, { body: RetireAssetRequest });

  app.get("/api/inventory/import/template.xlsx", async ({ set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    try {
      return await createAdmittedXlsxResponse(async () => ({
        bytes: await createInventoryImportTemplate(inventoryImportReferences(context.database.client)),
        headers: {
          "content-type": XLSX_MIME_TYPE,
          "content-disposition": 'attachment; filename="template-impor-aset-operatoros.xlsx"',
          "cache-control": "no-store",
        },
      }), ctx.request?.signal);
    } catch (error) {
      if (error instanceof ExcelAdmissionError) {
        set.status = error.status;
        return { detail: error.message };
      }
      set.status = 500;
      return { detail: "Gagal membuat template impor inventaris." };
    }
  }, {
    detail: {
      operationId: "downloadInventoryImportTemplate",
      tags: ["Inventory"],
      summary: "Download the Inventory XLSX import template",
      description: "Downloads a workbook template with the supported asset columns and current reference values. Requires manage_inventory.",
      responses: {
        "200": {
          description: "XLSX workbook template",
          content: {
            [XLSX_MIME_TYPE]: { schema: { type: "string", format: "binary" } },
          },
        },
      },
    },
  });

  app.post("/api/inventory/import/preview", async ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    const file = body.file as File;
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      set.status = 400;
      return { detail: "Pilih file XLSX menggunakan template Inventaris OperatorOS." };
    }

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > EXCEL_RESOURCE_LIMITS.maxFileBytes) {
        set.status = bytes.byteLength ? 413 : 400;
        return { detail: "Ukuran file XLSX tidak valid." };
      }
      const fileSha256 = createHash("sha256").update(bytes).digest("hex");
      const workbook = await readInventoryImportWorkbook(bytes, file.name);
      const db = context.database.client;
      const validation = validateInventoryImportWorkbook(workbook, inventoryImportReferences(db));
      const alreadyImported = previousInventoryImport(db, fileSha256) !== null;
      return {
        file_sha256: fileSha256,
        total_rows: validation.rows.length,
        valid_rows: validation.validRows,
        invalid_rows: validation.invalidRows,
        already_imported: alreadyImported,
        can_commit: validation.validRows > 0 && validation.invalidRows === 0 && !alreadyImported,
        issues: importIssues(validation),
      } satisfies InventoryImportPreviewResponseDto;
    } catch (error) {
      if (error instanceof ExcelAdmissionError) {
        set.status = error.status;
        return { detail: error.message };
      }
      if (error instanceof InventoryImportWorkbookError) {
        set.status = error.status;
        return { detail: error.message };
      }
      if (String((error as { message?: unknown })?.message ?? error) === "INVENTORY_IMPORT_REPLAY_RECORD_INVALID") {
        set.status = 409;
        return { detail: "Riwayat impor tidak dapat diverifikasi. Hubungi administrator sebelum mengirim ulang file ini." };
      }
      set.status = 400;
      return { detail: "Workbook tidak dapat dipratinjau. Periksa file lalu coba lagi." };
    }
  }, {
    parse: "multipart/form-data",
    body: t.Object({ file: t.File({ maxSize: EXCEL_RESOURCE_LIMITS.maxFileBytes }) }),
    response: { 200: InventoryImportPreviewResponse },
    detail: {
      operationId: "previewInventoryXlsxImport",
      tags: ["Inventory"],
      summary: "Preview an Inventory XLSX import",
      description: "Validates the workbook and reports row errors without creating assets. Requires manage_inventory.",
    },
  });

  app.post("/api/inventory/import/commit", async ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "manage_inventory" });
    if (!user) return { detail: "Insufficient permissions" };
    const file = body.file as File;
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      set.status = 400;
      return { detail: "Pilih file XLSX menggunakan template Inventaris OperatorOS." };
    }

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > EXCEL_RESOURCE_LIMITS.maxFileBytes) {
        set.status = bytes.byteLength ? 413 : 400;
        return { detail: "Ukuran file XLSX tidak valid." };
      }
      const fileSha256 = createHash("sha256").update(bytes).digest("hex");
      if (fileSha256 !== body.file_sha256) {
        set.status = 409;
        return { detail: "File berubah setelah pratinjau. Unggah ulang dan periksa hasil pratinjau sebelum mengonfirmasi." };
      }

      const db = context.database.client;
      const prior = previousInventoryImport(db, fileSha256);
      if (prior) {
        set.status = 200;
        return { ...prior, idempotent_replay: true } satisfies InventoryImportCommitResponseDto;
      }

      const workbook = await readInventoryImportWorkbook(bytes, file.name);
      const preview = validateInventoryImportWorkbook(workbook, inventoryImportReferences(db));
      if (preview.invalidRows > 0 || preview.validRows === 0) {
        set.status = 422;
        return { detail: "Semua baris harus valid dan memuat sedikitnya satu aset sebelum impor dapat dikonfirmasi.", issues: importIssues(preview) };
      }

      const result: { value?: InventoryImportCommitResponseDto } = {};
      inTransaction(db, () => {
        const replay = previousInventoryImport(db, fileSha256);
        if (replay) {
          result.value = { ...replay, idempotent_replay: true };
          return;
        }

        const validation = validateInventoryImportWorkbook(workbook, inventoryImportReferences(db));
        if (validation.invalidRows > 0 || validation.validRows === 0) {
          throw new InventoryImportWorkbookError(422, "Data master berubah atau baris tidak lagi valid. Pratinjau workbook kembali.");
        }

        const validRows = validation.rows.filter((row): row is ValidInventoryImportRow => row.kind === "valid");
        const unitsById = new Map(inventoryImportReferences(db).schoolUnits.map((unit) => [unit.id, unit]));
        const groups = new Map<string, ValidInventoryImportRow[]>();
        for (const row of validRows) {
          const key = `${row.payload.school_unit_id}\u0000${row.payload.category}`;
          const group = groups.get(key) ?? [];
          group.push(row);
          groups.set(key, group);
        }

        const assetCodesByRow = new Map<number, string>();
        for (const group of groups.values()) {
          const firstPayload = group[0]!.payload;
          const unit = unitsById.get(firstPayload.school_unit_id);
          if (!unit || unit.status !== "ACTIVE") {
            throw new InventoryImportWorkbookError(422, "Unit perolehan tidak lagi aktif. Pratinjau workbook kembali.");
          }
          const sequences = allocateSequences(db, unit.name, firstPayload.category, group.length);
          const prefix = deriveSchoolUnitPrefix(unit.name);
          group.forEach((row, index) => {
            const payload = row.payload;
            const assetCode = `${prefix}-${payload.category}-${String(sequences[index]).padStart(4, "0")}`;
            const assetId = `ast_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
            db.run(
              `INSERT INTO inventory_assets
                (id, asset_code, school_unit_id, current_unit_id, category, item_name, brand, model, serial_number, location, funding_source, budget_year, arkas_account_code, purchase_document_reference, acquisition_date, price, condition, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                assetId,
                assetCode,
                payload.school_unit_id,
                payload.current_unit_id ?? payload.school_unit_id,
                payload.category,
                payload.item_name.trim(),
                payload.brand?.trim() || null,
                payload.model?.trim() || null,
                payload.serial_number?.trim() || null,
                payload.location?.trim() || null,
                payload.funding_source,
                payload.budget_year,
                payload.arkas_account_code?.trim() || null,
                payload.purchase_document_reference?.trim() || null,
                payload.acquisition_date || null,
                payload.price ?? null,
                payload.condition ?? "BAIK",
                payload.notes?.trim() || null,
              ],
            );
            assetCodesByRow.set(row.rowNumber, assetCode);
          });
        }

        const assetCodes = validRows.map((row) => {
          const code = assetCodesByRow.get(row.rowNumber);
          if (!code) throw new Error("INVENTORY_IMPORT_ASSET_CODE_MISSING");
          return code;
        });
        const receipt: InventoryImportReceipt = { created_count: assetCodes.length, asset_codes: assetCodes };
        writeInventoryImportAudit(db, user, fileSha256, receipt);
        result.value = { ...receipt, idempotent_replay: false };
      });

      const response = result.value;
      if (!response) throw new Error("INVENTORY_IMPORT_RESULT_MISSING");
      set.status = response.idempotent_replay ? 200 : 201;
      return response;
    } catch (error) {
      if (error instanceof ExcelAdmissionError) {
        set.status = error.status;
        return { detail: error.message };
      }
      if (error instanceof InventoryImportWorkbookError) {
        set.status = error.status;
        return { detail: error.message };
      }
      if (String((error as { message?: unknown })?.message ?? error) === "INVENTORY_IMPORT_REPLAY_RECORD_INVALID") {
        set.status = 409;
        return { detail: "Riwayat impor tidak dapat diverifikasi. Hubungi administrator sebelum mengirim ulang file ini." };
      }
      set.status = 500;
      return { detail: "Impor inventaris gagal. Tidak ada perubahan yang disimpan." };
    }
  }, {
    parse: "multipart/form-data",
    body: t.Object({
      file: t.File({ maxSize: EXCEL_RESOURCE_LIMITS.maxFileBytes }),
      file_sha256: t.String({ pattern: "^[a-f0-9]{64}$" }),
    }),
    response: { 200: InventoryImportCommitResponse, 201: InventoryImportCommitResponse },
    detail: {
      operationId: "commitInventoryXlsxImport",
      tags: ["Inventory"],
      summary: "Commit a validated Inventory XLSX import",
      description: "Revalidates the previewed workbook and creates all assets atomically. Requires manage_inventory.",
    },
  });

  app.get("/api/inventory/export/xlsx", async ({ query, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "export_inventory" });
    if (!user) return { detail: "Insufficient permissions" };

    const db = context.database.client;
    const conditions: string[] = ["1=1"];
    const params: SqliteBinding[] = [];

    if (query.school_unit_id) {
      conditions.push("(a.school_unit_id = ? OR a.current_unit_id = ?)");
      params.push(Number(query.school_unit_id), Number(query.school_unit_id));
    }
    if (query.current_unit_id) {
      conditions.push("a.current_unit_id = ?");
      params.push(Number(query.current_unit_id));
    }
    if (query.category) {
      conditions.push("a.category = ?");
      params.push(String(query.category));
    }
    if (query.funding_source) {
      conditions.push("a.funding_source = ?");
      params.push(String(query.funding_source));
    }
    if (query.condition) {
      conditions.push("a.condition = ?");
      params.push(String(query.condition));
    }
    if (query.status) {
      conditions.push("a.status = ?");
      params.push(String(query.status));
    }
    if (query.budget_year) {
      conditions.push("a.budget_year = ?");
      params.push(Number(query.budget_year));
    }
    if (query.search) {
      const term = `%${String(query.search).trim()}%`;
      conditions.push(
        "(a.item_name LIKE ? OR a.asset_code LIKE ? OR a.brand LIKE ? OR a.model LIKE ? OR a.serial_number LIKE ? OR a.location LIKE ?)",
      );
      params.push(term, term, term, term, term, term);
    }

    const whereClause = conditions.join(" AND ");
    const exportCount = db.query(
      `SELECT COUNT(*) AS count FROM inventory_assets a WHERE ${whereClause}`,
    ).get(...params) as { count: number };
    if (exportCount.count > EXCEL_RESOURCE_LIMITS.maxRowsPerSheet - 1) {
      set.status = 413;
      return { detail: "Hasil ekspor melebihi kapasitas satu worksheet. Persempit filter sebelum mengunduh." };
    }

    const assetRows = db.query(
      `SELECT a.*, c.display_name AS category_name, f.display_name AS funding_source_name,
              u.name AS school_unit_name, COALESCE(cu.name, u.name) AS current_unit_name
       FROM inventory_assets a
       JOIN school_units u ON u.id = a.school_unit_id
       JOIN inventory_asset_categories c ON c.code = a.category
       JOIN inventory_funding_sources f ON f.code = a.funding_source
       LEFT JOIN school_units cu ON cu.id = a.current_unit_id
       WHERE ${whereClause}
       ORDER BY a.asset_code ASC`,
    ).all(...params) as Row[];

    const workbook = createWorkbook({ exportType: "inventory-asset-register", sourceSchemaVersion: "1" });
    const sheet = addWorksheet(workbook, "Buku Inventaris");

    const headers = [
      "No",
      "Kode Aset",
      "Nama Barang",
      "Unit Perolehan",
      "Unit Saat Ini",
      "Kategori",
      "Merk",
      "Model",
      "No. Seri",
      "Lokasi / Ruangan",
      "Sumber Dana",
      "Tahun Anggaran",
      "Kode Rekening ARKAS",
      "No. Bukti / Dokumen",
      "Tanggal Perolehan",
      "Harga (Rp)",
      "Kondisi",
      "Status",
      "Tanggal Dihapus",
      "Alasan Dihapus",
      "Catatan",
    ];

    appendRow(sheet, headers);
    styleHeader(sheet);

    const rowsData = assetRows.map((row, idx) => [
      idx + 1,
      row.asset_code,
      row.item_name,
      row.school_unit_name,
      row.current_unit_name,
      row.category_name,
      row.brand || null,
      row.model || null,
      row.serial_number || null,
      row.location || null,
      row.funding_source_name,
      row.budget_year,
      row.arkas_account_code || null,
      row.purchase_document_reference || null,
      workbookDateValue(row.acquisition_date, true),
      row.price != null ? Number(row.price) : null,
      row.condition,
      row.status,
      workbookDateValue(row.retired_at),
      row.retired_reason || null,
      row.notes || null,
    ]);

    appendRows(sheet, rowsData);
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(assetRows.length + 1, 1), column: headers.length } };
    sheet.getColumn(12).numFmt = "0";
    sheet.getColumn(15).numFmt = "yyyy-mm-dd";
    sheet.getColumn(16).numFmt = "#,##0";
    sheet.getColumn(19).numFmt = "yyyy-mm-dd hh:mm";
    autoSizeColumns(sheet, 10, 36);

    try {
      const response = await createAdmittedXlsxResponse(async () => {
        const bytes = await writeXlsxWorkbook(workbook);
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const filename = safeExportFilename(`inventaris-aset-${dateStr}`, "xlsx");

        return {
          bytes,
          headers: {
            "content-type": XLSX_MIME_TYPE,
            "content-disposition": `attachment; filename="${filename}"`,
            "cache-control": "no-store",
          },
        };
      }, ctx.request?.signal);
      auditTelemetry(
        db,
        user,
        "EXPORT_INVENTORY_XLSX",
        "ALL",
        ["export_xlsx"],
        {
          count: assetRows.length,
          filters: Object.fromEntries(
            ["school_unit_id", "current_unit_id", "category", "funding_source", "condition", "status", "budget_year", "search"]
              .flatMap((key) => query[key] ? [[key, query[key]]] : []),
          ),
        },
        "export_inventory",
        "LOW",
      );
      return response;
    } catch (err: any) {
      if (err instanceof ExcelAdmissionError) {
        set.status = err.status;
        return { detail: err.message };
      }
      set.status = 500;
      return { detail: "Failed to generate Excel export." };
    }
  }, { query: AssetQuery });

  app.get("/api/inventory/labels/settings", ({ set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };
    return getInventoryLabelSettings(context.database.client);
  }, { response: InventoryLabelSettingsResponse });

  app.put("/api/inventory/labels/settings", async ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { role: "admin" });
    if (!user) return { detail: "Administrator access is required." };
    const db = context.database.client;
    const settings = body as InventoryLabelSettingsUpdateRequestDto;
    const expectedBranding = settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION
      ? readInventoryLabelBrandingConfig(db, settings)
      : null;
    if (settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION) {
      try {
        await loadInventoryLabelBranding(db, reportStorageDir, settings, expectedBranding);
      } catch (error) {
        const brandingError = failUnavailableLabelBranding(set, error);
        if (brandingError) return brandingError;
        throw error;
      }
    }

    try {
      db.transaction(() => {
        if (settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION &&
          !sameInventoryLabelBrandingConfig(expectedBranding, readInventoryLabelBrandingConfig(db, settings), settings)) {
          throw new LabelBrandingChangedError();
        }
        const updatedAt = new Date().toISOString();
        db.run(
          "UPDATE inventory_label_settings SET layout_version = ?, header_mode = ?, updated_at = ? WHERE id = 1",
          [settings.layout_version, settings.header_mode, updatedAt],
        );
        audit(db, user, "UPDATE_INVENTORY_LABEL_SETTINGS", "1", ["layout_version", "header_mode"], {
          layout_version: settings.layout_version,
          header_mode: settings.header_mode,
        }, "manage_inventory", "MEDIUM", "INVENTORY_LABEL_SETTINGS");
      }).immediate();
    } catch (error) {
      if (error instanceof LabelBrandingChangedError) {
        set.status = 409;
        return { detail: "Branding changed while saving inventory label settings. Review Settings and retry." };
      }
      throw error;
    }
    return getInventoryLabelSettings(db);
  }, { body: InventoryLabelSettingsUpdateRequest });

  app.get("/api/inventory/labels/templates", ({ set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    return {
      items: getRegisteredLabelTemplates(),
    };
  });

  app.post("/api/inventory/labels/preview", async ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };
    const db = context.database.client;
    const normalized = normalizeLabelPrintRequest(body as LabelPrintRequestDto);
    if (normalized.kind === "INVALID") {
      set.status = normalized.status;
      return { detail: normalized.detail };
    }
    const state = readLabelPrintState(db, normalized.request);
    if (state.textLimitDiagnostics.length > 0) {
      set.status = 422;
      return { detail: "Some label fields exceed the safe rendering limit.", diagnostics: state.textLimitDiagnostics };
    }
    if (state.replacementError) {
      set.status = state.replacementError.status;
      return { detail: state.replacementError.detail };
    }
    const releaseRender = acquireInventoryLabelRender();
    if (!releaseRender) {
      set.status = 429;
      set.headers["retry-after"] = "1";
      return { detail: "Label rendering is busy. Retry shortly." };
    }
    try {
      const snapshot = await resolveLabelPrintSnapshot(db, reportStorageDir, normalized.request, user, state);
      const preflight = await preflightAssetLabels(snapshot.state.assets, inventoryLabelPdfOptions(snapshot));
      assertLabelSnapshotCurrent(db, snapshot, user);
      const fits = preflight.fits && snapshot.state.missingAssetIds.length === 0;
      return mapInventoryLabelPreflight(
        snapshot,
        preflight,
        fits ? issueLabelPreviewToken(snapshot.fingerprint, user, context.config.authCookieSecret) : undefined,
      );
    } catch (error) {
      if (error instanceof LabelPreviewStateError) return labelPreviewStateErrorResponse(set, error);
      const brandingError = failUnavailableLabelBranding(set, error);
      if (brandingError) return brandingError;
      if (error instanceof LabelContentFitError) {
        set.status = 422;
        return { detail: error.message, diagnostics: error.diagnostics };
      }
      throw error;
    } finally {
      releaseRender();
    }
  }, { body: LabelPrintRequest, response: {
    200: LabelPrintPreflightResponse,
    422: LabelPrintContentFitError,
    429: LabelPrintOperationError,
    409: LabelPrintConflictError,
    503: LabelPrintOperationError,
  } });

  app.post("/api/inventory/labels/preview-pdf", async ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    const db = context.database.client;
    const normalized = normalizeLabelPrintRequest(body as LabelPrintRequestDto);
    if (normalized.kind === "INVALID") {
      set.status = normalized.status;
      return { detail: normalized.detail };
    }
    const state = readLabelPrintState(db, normalized.request);
    if (state.textLimitDiagnostics.length > 0) {
      set.status = 422;
      return { detail: "Some label fields exceed the safe rendering limit.", diagnostics: state.textLimitDiagnostics };
    }
    if (state.missingAssetIds.length > 0) {
      set.status = 422;
      return {
        detail: "Some selected assets no longer exist. Refresh the inventory selection before previewing labels.",
        missing_asset_ids: state.missingAssetIds,
      };
    }
    if (state.assets.length === 0) {
      set.status = 400;
      return { detail: "No valid assets selected for preview" };
    }
    if (state.replacementError) {
      set.status = state.replacementError.status;
      return { detail: state.replacementError.detail };
    }
    if (!body.preview_token) {
      set.status = 409;
      return { code: "LABEL_PREVIEW_REQUIRED", detail: "Run label preflight again before requesting the visual PDF preview." };
    }

    const releaseRender = acquireInventoryLabelRender();
    if (!releaseRender) {
      set.status = 429;
      set.headers["retry-after"] = "1";
      return { detail: "Label rendering is busy. Retry shortly." };
    }
    try {
      const snapshot = await resolveLabelPrintSnapshot(db, reportStorageDir, normalized.request, user, state);
      const consistencyError = validateLabelPreviewToken(body.preview_token, snapshot, user, context.config.authCookieSecret, true);
      if (consistencyError) {
        set.status = 409;
        return consistencyError;
      }
      if (inventoryLabelManifestByteLength(snapshot.state.assets) > INVENTORY_LABEL_MANIFEST_MAX_BYTES) {
        set.status = 413;
        return { detail: "The selected assets exceed the 32 KiB history manifest limit." };
      }
      const pdfBytes = await generateAssetLabelsPdf(snapshot.state.assets, inventoryLabelPdfOptions(snapshot));
      if (!inventoryLabelPdfSizeIsAdmissible(pdfBytes.byteLength)) {
        set.status = 413;
        return { detail: "Generated PDF exceeds the 10 MiB limit. Split the batch and generate fewer labels at a time." };
      }
      assertLabelSnapshotCurrent(db, snapshot, user);
      return new Response(pdfBytes, {
        headers: {
          "content-type": "application/pdf",
          "content-disposition": `inline; filename="pratinjau-label-${snapshot.state.template.id}.pdf"`,
          "cache-control": "no-store, no-cache, must-revalidate, private",
        },
      });
    } catch (error) {
      if (error instanceof LabelPreviewStateError) return labelPreviewStateErrorResponse(set, error);
      const brandingError = failUnavailableLabelBranding(set, error);
      if (brandingError) return brandingError;
      if (error instanceof LabelContentFitError) {
        set.status = 422;
        return { detail: error.message, diagnostics: error.diagnostics };
      }
      set.status = 500;
      return { detail: "Failed to create the visual PDF preview." };
    } finally {
      releaseRender();
    }
  }, { body: LabelPrintRequest, response: {
    409: LabelPrintConflictError,
    413: LabelPrintOperationError,
    422: LabelPrintPdfError,
    429: LabelPrintOperationError,
    404: LabelPrintOperationError,
    500: LabelPrintOperationError,
    503: LabelPrintOperationError,
  } });

  app.get("/api/inventory/labels/history", ({ query, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };
    const rows = query.cursor
      ? db.query(
        `SELECT * FROM inventory_label_generations
         WHERE sequence < COALESCE((SELECT sequence FROM inventory_label_generations WHERE id = ?), 0)
         ORDER BY sequence DESC LIMIT ?`,
      ).all(query.cursor, INVENTORY_LABEL_HISTORY_RESPONSE_LIMIT + 1) as Row[]
      : db.query(
        "SELECT * FROM inventory_label_generations ORDER BY sequence DESC LIMIT ?",
      ).all(INVENTORY_LABEL_HISTORY_RESPONSE_LIMIT + 1) as Row[];
    const hasMore = rows.length > INVENTORY_LABEL_HISTORY_RESPONSE_LIMIT;
    const items = rows.slice(0, INVENTORY_LABEL_HISTORY_RESPONSE_LIMIT).map(mapInventoryLabelHistory);
    return { items, next_cursor: hasMore ? items.at(-1)?.id ?? null : null };
  }, { query: InventoryLabelHistoryQuery, response: InventoryLabelHistoryResponse });

  app.post("/api/inventory/labels/history/:id/confirm-print", ({ params, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };
    let confirmed: Row | null = null;
    try {
      db.transaction(() => {
        const current = db.query("SELECT * FROM inventory_label_generations WHERE id = ?").get(params.id) as Row | null;
        if (!current) return;
        if (current.physical_print_confirmed_at !== null) {
          confirmed = current;
          return;
        }
        const confirmedAt = new Date().toISOString();
        const update = db.run(
          `UPDATE inventory_label_generations
           SET physical_print_confirmed_at = ?, physical_print_confirmed_by = ?
           WHERE id = ? AND physical_print_confirmed_at IS NULL`,
          [confirmedAt, user.username, params.id],
        );
        if (update.changes === 1) {
          audit(db, user, "CONFIRM_INVENTORY_LABEL_PHYSICAL_PRINT", params.id, ["physical_print_confirmed_at"], {
            generation_id: params.id,
            template_id: current.template_id,
            generation_kind: current.generation_kind,
            asset_count: parseInventoryLabelManifest(String(current.asset_manifest_json)).length,
            output_sha256: current.output_sha256,
            confirmed_at: confirmedAt,
          }, "view_inventory", "LOW", "INVENTORY_LABEL_GENERATION");
        }
        confirmed = db.query("SELECT * FROM inventory_label_generations WHERE id = ?").get(params.id) as Row | null;
      }).immediate();
    } catch {
      set.status = 500;
      return { detail: "The physical-print confirmation could not be recorded." };
    }
    if (!confirmed) {
      set.status = 404;
      return { detail: "Label generation was not found or has expired from history." };
    }
    return mapInventoryLabelHistory(confirmed);
  }, {
    params: t.Object({ id: t.String({ minLength: 1, maxLength: 64 }) }),
    response: InventoryLabelHistoryEntry,
  });

  app.post("/api/inventory/labels/pdf", async ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };
    const db = context.database.client;
    const normalized = normalizeLabelPrintRequest(body as LabelPrintRequestDto);
    if (normalized.kind === "INVALID") {
      set.status = normalized.status;
      return { detail: normalized.detail };
    }
    const state = readLabelPrintState(db, normalized.request);
    if (state.textLimitDiagnostics.length > 0) {
      set.status = 422;
      return { detail: "Some label fields exceed the safe rendering limit.", diagnostics: state.textLimitDiagnostics };
    }
    if (state.missingAssetIds.length > 0) {
      set.status = 422;
      return {
        detail: "Some selected assets no longer exist. Refresh the inventory selection before generating labels.",
        missing_asset_ids: state.missingAssetIds,
      };
    }
    if (state.assets.length === 0) {
      set.status = 400;
      return { detail: "No valid assets selected for printing" };
    }
    if (state.replacementError) {
      set.status = state.replacementError.status;
      return { detail: state.replacementError.detail };
    }

    const releaseRender = acquireInventoryLabelRender();
    if (!releaseRender) {
      set.status = 429;
      set.headers["retry-after"] = "1";
      return { detail: "Label rendering is busy. Retry shortly." };
    }
    try {
      const snapshot = await resolveLabelPrintSnapshot(db, reportStorageDir, normalized.request, user, state);
      const consistencyError = validateLabelPreviewToken(
        body.preview_token,
        snapshot,
        user,
        context.config.authCookieSecret,
        snapshot.state.settings.layout_version === INVENTORY_LABEL_LAYOUT_V2_VERSION,
      );
      if (consistencyError) {
        set.status = 409;
        return consistencyError;
      }
      if (inventoryLabelManifestByteLength(snapshot.state.assets) > INVENTORY_LABEL_MANIFEST_MAX_BYTES) {
        set.status = 413;
        return { detail: "The selected assets exceed the 32 KiB history manifest limit." };
      }
      const pdfBytes = await generateAssetLabelsPdf(snapshot.state.assets, inventoryLabelPdfOptions(snapshot));
      if (!inventoryLabelPdfSizeIsAdmissible(pdfBytes.byteLength)) {
        set.status = 413;
        return { detail: "Generated PDF exceeds the 10 MiB limit. Split the batch and generate fewer labels at a time." };
      }
      assertLabelSnapshotCurrent(db, snapshot, user);
      const generationId = randomUUID();
      try {
        persistInventoryLabelGeneration(db, user, {
          id: generationId,
          generatedAt: new Date().toISOString(),
          templateId: snapshot.state.template.id,
          layoutVersion: snapshot.state.settings.layout_version,
          ...snapshot.state.generation,
          assets: snapshot.state.assets,
          startingIndex: snapshot.state.startingIndex,
          pageCount: paginateLabelItems(snapshot.state.template, snapshot.state.assets, snapshot.state.startingIndex).length,
          monochrome: snapshot.state.monochrome,
          cuttingGuides: snapshot.state.cuttingGuides,
          offsetXmm: snapshot.state.offsetXmm,
          offsetYmm: snapshot.state.offsetYmm,
          pdfBytes,
          snapshot,
        });
      } catch (error) {
        if (error instanceof LabelPreviewStateError) return labelPreviewStateErrorResponse(set, error);
        if (error instanceof Error && error.message === "INVENTORY_LABEL_HISTORY_MANIFEST_TOO_LARGE") {
          set.status = 413;
          return { detail: "The selected assets exceed the 32 KiB history manifest limit." };
        }
        console.error("[INVENTORY_LABEL_HISTORY_PERSISTENCE_FAILED]");
        set.status = 500;
        return { detail: "The generated PDF could not be recorded securely; no PDF was returned." };
      }

      const filename = `label-aset-${snapshot.state.template.id}-${new Date().toISOString().slice(0, 10)}.pdf`;

      return new Response(pdfBytes, {
        headers: {
          "content-type": "application/pdf",
          "content-disposition": `inline; filename="${filename}"`,
          "cache-control": "no-store, no-cache, must-revalidate, private",
          "x-inventory-label-generation-id": generationId,
        },
      });
    } catch (error) {
      if (error instanceof LabelPreviewStateError) return labelPreviewStateErrorResponse(set, error);
      const brandingError = failUnavailableLabelBranding(set, error);
      if (brandingError) return brandingError;
      if (error instanceof LabelContentFitError) {
        set.status = 422;
        return { detail: error.message, diagnostics: error.diagnostics };
      }
      set.status = 500;
      return { detail: "Failed to generate PDF labels." };
    } finally {
      releaseRender();
    }
  }, { body: LabelPrintRequest, response: {
    409: LabelPrintConflictError,
    413: LabelPrintOperationError,
    422: LabelPrintPdfError,
    429: LabelPrintOperationError,
  } });

  app.post("/api/inventory/labels/calibration-pdf", async ({ body, set, ...ctx }: Context) => {
    const user = actor(context, { set, ...ctx }, { capability: "view_inventory" });
    if (!user) return { detail: "Authentication required" };

    const template = getLabelTemplate(body.template_id);
    if (!template) {
      set.status = 400;
      return { detail: `Unknown label template: ${body.template_id}` };
    }

    try {
      validateCalibrationOffsets(
        template,
        body.offset_x_mm ?? template.defaultOffsetXMm,
        body.offset_y_mm ?? template.defaultOffsetYMm,
      );
    } catch (err: any) {
      set.status = 400;
      return { detail: err.message };
    }

    const pdfBytes = await generateCalibrationPdf({
      templateId: body.template_id,
      offsetXmm: body.offset_x_mm ?? template.defaultOffsetXMm,
      offsetYmm: body.offset_y_mm ?? template.defaultOffsetYMm,
      monochrome: body.monochrome ?? false,
      cuttingGuides: body.cutting_guides,
    });

    const filename = `kalibrasi-label-${body.template_id}.pdf`;
    return new Response(pdfBytes, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="${filename}"`,
        "cache-control": "no-store",
      },
    });
  }, { body: LabelCalibrationRequest });
}
