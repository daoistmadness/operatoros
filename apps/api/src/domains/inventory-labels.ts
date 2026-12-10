import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from "pdf-lib";
import UPNGModule from "@pdf-lib/upng";
import { decode as decodeJpeg } from "jpeg-js";
import { deflateSync } from "node:zlib";
import {
  getLabelTemplate,
  getRegisteredLabelTemplates,
  paginateLabelItems,
  validateCalibrationOffsets,
  type LabelSlotPosition,
  type ResolvedLabelTemplate,
} from "@operatoros/contracts/inventory";
import type { LabelFitDiagnosticDto, LabelFitFieldDto } from "@operatoros/contracts/inventory";
import type { InventoryLabelHeaderMode, InventoryLabelLayoutVersion } from "@operatoros/contracts/inventory";
import { normalizeJpegOrientation, SCHOOL_LOGO_MAX_PIXELS, validateSchoolLogo } from "./report-branding-logo";

const UPNG = UPNGModule as unknown as {
  decode(buffer: ArrayBuffer): { width: number; height: number };
  toRGBA8(image: unknown): ArrayBuffer[];
};

export const MM_TO_PT = 72 / 25.4; // 2.834645669291339
export const INVENTORY_LABEL_LAYOUT_VERSION = "institutional-v1";
export const INVENTORY_LABEL_LAYOUT_V2_VERSION = "institutional-v2";
// Increment when output-affecting renderer behavior changes.
export const INVENTORY_LABEL_RENDERER_VERSION = "2";
export const INVENTORY_LABEL_MAX_TEXT_CODE_POINTS = 4096;

export interface LabelAssetItem {
  id: string;
  asset_code: string;
  item_name: string;
  school_unit_name: string;
  category: string;
  funding_code: string;
  brand?: string | null;
  location?: string | null;
  funding_source: string;
  budget_year: number;
  condition: string;
}

export interface LabelBranding {
  institutionName?: string;
  logo?: { format: "png" | "jpg"; bytes: Uint8Array };
}

export interface LabelPdfOptions {
  templateId: string;
  layoutVersion?: InventoryLabelLayoutVersion;
  headerMode?: InventoryLabelHeaderMode;
  templateOverride?: ResolvedLabelTemplate;
  startingIndex?: number;
  offsetXmm?: number;
  offsetYmm?: number;
  monochrome?: boolean;
  cuttingGuides?: boolean;
  branding?: LabelBranding;
}

export interface CalibrationPdfOptions {
  templateId: string;
  templateOverride?: ResolvedLabelTemplate;
  offsetXmm?: number;
  offsetYmm?: number;
  monochrome?: boolean;
  cuttingGuides?: boolean;
}

export interface LabelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LabelTextPlacement extends LabelRect {
  field: LabelFitFieldDto;
  text: string;
  fontSize: number;
  font: PDFFont;
  color: ReturnType<typeof rgb>;
  baselineY: number;
}

export interface AssetLabelLayout {
  assetId: string;
  assetCode: string;
  pageNumber: number;
  slot: LabelSlotPosition;
  labelBounds: LabelRect;
  contentBounds: LabelRect;
  textRuns: LabelTextPlacement[];
  logo: { image: PDFImage; bounds: LabelRect } | null;
  accentY: number;
  accentColor: ReturnType<typeof rgb>;
}

export interface LabelPreflightResult {
  template: ResolvedLabelTemplate;
  startingIndex: number;
  pages: ReturnType<typeof paginateLabelItems<LabelAssetItem>>;
  layouts: AssetLabelLayout[];
  fits: boolean;
  diagnostics: LabelFitDiagnosticDto[];
}

export class LabelContentFitError extends Error {
  constructor(readonly diagnostics: LabelFitDiagnosticDto[]) {
    super(diagnostics[0]?.message ?? "Label content does not fit the selected template.");
    this.name = "LabelContentFitError";
  }
}

export class LabelLogoPreparationError extends Error {
  constructor() {
    super("LABEL_LOGO_PREPARATION_FAILED");
    this.name = "LabelLogoPreparationError";
  }
}

interface TextBlock {
  field: LabelFitFieldDto;
  lines: string[];
  font: PDFFont;
  fontSize: number;
  color: ReturnType<typeof rgb>;
  height: number;
  lineHeight: number;
}

interface PreparedLabelPdf extends LabelPreflightResult {
  document: PDFDocument;
  logoImage: PDFImage | null;
  offsetXmm: number;
  offsetYmm: number;
  monochrome: boolean;
  cuttingGuides: boolean;
}

