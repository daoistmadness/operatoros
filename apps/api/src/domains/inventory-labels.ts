import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from "pdf-lib";
import {
  getLabelTemplate,
  getRegisteredLabelTemplates,
  paginateLabelItems,
  validateCalibrationOffsets,
  type LabelSlotPosition,
  type ResolvedLabelTemplate,
} from "@operatoros/contracts/inventory";
import type { LabelFitDiagnosticDto, LabelFitFieldDto } from "@operatoros/contracts/inventory";

export const MM_TO_PT = 72 / 25.4; // 2.834645669291339

export interface LabelAssetItem {
  id: string;
  asset_code: string;
  item_name: string;
  school_unit_name: string;
  category: string;
  brand?: string | null;
  location?: string | null;
  funding_source: string;
  budget_year: number;
  condition: string;
}

export interface LabelPdfOptions {
  templateId: string;
  templateOverride?: ResolvedLabelTemplate;
  startingIndex?: number;
  offsetXmm?: number;
  offsetYmm?: number;
  monochrome?: boolean;
  cuttingGuides?: boolean;
  logo?: { format: "png" | "jpg"; bytes: Uint8Array };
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
  asset: LabelAssetItem,
  template: ResolvedLabelTemplate,
  field: LabelFitFieldDto,
  code: LabelFitDiagnosticDto["code"],
): LabelFitDiagnosticDto {
  const fieldNames: Record<LabelFitFieldDto, string> = {
    school_unit_name: "Identitas unit sekolah",
    asset_code: "Kode aset",
    item_name: "Nama aset",
    brand: "Merek",
    location: "Lokasi",
    funding_source: "Sumber dana dan tahun anggaran",
  };
  const recommended = recommendedTemplate(template);
  const message = code === "UNSUPPORTED_GLYPH"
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
  colors: { primary: ReturnType<typeof rgb>; dark: ReturnType<typeof rgb>; muted: ReturnType<typeof rgb> };
}): { layout: AssetLabelLayout; diagnostics: LabelFitDiagnosticDto[] } {
  const { asset, template } = args;
  const style = READABILITY[template.contentPreset];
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

  const header = choose("school_unit_name", asset.school_unit_name, headerWidth, 2, style.header, args.fonts.bold, args.colors.primary);
  const code = choose("asset_code", asset.asset_code, contentBounds.width, 2, style.code, args.fonts.bold, args.colors.primary);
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

  const fixedBlocks = [header, code, ...optional, funding].filter((block): block is TextBlock => Boolean(block));
  const headerExtraHeight = scaledLogo && header ? Math.max(0, scaledLogo.height - header.height) : 0;
  const fixedHeight = fixedBlocks.reduce((sum, block) => sum + block.height, 0) + headerExtraHeight;
  const nameMaxHeight = Math.max(0, contentBounds.height - fixedHeight - fixedBlocks.length * style.blockGapPt);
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
  const blocks = [header, code, itemName, ...optional, funding].filter((block): block is TextBlock => Boolean(block));

  const textRuns: LabelTextPlacement[] = [];
  let cursorTop = contentBounds.y + contentBounds.height;
  let accentY = cursorTop;
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
    const block = blocks[blockIndex]!;
    if (blockIndex > 0) cursorTop -= style.blockGapPt;
    const x = block.field === "school_unit_name" && args.logoImage
      ? contentBounds.x + logoMaxWidth + logoGap
      : contentBounds.x;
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
        x,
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
    if (block.field === "school_unit_name") {
      cursorTop -= headerExtraHeight;
      accentY = cursorTop - style.blockGapPt / 2;
    }
  }

  let logo: AssetLabelLayout["logo"] = null;
  if (args.logoImage && header && scaledLogo) {
    const headerHeight = header.height + headerExtraHeight;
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
  const logoImage = options.logo
    ? options.logo.format === "png"
      ? await document.embedPng(options.logo.bytes)
      : await document.embedJpg(options.logo.bytes)
    : null;
  const monochrome = options.monochrome ?? false;
  const colors = {
    primary: monochrome ? rgb(0, 0, 0) : rgb(0.12, 0.23, 0.54),
    dark: rgb(0.06, 0.09, 0.16),
    muted: rgb(0.35, 0.40, 0.48),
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
  const colorAccent = prepared.monochrome ? rgb(0.25, 0.25, 0.25) : rgb(0.75, 0.56, 0.08);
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
      color: colorAccent,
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