const READABILITY = {
  standard: {
    header: { preferred: 7.5, minimum: 6.5 },
    code: { preferred: 14, minimum: 9.5 },
    item: { preferred: 9, minimum: 7 },
    metadata: { preferred: 6.8, minimum: 5.8 },
    funding: { preferred: 7, minimum: 5.8 },
    logoWidthMm: 10,
    logoHeightMm: 5.5,
    logoGapMm: 1.2,
    blockGapPt: 1.6,
    lineGapPt: 0.6,
  },
  compact: {
    header: { preferred: 5.8, minimum: 5.2 },
    code: { preferred: 10, minimum: 7.5 },
    item: { preferred: 7, minimum: 5.8 },
    metadata: { preferred: 5.6, minimum: 5.2 },
    funding: { preferred: 5.6, minimum: 5.2 },
    logoWidthMm: 7,
    logoHeightMm: 3.8,
    logoGapMm: 0.9,
    blockGapPt: 0.8,
    lineGapPt: 0.25,
  },
} as const;

function resolveTemplateOrThrow(templateId: string, override?: ResolvedLabelTemplate): ResolvedLabelTemplate {
  const template = override ?? getLabelTemplate(templateId);
  if (!template) {
    throw new Error(`Unknown label template: '${templateId}'`);
  }
  return template;
}

function drawCuttingGuidesForSlot(
  page: any,
  xPt: number,
  yPt: number,
  wPt: number,
  hPt: number,
  color: ReturnType<typeof rgb>,
) {
  const tickLen = 3.5; // ~1.2 mm corner crop ticks
  const corners = [
    // Bottom-left
    { sx: xPt - tickLen, sy: yPt, ex: xPt, ey: yPt },
    { sx: xPt, sy: yPt - tickLen, ex: xPt, ey: yPt },
    // Bottom-right
    { sx: xPt + wPt, sy: yPt, ex: xPt + wPt + tickLen, ey: yPt },
    { sx: xPt + wPt, sy: yPt - tickLen, ex: xPt + wPt, ey: yPt },
    // Top-left
    { sx: xPt - tickLen, sy: yPt + hPt, ex: xPt, ey: yPt + hPt },
    { sx: xPt, sy: yPt + hPt, ex: xPt, ey: yPt + hPt + tickLen },
    // Top-right
    { sx: xPt + wPt, sy: yPt + hPt, ex: xPt + wPt + tickLen, ey: yPt + hPt },
    { sx: xPt + wPt, sy: yPt + hPt, ex: xPt + wPt, ey: yPt + hPt + tickLen },
  ];

  for (const c of corners) {
    page.drawLine({
      start: { x: c.sx, y: c.sy },
      end: { x: c.ex, y: c.ey },
      thickness: 0.4,
      color,
    });
  }
}

function toPdfRect(
  template: ResolvedLabelTemplate,
  slot: LabelSlotPosition,
  offsetXmm: number,
  offsetYmm: number,
) {
  return {
    x: (slot.xMm + offsetXmm) * MM_TO_PT,
    y: (template.pageHeightMm - slot.yTopMm - slot.heightMm + offsetYmm) * MM_TO_PT,
    w: slot.widthMm * MM_TO_PT,
    h: slot.heightMm * MM_TO_PT,
  };
}

function measuredLineHeight(font: PDFFont, fontSize: number, lineGapPt: number): number {
  return font.heightAtSize(fontSize, { descender: true }) + lineGapPt;
}

function wrapMeasuredText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  font.encodeText(text);
  const words = text.trim().replace(/\s+/gu, " ").split(" ").filter(Boolean);
  if (!words.length) return [];

  const lines: string[] = [];
  let current = "";
  const pushLongWord = (word: string) => {
    const parts: string[] = [];
    let part = "";
    for (const character of Array.from(word)) {
      font.encodeText(character);
      if (font.widthOfTextAtSize(character, fontSize) > maxWidth) return false;
      if (part && font.widthOfTextAtSize(part + character, fontSize) > maxWidth) {
        parts.push(part);
        part = character;
      } else {
        part += character;
      }
    }
    if (part) parts.push(part);
    if (parts.length > 1) {
      if (current) lines.push(current);
      lines.push(...parts.slice(0, -1));
      current = parts.at(-1) ?? "";
    } else {
      current = parts[0] ?? "";
    }
    return true;
  };

  for (const word of words) {
    if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
      if (!pushLongWord(word)) return [];
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function recommendedTemplate(template: ResolvedLabelTemplate): ResolvedLabelTemplate | undefined {
  if (template.contentPreset !== "compact") return undefined;
  const larger = getRegisteredLabelTemplates().filter((candidate) =>
    candidate.contentPreset === "standard" &&
    candidate.labelWidthMm >= template.labelWidthMm &&
    candidate.labelHeightMm >= template.labelHeightMm &&
    (candidate.labelWidthMm > template.labelWidthMm || candidate.labelHeightMm > template.labelHeightMm),
  );
  return larger.find((candidate) => candidate.family === template.family) ?? larger[0];
}

function makeFitDiagnostic(
  asset: Pick<LabelAssetItem, "id" | "asset_code">,
  template: ResolvedLabelTemplate,
  field: LabelFitFieldDto,
  code: LabelFitDiagnosticDto["code"],
  textLimitExceeded = false,
): LabelFitDiagnosticDto {
  const fieldNames: Record<LabelFitFieldDto, string> = {
    institution_name: "Nama institusi",
    school_unit_name: "Identitas unit sekolah",
    asset_code: "Kode aset",
    item_name: "Nama aset",
    brand: "Merek",
    location: "Lokasi",
    funding_source: "Sumber dana dan tahun anggaran",
  };
  const recommended = textLimitExceeded ? undefined : recommendedTemplate(template);
  const message = textLimitExceeded
    ? `${fieldNames[field]} aset ${asset.asset_code} melebihi batas rendering aman ${INVENTORY_LABEL_MAX_TEXT_CODE_POINTS} karakter pada ${template.name}. Perpendek nilai ini sebelum mencetak.`
    : code === "UNSUPPORTED_GLYPH"
    ? `${fieldNames[field]} aset ${asset.asset_code} berisi karakter yang tidak didukung font label.`
    : `${fieldNames[field]} aset ${asset.asset_code} tidak muat pada ${template.name}.${recommended ? ` Gunakan ${recommended.name}.` : ""}`;
  return {
    asset_id: asset.id,
    asset_code: asset.asset_code,
    field,
    template_id: template.id,
    template_name: template.name,
    code,
    message,
    ...(recommended ? { recommended_template_id: recommended.id } : {}),
  };
}

export function makeLabelTextLimitDiagnostic(
  assetId: string,
  assetCode: string,
  template: ResolvedLabelTemplate,
  field: LabelFitFieldDto,
): LabelFitDiagnosticDto {
  return makeFitDiagnostic({ id: assetId, asset_code: assetCode }, template, field, "TEXT_DOES_NOT_FIT", true);
}

export function makeLabelUnsupportedGlyphDiagnostic(
  assetId: string,
  assetCode: string,
  template: ResolvedLabelTemplate,
  field: LabelFitFieldDto,
): LabelFitDiagnosticDto {
  return makeFitDiagnostic({ id: assetId, asset_code: assetCode }, template, field, "UNSUPPORTED_GLYPH");
}

function exceedsLabelTextLimit(value: string): boolean {
  let count = 0;
  for (const _character of value) {
    count += 1;
    if (count > INVENTORY_LABEL_MAX_TEXT_CODE_POINTS) return true;
  }
  return false;
}

function chooseTextBlock(args: {
  asset: LabelAssetItem;
  template: ResolvedLabelTemplate;
  field: LabelFitFieldDto;
  text: string;
  width: number;
  maxLines: number;
  maxHeight?: number;
  font: PDFFont;
  preferred: number;
  minimum: number;
  color: ReturnType<typeof rgb>;
  lineGapPt: number;
}): { block?: TextBlock; diagnostic?: LabelFitDiagnosticDto } {
  if (exceedsLabelTextLimit(args.text)) {
    return { diagnostic: makeFitDiagnostic(args.asset, args.template, args.field, "TEXT_DOES_NOT_FIT", true) };
  }
  const value = args.text.trim();
  if (!value) return { diagnostic: makeFitDiagnostic(args.asset, args.template, args.field, "TEXT_DOES_NOT_FIT") };
  try {
    args.font.encodeText(value);
  } catch {
    return { diagnostic: makeFitDiagnostic(args.asset, args.template, args.field, "UNSUPPORTED_GLYPH") };
  }

  const sizes: number[] = [];
  for (let size = args.preferred; size > args.minimum + 0.001; size -= 0.25) sizes.push(Number(size.toFixed(2)));
  sizes.push(args.minimum);
  for (const fontSize of sizes) {
    const lines = wrapMeasuredText(value, args.font, fontSize, args.width);
    if (!lines.length || lines.length > args.maxLines) continue;
    const lineHeight = measuredLineHeight(args.font, fontSize, args.lineGapPt);
    const height = lines.length * lineHeight;
    if (height > (args.maxHeight ?? Number.POSITIVE_INFINITY)) continue;
    return {
      block: {
        field: args.field,
        lines,
        font: args.font,
        fontSize,
        color: args.color,
        height,
        lineHeight,
      },
    };
  }
  return { diagnostic: makeFitDiagnostic(args.asset, args.template, args.field, "TEXT_DOES_NOT_FIT") };
}

function planAssetLayout(args: {
  asset: LabelAssetItem;
  template: ResolvedLabelTemplate;
  slot: LabelSlotPosition;
  pageNumber: number;
  fonts: { regular: PDFFont; bold: PDFFont };
  logoImage: PDFImage | null;
  options: LabelPdfOptions;
  colors: { primary: ReturnType<typeof rgb>; dark: ReturnType<typeof rgb>; muted: ReturnType<typeof rgb>; accent: ReturnType<typeof rgb> };
}): { layout: AssetLabelLayout; diagnostics: LabelFitDiagnosticDto[] } {
  const { asset, template } = args;
  const baseStyle = READABILITY[template.contentPreset];
  const layoutVersion = args.options.layoutVersion ?? INVENTORY_LABEL_LAYOUT_VERSION;
  const style = layoutVersion === INVENTORY_LABEL_LAYOUT_V2_VERSION
    ? {
      ...baseStyle,
      logoWidthMm: baseStyle.logoWidthMm * 1.15,
      logoHeightMm: baseStyle.logoHeightMm * 1.15,
    }
    : baseStyle;
  const offsetXmm = args.options.offsetXmm ?? template.defaultOffsetXMm;
  const offsetYmm = args.options.offsetYmm ?? template.defaultOffsetYMm;
  const rect = toPdfRect(template, args.slot, offsetXmm, offsetYmm);
  const insetPt = template.safeInsetMm * MM_TO_PT;
  const contentBounds = {
    x: rect.x + insetPt,
    y: rect.y + insetPt,
    width: rect.w - insetPt * 2,
    height: rect.h - insetPt * 2,
  };
  const logoMaxWidth = style.logoWidthMm * MM_TO_PT;
  const logoGap = style.logoGapMm * MM_TO_PT;
  const logoMaxHeight = style.logoHeightMm * MM_TO_PT;
  const scaledLogo = args.logoImage ? args.logoImage.scaleToFit(logoMaxWidth, logoMaxHeight) : null;
  const headerWidth = Math.max(0, contentBounds.width - (args.logoImage ? logoMaxWidth + logoGap : 0));
  const diagnostics: LabelFitDiagnosticDto[] = [];

  const choose = (
    field: LabelFitFieldDto,
    text: string,
    width: number,
    maxLines: number,
    size: { preferred: number; minimum: number },
    font: PDFFont,
    color: ReturnType<typeof rgb>,
    maxHeight?: number,
  ) => {
    const result = chooseTextBlock({
      asset,
      template,
      field,
      text,
      width,
      maxLines,
      maxHeight,
      font,
      preferred: size.preferred,
      minimum: size.minimum,
      color,
      lineGapPt: style.lineGapPt,
    });
    if (result.diagnostic) diagnostics.push(result.diagnostic);
    return result.block;
  };

  const headerMode = args.options.headerMode ?? "LOGO_AND_NAME";
  const institutionName = layoutVersion === INVENTORY_LABEL_LAYOUT_V2_VERSION && headerMode === "LOGO_ONLY"
    ? undefined
    : args.options.branding?.institutionName;
  const hasInstitutionName = institutionName !== undefined;
  const headerColumnGap = hasInstitutionName ? style.blockGapPt : 0;
  const institutionWidth = hasInstitutionName
    ? (headerWidth - headerColumnGap) * (layoutVersion === INVENTORY_LABEL_LAYOUT_V2_VERSION ? 0.55 : 0.62)
    : 0;
  const schoolUnitWidth = hasInstitutionName ? headerWidth - institutionWidth - headerColumnGap : headerWidth;
  const institution = institutionName !== undefined
    ? choose("institution_name", institutionName, institutionWidth, 2, style.header, args.fonts.bold, args.colors.primary)
    : undefined;
  const schoolUnit = choose("school_unit_name", asset.school_unit_name, schoolUnitWidth, 2, style.header, args.fonts.bold, args.colors.primary);
  const headerBlocks = [institution, schoolUnit].filter((block): block is TextBlock => Boolean(block));
  const headerTextHeight = Math.max(0, ...headerBlocks.map((block) => block.height));
  const codeSize = layoutVersion === INVENTORY_LABEL_LAYOUT_V2_VERSION
    ? { preferred: style.code.preferred + 1, minimum: style.code.minimum + 0.5 }
    : style.code;
  const code = choose("asset_code", asset.asset_code, contentBounds.width, 2, codeSize, args.fonts.bold, args.colors.primary);
  const optional: TextBlock[] = [];
  if (template.contentPreset === "standard" && asset.brand) {
    const block = choose("brand", asset.brand, contentBounds.width, 2, style.metadata, args.fonts.regular, args.colors.muted);
    if (block) optional.push(block);
  }
  if (asset.location && (template.contentPreset === "standard" || template.contentPreset === "compact")) {
    const block = choose("location", asset.location, contentBounds.width, 2, style.metadata, args.fonts.regular, args.colors.muted);
    if (block) optional.push(block);
  }
  const funding = choose(
    "funding_source",
    `Sumber: ${asset.funding_source} (${asset.budget_year})`,
    contentBounds.width,
    2,
    style.funding,
    args.fonts.regular,
    args.colors.dark,
  );

  const headerExtraHeight = scaledLogo && headerBlocks.length > 0 ? Math.max(0, scaledLogo.height - headerTextHeight) : 0;
  const headerHeight = headerTextHeight + headerExtraHeight;
  const bodyFixedBlocks = [code, ...optional, funding].filter((block): block is TextBlock => Boolean(block));
  const fixedHeight = headerHeight + bodyFixedBlocks.reduce((sum, block) => sum + block.height, 0);
  const fixedGapCount = bodyFixedBlocks.length + (headerBlocks.length > 0 ? 1 : 0);
  const nameMaxHeight = Math.max(0, contentBounds.height - fixedHeight - fixedGapCount * style.blockGapPt);
  const itemName = choose(
    "item_name",
    asset.item_name,
    contentBounds.width,
    Math.max(1, Math.ceil(nameMaxHeight / measuredLineHeight(args.fonts.bold, style.item.minimum, style.lineGapPt))),
    style.item,
    args.fonts.bold,
    args.colors.dark,
    nameMaxHeight,
  );
  const bodyBlocks = [code, itemName, ...optional, funding].filter((block): block is TextBlock => Boolean(block));

  const textRuns: LabelTextPlacement[] = [];
  const appendBlock = (block: TextBlock, x: number, startTop: number, rightBoundary?: number) => {
    let cursorTop = startTop;
    for (let lineIndex = 0; lineIndex < block.lines.length; lineIndex++) {
      const text = block.lines[lineIndex]!;
      const ascent = block.font.heightAtSize(block.fontSize);
      const totalHeight = block.font.heightAtSize(block.fontSize, { descender: true });
      const height = Math.max(totalHeight, ascent);
      const baselineY = cursorTop - ascent;
      const width = block.font.widthOfTextAtSize(text, block.fontSize);
      textRuns.push({
        field: block.field,
        text,
        x: rightBoundary === undefined ? x : rightBoundary - width,
        y: baselineY - (height - ascent),
        width,
        height,
        fontSize: block.fontSize,
        font: block.font,
        color: block.color,
        baselineY,
      });
      cursorTop -= block.lineHeight;
    }
    return cursorTop;
  };
  const headerTop = contentBounds.y + contentBounds.height;
  const logoColumnWidth = args.logoImage ? logoMaxWidth + logoGap : 0;
  if (institution) appendBlock(institution, contentBounds.x + logoColumnWidth, headerTop);
  if (schoolUnit) {
    const schoolUnitX = contentBounds.x + logoColumnWidth + (institution ? institutionWidth + headerColumnGap : 0);
    const schoolUnitRightBoundary = layoutVersion === INVENTORY_LABEL_LAYOUT_V2_VERSION
      ? contentBounds.x + contentBounds.width
      : undefined;
    appendBlock(schoolUnit, schoolUnitX, headerTop, schoolUnitRightBoundary);
  }
  let cursorTop = headerTop - headerHeight;
  const accentY = cursorTop - style.blockGapPt / 2;
  for (const block of bodyBlocks) {
    cursorTop -= style.blockGapPt;
    cursorTop = appendBlock(block, contentBounds.x, cursorTop);
  }

  let logo: AssetLabelLayout["logo"] = null;
  if (args.logoImage && headerBlocks.length > 0 && scaledLogo) {
    logo = {
      image: args.logoImage,
      bounds: {
        x: contentBounds.x + (logoMaxWidth - scaledLogo.width) / 2,
        y: contentBounds.y + contentBounds.height - headerHeight + (headerHeight - scaledLogo.height) / 2,
        width: scaledLogo.width,
        height: scaledLogo.height,
      },
    };
  }
  const isBospReguler = asset.funding_code === "BOSP_REGULER" ||
    asset.funding_source.trim().toLowerCase() === "bosp reguler";

  return {
    layout: {
      assetId: asset.id,
      assetCode: asset.asset_code,
      pageNumber: args.pageNumber,
      slot: args.slot,
      labelBounds: { x: rect.x, y: rect.y, width: rect.w, height: rect.h },
      contentBounds,
      textRuns,
      logo,
      accentY,
      accentColor: isBospReguler
        ? args.colors.primary
        : args.colors.accent,
    },
    diagnostics,
  };
}

function validateLayoutPlacements(
  asset: LabelAssetItem,
  template: ResolvedLabelTemplate,
  layout: AssetLabelLayout,
): LabelFitDiagnosticDto[] {
  const diagnostics: LabelFitDiagnosticDto[] = [];
  const reportedFields = new Set<LabelFitFieldDto>();
  const report = (field: LabelFitFieldDto) => {
    if (reportedFields.has(field)) return;
    reportedFields.add(field);
    diagnostics.push(makeFitDiagnostic(asset, template, field, "TEXT_DOES_NOT_FIT"));
  };
  const { contentBounds } = layout;
  for (const run of layout.textRuns) {
    if (
      run.x < contentBounds.x - 0.01 ||
      run.y < contentBounds.y - 0.01 ||
      run.x + run.width > contentBounds.x + contentBounds.width + 0.01 ||
      run.y + run.height > contentBounds.y + contentBounds.height + 0.01
    ) {
      report(run.field);
    }
  }
  for (let index = 0; index < layout.textRuns.length; index++) {
    const first = layout.textRuns[index]!;
    for (let nextIndex = index + 1; nextIndex < layout.textRuns.length; nextIndex++) {
      const next = layout.textRuns[nextIndex]!;
      const overlapX = first.x < next.x + next.width - 0.01 && first.x + first.width > next.x + 0.01;
      const overlapY = first.y < next.y + next.height - 0.01 && first.y + first.height > next.y + 0.01;
      if (overlapX && overlapY) {
        report(first.field);
        report(next.field);
      }
    }
  }
  if (layout.logo) {
    const logo = layout.logo.bounds;
    if (
      logo.x < contentBounds.x - 0.01 ||
      logo.y < contentBounds.y - 0.01 ||
      logo.x + logo.width > contentBounds.x + contentBounds.width + 0.01 ||
      logo.y + logo.height > contentBounds.y + contentBounds.height + 0.01
    ) {
      report("school_unit_name");
    }
    for (const run of layout.textRuns) {
      const overlapX = logo.x < run.x + run.width - 0.01 && logo.x + logo.width > run.x + 0.01;
      const overlapY = logo.y < run.y + run.height - 0.01 && logo.y + logo.height > run.y + 0.01;
      if (overlapX && overlapY) {
        report("school_unit_name");
        report(run.field);
      }
    }
  }
  return diagnostics;
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = Uint8Array.from(type, (character) => character.charCodeAt(0));
  const checksumInput = new Uint8Array(typeBytes.length + data.length);
  checksumInput.set(typeBytes);
  checksumInput.set(data, typeBytes.length);
  let checksum = 0xffffffff;
  for (const byte of checksumInput) checksum = PNG_CRC_TABLE[(checksum ^ byte) & 0xff]! ^ (checksum >>> 8);
  checksum = (checksum ^ 0xffffffff) >>> 0;

  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, checksum);
  return chunk;
}

function encodeGrayscalePng(gray: Uint8Array, width: number, height: number): Uint8Array {
  const scanlines = new Uint8Array(height * (width + 1));
  for (let row = 0; row < height; row++) {
    const scanlineOffset = row * (width + 1);
    scanlines[scanlineOffset] = 0;
    scanlines.set(gray.subarray(row * width, (row + 1) * width), scanlineOffset + 1);
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 0, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    Buffer.from(pngChunk("IHDR", header)),
    Buffer.from(pngChunk("IDAT", deflateSync(scanlines))),
    Buffer.from(pngChunk("IEND", new Uint8Array(0))),
  ]));
}

async function monochromeLogoPng(logo: NonNullable<LabelBranding["logo"]>): Promise<Uint8Array> {
  const mimeType = logo.format === "png" ? "image/png" : "image/jpeg";
  let validated: Awaited<ReturnType<typeof validateSchoolLogo>>;
  try { validated = await validateSchoolLogo(logo.bytes, mimeType); }
  catch { throw new LabelLogoPreparationError(); }
  const { width, height } = validated;
  const pixelCount = width * height;
  if (!Number.isSafeInteger(pixelCount) || pixelCount > SCHOOL_LOGO_MAX_PIXELS) throw new LabelLogoPreparationError();

  let rgba: Uint8Array;
  try {
    if (logo.format === "png") {
      const decoded = UPNG.decode(asArrayBuffer(logo.bytes));
      rgba = new Uint8Array(UPNG.toRGBA8(decoded)[0] ?? new ArrayBuffer(0));
    } else {
      rgba = decodeJpeg(logo.bytes, {
        useTArray: true,
        tolerantDecoding: false,
        maxResolutionInMP: SCHOOL_LOGO_MAX_PIXELS / 1_000_000,
        maxMemoryUsageInMB: 64,
      }).data;
    }
  } catch {
    throw new LabelLogoPreparationError();
  }
  if (rgba.byteLength !== pixelCount * 4) throw new LabelLogoPreparationError();

  const gray = new Uint8Array(pixelCount);
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const offset = pixel * 4;
    const alpha = rgba[offset + 3]!;
    const red = (rgba[offset]! * alpha + 255 * (255 - alpha)) / 255;
    const green = (rgba[offset + 1]! * alpha + 255 * (255 - alpha)) / 255;
    const blue = (rgba[offset + 2]! * alpha + 255 * (255 - alpha)) / 255;
    gray[pixel] = Math.round(0.299 * red + 0.587 * green + 0.114 * blue);
  }
  return encodeGrayscalePng(gray, width, height);
}

async function prepareLabelPdf(assets: LabelAssetItem[], options: LabelPdfOptions): Promise<PreparedLabelPdf> {
  const template = resolveTemplateOrThrow(options.templateId, options.templateOverride);
  const offsetXmm = options.offsetXmm ?? template.defaultOffsetXMm;
  const offsetYmm = options.offsetYmm ?? template.defaultOffsetYMm;
  validateCalibrationOffsets(template, offsetXmm, offsetYmm);

  const startingIndex = options.startingIndex ?? 0;
  if (startingIndex < 0 || startingIndex >= template.slotsPerPage) {
    throw new Error(
      `Invalid starting_index ${startingIndex} for template '${template.id}' (valid range: 0..${template.slotsPerPage - 1})`,
    );
  }

  const document = await PDFDocument.create();
  const fonts = {
    regular: await document.embedFont(StandardFonts.Helvetica),
    bold: await document.embedFont(StandardFonts.HelveticaBold),
  };
  const monochrome = options.monochrome ?? false;
  const logo = options.layoutVersion === INVENTORY_LABEL_LAYOUT_V2_VERSION && options.headerMode === "NAME_ONLY"
    ? undefined
    : options.branding?.logo;
  let logoImage: PDFImage | null = null;
  if (logo) {
    let renderLogo = logo;
    if (logo.format === "jpg") {
      try { renderLogo = { ...logo, bytes: normalizeJpegOrientation(logo.bytes) }; }
      catch { throw new LabelLogoPreparationError(); }
    }
    logoImage = monochrome
      ? await document.embedPng(await monochromeLogoPng(renderLogo))
      : renderLogo.format === "png"
        ? await document.embedPng(renderLogo.bytes)
        : await document.embedJpg(renderLogo.bytes);
  }
  const colors = {
    primary: monochrome ? rgb(0, 0, 0) : rgb(0.12, 0.23, 0.54),
    dark: rgb(0.06, 0.09, 0.16),
    muted: rgb(0.35, 0.40, 0.48),
    accent: monochrome ? rgb(0.25, 0.25, 0.25) : rgb(0.75, 0.56, 0.08),
  };
  if (monochrome) {
    colors.dark = rgb(0, 0, 0);
    colors.muted = rgb(0.2, 0.2, 0.2);
  }

  const pages = paginateLabelItems(template, assets, startingIndex);
  const layouts: AssetLabelLayout[] = [];
  const diagnostics: LabelFitDiagnosticDto[] = [];
  for (const page of pages) {
    for (const { slot, item } of page.slots) {
      const planned = planAssetLayout({
        asset: item,
        template,
        slot,
        pageNumber: page.pageNumber,
        fonts,
        logoImage,
        options: { ...options, offsetXmm, offsetYmm },
        colors,
      });
      layouts.push(planned.layout);
      diagnostics.push(...planned.diagnostics);
      diagnostics.push(...validateLayoutPlacements(item, template, planned.layout));
    }
  }

  return {
    document,
    logoImage,
    template,
    startingIndex,
    pages,
    layouts,
    fits: diagnostics.length === 0,
    diagnostics,
    offsetXmm,
    offsetYmm,
    monochrome,
    cuttingGuides: options.cuttingGuides ?? template.defaultCuttingGuides,
  };
}

export async function preflightAssetLabels(
  assets: LabelAssetItem[],
  options: LabelPdfOptions,
): Promise<LabelPreflightResult> {
  const prepared = await prepareLabelPdf(assets, options);
  return {
    template: prepared.template,
    startingIndex: prepared.startingIndex,
    pages: prepared.pages,
    layouts: prepared.layouts,
    fits: prepared.fits,
    diagnostics: prepared.diagnostics,
  };
}

export async function generateAssetLabelsPdf(
  assets: LabelAssetItem[],
  options: LabelPdfOptions,
): Promise<Uint8Array> {
  const prepared = await prepareLabelPdf(assets, options);
  if (!prepared.fits) throw new LabelContentFitError(prepared.diagnostics);

  const showCuttingGuides = prepared.template.supportsCuttingGuides && prepared.cuttingGuides;
  const colorBorder = prepared.monochrome ? rgb(0.72, 0.72, 0.72) : rgb(0.82, 0.85, 0.90);
  const colorGuide = prepared.monochrome ? rgb(0.35, 0.35, 0.35) : rgb(0.55, 0.60, 0.68);
  const pagesByNumber = new Map<number, ReturnType<typeof prepared.document.addPage>>();

  for (const allocation of prepared.pages) {
    const page = prepared.document.addPage([
      prepared.template.pageWidthMm * MM_TO_PT,
      prepared.template.pageHeightMm * MM_TO_PT,
    ]);
    pagesByNumber.set(allocation.pageNumber, page);
    for (const { slot } of allocation.slots) {
      const { x, y, w, h } = toPdfRect(prepared.template, slot, prepared.offsetXmm, prepared.offsetYmm);
      page.drawRectangle({
        x,
        y,
        width: w,
        height: h,
        borderColor: showCuttingGuides ? colorGuide : colorBorder,
        borderWidth: showCuttingGuides ? 0.5 : 0.35,
      });
      if (showCuttingGuides) drawCuttingGuidesForSlot(page, x, y, w, h, colorGuide);
    }
  }

  for (const layout of prepared.layouts) {
    const page = pagesByNumber.get(layout.pageNumber)!;
    const { contentBounds } = layout;
    page.drawLine({
      start: { x: contentBounds.x, y: layout.accentY },
      end: { x: contentBounds.x + contentBounds.width, y: layout.accentY },
      thickness: prepared.template.contentPreset === "standard" ? 0.65 : 0.4,
      color: layout.accentColor,
    });
    if (layout.logo) {
      page.drawImage(layout.logo.image, {
        x: layout.logo.bounds.x,
        y: layout.logo.bounds.y,
        width: layout.logo.bounds.width,
        height: layout.logo.bounds.height,
      });
    }
    for (const run of layout.textRuns) {
      page.drawText(run.text, {
        x: run.x,
        y: run.baselineY,
        size: run.fontSize,
        font: run.font,
        color: run.color,
      });
    }
  }

  return await prepared.document.save();
}

export async function generateCalibrationPdf(options: CalibrationPdfOptions): Promise<Uint8Array> {
  const template = resolveTemplateOrThrow(options.templateId, options.templateOverride);
  const offsetXmm = options.offsetXmm ?? template.defaultOffsetXMm;
  const offsetYmm = options.offsetYmm ?? template.defaultOffsetYMm;
  validateCalibrationOffsets(template, offsetXmm, offsetYmm);

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidthPt = template.pageWidthMm * MM_TO_PT;
  const pageHeightPt = template.pageHeightMm * MM_TO_PT;
  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

  const isMono = options.monochrome ?? false;
  const colorMain = isMono ? rgb(0, 0, 0) : rgb(0.12, 0.23, 0.54);
  const colorTarget = isMono ? rgb(0, 0, 0) : rgb(0.80, 0.15, 0.15);
  const colorLight = rgb(0.65, 0.68, 0.72);

  const firstIndex = 0;
  const lastIndex = template.slots.length - 1;

  for (const slot of template.slots) {
    const { x, y, w, h } = toPdfRect(template, slot, offsetXmm, offsetYmm);
    const isTarget = slot.index === firstIndex || slot.index === lastIndex;

    page.drawRectangle({
      x,
      y,
      width: w,
      height: h,
      borderColor: isTarget ? colorTarget : colorLight,
      borderWidth: isTarget ? 0.9 : 0.4,
    });

    if (template.supportsCuttingGuides && (options.cuttingGuides ?? template.defaultCuttingGuides)) {
      drawCuttingGuidesForSlot(page, x, y, w, h, colorLight);
    }

    if (isTarget) {
      // Crosshair at slot center
      const cx = x + w / 2;
      const cy = y + h / 2;
      page.drawLine({ start: { x: x + 2, y: cy }, end: { x: x + w - 2, y: cy }, thickness: 0.5, color: colorTarget });
      page.drawLine({ start: { x: cx, y: y + 2 }, end: { x: cx, y: y + h - 2 }, thickness: 0.5, color: colorTarget });
      page.drawText(`#${slot.index + 1} (${slot.xMm.toFixed(1)}, ${slot.yTopMm.toFixed(1)}mm)`, {
        x: x + 4,
        y: y + 4,
        size: 6,
        font: fontBold,
        color: colorTarget,
      });
    } else {
      page.drawText(`#${slot.index + 1}`, {
        x: x + 4,
        y: y + h - 10,
        size: 6,
        font: fontRegular,
        color: colorLight,
      });
    }
  }

  // Calibration header / scale bar placed safely near top-left or bottom depending on page space
  const infoY = template.pageHeightMm > 200 ? 10 : 6;
  page.drawText(
    `KALIBRASI: ${template.name} | Kertas ${template.pageWidthMm.toFixed(1)}x${template.pageHeightMm.toFixed(1)}mm (${template.orientation}) | Offset X=${offsetXmm}mm Y=${offsetYmm}mm (+X kanan, +Y atas) | CETAK SKALA 100% (MATIKAN FIT TO PAGE)`,
    {
      x: 12,
      y: infoY,
      size: 6.5,
      font: fontBold,
      color: colorMain,
    },
  );

  // 50 mm horizontal scale bar
  const barX = 12;
  const barY = infoY + 10;
  const barW = 50 * MM_TO_PT;
  page.drawLine({ start: { x: barX, y: barY }, end: { x: barX + barW, y: barY }, thickness: 1, color: colorMain });
  page.drawLine({ start: { x: barX, y: barY - 3 }, end: { x: barX, y: barY + 3 }, thickness: 1, color: colorMain });
  page.drawLine({ start: { x: barX + barW, y: barY - 3 }, end: { x: barX + barW, y: barY + 3 }, thickness: 1, color: colorMain });
  page.drawText("50 mm", { x: barX + barW + 4, y: barY - 2, size: 6.5, font: fontBold, color: colorMain });

  return await pdfDoc.save();
}
