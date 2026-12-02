import {
  addWorksheet,
  appendRow,
  autoSizeColumns,
  createWorkbook,
  parseExcelDate,
  safeCellValue,
  styleHeader,
  writeXlsxWorkbook,
  type ParsedExcelWorkbook,
} from "@operatoros/excel";
import type {
  AssetCategoryDto,
  AssetConditionDto,
  CreateAssetRequestDto,
  FundingSourceDto,
  InventoryImportIssueDto,
} from "@operatoros/contracts/inventory";
import { ExcelAdmissionError } from "../import/excel-admission";
import { runXlsxReadSubprocess } from "../import/excel-subprocess";

export const INVENTORY_IMPORT_MAX_ROWS = 500;
export const INVENTORY_IMPORT_DATA_SHEET = "Data Aset";
export const INVENTORY_IMPORT_HEADERS = [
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
] as const;

export type InventoryImportReferenceData = {
  schoolUnits: Array<{ id: number; name: string; status: "ACTIVE" | "INACTIVE" }>;
  categories: Array<{ code: AssetCategoryDto; name: string }>;
  fundingSources: Array<{ code: FundingSourceDto; name: string }>;
};

export type InventoryImportWorkbookErrorStatus = 400 | 413 | 422;

export class InventoryImportWorkbookError extends Error {
  constructor(readonly status: InventoryImportWorkbookErrorStatus, message: string) {
    super(message);
    this.name = "InventoryImportWorkbookError";
  }
}

export type ValidInventoryImportRow = {
  kind: "valid";
  rowNumber: number;
  itemName: string;
  payload: CreateAssetRequestDto;
};

export type InvalidInventoryImportRow = {
  kind: "invalid";
  rowNumber: number;
  itemName: string;
  errors: InventoryImportIssueDto[];
};

export type InventoryImportRow = ValidInventoryImportRow | InvalidInventoryImportRow;

export type InventoryImportValidation = {
  rows: InventoryImportRow[];
  validRows: number;
  invalidRows: number;
};

const HEADER_SET = new Set<string>(INVENTORY_IMPORT_HEADERS);

function columnIndex(headers: readonly string[], header: (typeof INVENTORY_IMPORT_HEADERS)[number]): number {
  return headers.indexOf(header);
}

function rawValue(values: readonly unknown[], headers: readonly string[], header: (typeof INVENTORY_IMPORT_HEADERS)[number]): unknown {
  return values[columnIndex(headers, header)];
}

function textValue(
  values: readonly unknown[],
  headers: readonly string[],
  header: (typeof INVENTORY_IMPORT_HEADERS)[number],
  errors: InventoryImportIssueDto[],
): string | null {
  const value = rawValue(values, headers, header);
  if (value == null || typeof value === "string" && value.trim() === "") return null;
  if (typeof value !== "string") {
    errors.push({ column: header, message: "Gunakan nilai teks. Kode dan nomor harus disimpan sebagai teks agar angka nol di depan tidak hilang." });
    return null;
  }
  const normalized = value.trim();
  return normalized || null;
}

function optionalDate(value: unknown, date1904: boolean): string | undefined | null {
  if (value == null || typeof value === "string" && value.trim() === "") return undefined;
  if (typeof value === "string") {
    const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
  if (value instanceof Date || typeof value === "number") return parseExcelDate(value, date1904);
  return null;
}

function conditionValue(value: string | null): AssetConditionDto | null {
  if (value == null || value === "BAIK") return "BAIK";
  if (value === "RUSAK_RINGAN" || value === "RUSAK_BERAT") return value;
  return null;
}

function itemNameForIssue(values: readonly unknown[], headers: readonly string[]): string {
  const value = rawValue(values, headers, "Nama Barang");
  return typeof value === "string" ? value.trim().slice(0, 120) : "";
}

export async function readInventoryImportWorkbook(bytes: Uint8Array, filename: string): Promise<ParsedExcelWorkbook> {
  if (!filename.toLowerCase().endsWith(".xlsx")) {
    throw new InventoryImportWorkbookError(400, "Pilih file XLSX menggunakan template Inventaris OperatorOS.");
  }
  try {
    return await runXlsxReadSubprocess(bytes.slice().buffer, filename);
  } catch (error) {
    if (error instanceof ExcelAdmissionError) throw error;
    throw new InventoryImportWorkbookError(400, "Workbook tidak dapat dibaca. Pastikan file XLSX valid dan tidak memiliki macro atau tautan eksternal.");
  }
}

export function validateInventoryImportWorkbook(
  workbook: ParsedExcelWorkbook,
  references: InventoryImportReferenceData,
): InventoryImportValidation {
  const sheet = workbook.sheets.find((candidate) => candidate.name === INVENTORY_IMPORT_DATA_SHEET);
  if (!sheet) {
    throw new InventoryImportWorkbookError(400, `Workbook harus memiliki sheet '${INVENTORY_IMPORT_DATA_SHEET}'.`);
  }

  const headers = sheet.headers;
  const uniqueHeaders = new Set(headers);
  const missingHeaders = INVENTORY_IMPORT_HEADERS.filter((header) => !uniqueHeaders.has(header));
  const unsupportedHeaders = headers.filter((header) => !HEADER_SET.has(header));
  if (headers.length !== INVENTORY_IMPORT_HEADERS.length || uniqueHeaders.size !== headers.length || missingHeaders.length || unsupportedHeaders.length) {
    throw new InventoryImportWorkbookError(
      400,
      "Header pada sheet Data Aset berubah. Unduh template terbaru dan jangan menambah, menghapus, atau mengganti nama kolom.",
    );
  }
  if (sheet.rows.length === 0) {
    throw new InventoryImportWorkbookError(400, "Sheet Data Aset belum berisi baris aset.");
  }
  if (sheet.rows.length > INVENTORY_IMPORT_MAX_ROWS) {
    throw new InventoryImportWorkbookError(413, `Workbook memuat lebih dari ${INVENTORY_IMPORT_MAX_ROWS} baris aset. Pecah menjadi beberapa workbook.`);
  }

  const unitsById = new Map(references.schoolUnits.map((unit) => [unit.id, unit]));
  const activeCategories = new Set(references.categories.map((item) => item.code));
  const activeFundingSources = new Set(references.fundingSources.map((item) => item.code));
  const rows: InventoryImportRow[] = sheet.rows.map(({ rowNumber, values }) => {
    const errors: InventoryImportIssueDto[] = [];
    const schoolUnitValue = rawValue(values, headers, "Unit Perolehan ID");
    const schoolUnitId = typeof schoolUnitValue === "number" && Number.isSafeInteger(schoolUnitValue)
      ? schoolUnitValue
      : typeof schoolUnitValue === "string" && /^\d+$/.test(schoolUnitValue.trim())
        ? Number(schoolUnitValue.trim())
        : null;
    const schoolUnit = schoolUnitId == null ? undefined : unitsById.get(schoolUnitId);
    if (!schoolUnit || schoolUnit.status !== "ACTIVE") {
      errors.push({ column: "Unit Perolehan ID", message: "Pilih ID unit sekolah aktif dari sheet Referensi." });
    }

    const currentUnitValue = rawValue(values, headers, "Unit Saat Ini ID");
    let currentUnitId: number | undefined;
    if (currentUnitValue != null && !(typeof currentUnitValue === "string" && currentUnitValue.trim() === "")) {
      currentUnitId = typeof currentUnitValue === "number" && Number.isSafeInteger(currentUnitValue)
        ? currentUnitValue
        : typeof currentUnitValue === "string" && /^\d+$/.test(currentUnitValue.trim())
          ? Number(currentUnitValue.trim())
          : undefined;
      if (currentUnitId === undefined || !unitsById.has(currentUnitId)) {
        errors.push({ column: "Unit Saat Ini ID", message: "Gunakan ID unit sekolah yang tersedia pada sheet Referensi, atau biarkan kosong." });
      }
    }

    const category = textValue(values, headers, "Kode Kategori", errors);
    if (!category || !activeCategories.has(category)) {
      errors.push({ column: "Kode Kategori", message: "Kode kategori tidak dikenal atau tidak aktif." });
    }
    const itemName = textValue(values, headers, "Nama Barang", errors);
    if (!itemName) errors.push({ column: "Nama Barang", message: "Nama barang wajib diisi." });

    const brand = textValue(values, headers, "Merek", errors);
    const model = textValue(values, headers, "Model", errors);
    const serialNumber = textValue(values, headers, "Nomor Seri", errors);
    const location = textValue(values, headers, "Lokasi / Ruangan", errors);

    const fundingSource = textValue(values, headers, "Kode Sumber Dana", errors);
    if (!fundingSource || !activeFundingSources.has(fundingSource)) {
      errors.push({ column: "Kode Sumber Dana", message: "Kode sumber dana tidak dikenal atau tidak aktif." });
    }

    const budgetYearValue = rawValue(values, headers, "Tahun Anggaran");
    const budgetYear = typeof budgetYearValue === "number" && Number.isSafeInteger(budgetYearValue)
      ? budgetYearValue
      : typeof budgetYearValue === "string" && /^\d+$/.test(budgetYearValue.trim())
        ? Number(budgetYearValue.trim())
        : null;
    if (budgetYear == null || budgetYear < 2000 || budgetYear > 2100) {
      errors.push({ column: "Tahun Anggaran", message: "Masukkan tahun anggaran bilangan bulat antara 2000 dan 2100." });
    }

    const arkasAccountCode = textValue(values, headers, "Kode Rekening ARKAS", errors);
    const purchaseDocumentReference = textValue(values, headers, "Referensi Dokumen Pembelian", errors);
    const acquisitionDateValue = rawValue(values, headers, "Tanggal Perolehan (YYYY-MM-DD)");
    const acquisitionDate = optionalDate(acquisitionDateValue, workbook.date1904);
    if (acquisitionDate === null) {
      errors.push({ column: "Tanggal Perolehan (YYYY-MM-DD)", message: "Gunakan tanggal valid dengan format YYYY-MM-DD atau sel tanggal Excel." });
    }

    const priceValue = rawValue(values, headers, "Harga (IDR)");
    let price: number | undefined;
    if (priceValue != null && !(typeof priceValue === "string" && priceValue.trim() === "")) {
      if (typeof priceValue !== "number" || !Number.isFinite(priceValue) || priceValue < 0) {
        errors.push({ column: "Harga (IDR)", message: "Harga harus berupa angka nol atau lebih. Jangan masukkan simbol mata uang." });
      } else {
        price = priceValue;
      }
    }

    const conditionText = textValue(values, headers, "Kondisi", errors);
    const condition = conditionValue(conditionText);
    if (condition === null) {
      errors.push({ column: "Kondisi", message: "Pilih BAIK, RUSAK_RINGAN, atau RUSAK_BERAT." });
    }
    const notes = textValue(values, headers, "Catatan", errors);

    if (errors.length || !schoolUnit || !category || !itemName || !fundingSource || budgetYear == null || condition == null || acquisitionDate === null) {
      return { kind: "invalid", rowNumber, itemName: itemNameForIssue(values, headers), errors };
    }

    const payload: CreateAssetRequestDto = {
      school_unit_id: schoolUnit.id,
      ...(currentUnitId !== undefined ? { current_unit_id: currentUnitId } : {}),
      category,
      item_name: itemName,
      ...(brand ? { brand } : {}),
      ...(model ? { model } : {}),
      ...(serialNumber ? { serial_number: serialNumber } : {}),
      ...(location ? { location } : {}),
      funding_source: fundingSource,
      budget_year: budgetYear,
      ...(arkasAccountCode ? { arkas_account_code: arkasAccountCode } : {}),
      ...(purchaseDocumentReference ? { purchase_document_reference: purchaseDocumentReference } : {}),
      ...(acquisitionDate ? { acquisition_date: acquisitionDate } : {}),
      ...(price !== undefined ? { price } : {}),
      condition,
      ...(notes ? { notes } : {}),
    };
    return { kind: "valid", rowNumber, itemName, payload };
  });

  const validRows = rows.filter((row) => row.kind === "valid").length;
  return { rows, validRows, invalidRows: rows.length - validRows };
}

function columnName(index: number): string {
  let value = index;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function addReferenceBlock(
  sheet: ReturnType<typeof addWorksheet>,
  column: number,
  title: string,
  headers: readonly string[],
  rows: readonly (readonly unknown[])[],
  name: string,
  workbook: ReturnType<typeof createWorkbook>,
): void {
  setSafeCellValue(sheet.getCell(1, column), title);
  headers.forEach((header, index) => {
    setSafeCellValue(sheet.getCell(2, column + index), header);
  });
  const dataStartRow = 3;
  rows.forEach((row, rowIndex) => row.forEach((value, index) => {
    setSafeCellValue(sheet.getCell(dataStartRow + rowIndex, column + index), value);
  }));
  if (rows.length > 0) {
    const firstColumn = columnName(column);
    workbook.definedNames.add(`'${sheet.name}'!$${firstColumn}$${dataStartRow}:$${firstColumn}$${dataStartRow + rows.length - 1}`, name);
  }
}

function setSafeCellValue(cell: ReturnType<ReturnType<typeof addWorksheet>["getCell"]>, value: unknown): void {
  const safeValue = safeCellValue(value);
  if (safeValue === null || typeof safeValue === "string" || typeof safeValue === "number" || typeof safeValue === "boolean" || safeValue instanceof Date) {
    cell.value = safeValue;
  }
}

export function createInventoryImportTemplate(references: InventoryImportReferenceData): Promise<Uint8Array> {
  const workbook = createWorkbook({ exportType: "inventory-asset-import-template", sourceSchemaVersion: "1" });
  const data = addWorksheet(workbook, INVENTORY_IMPORT_DATA_SHEET);
  appendRow(data, INVENTORY_IMPORT_HEADERS);
  styleHeader(data);
  data.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  data.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } };
  data.autoFilter = { from: { row: 1, column: 1 }, to: { row: INVENTORY_IMPORT_MAX_ROWS + 1, column: INVENTORY_IMPORT_HEADERS.length } };
  data.columns = INVENTORY_IMPORT_HEADERS.map((header) => ({ header, width: Math.min(Math.max(header.length + 4, 16), 38), style: { numFmt: "@" } }));
  data.getColumn(1).numFmt = "0";
  data.getColumn(2).numFmt = "0";
  data.getColumn(10).numFmt = "0";
  data.getColumn(14).numFmt = "#,##0";

  const referenceSheet = addWorksheet(workbook, "Referensi");
  const activeUnits = references.schoolUnits.filter((unit) => unit.status === "ACTIVE");
  addReferenceBlock(referenceSheet, 1, "Unit Perolehan Aktif", ["ID", "Nama Unit", "Status"], activeUnits.map((unit) => [unit.id, unit.name, unit.status]), "ActiveSchoolUnitIds", workbook);
  addReferenceBlock(referenceSheet, 5, "Unit Saat Ini (termasuk historis)", ["ID", "Nama Unit", "Status"], references.schoolUnits.map((unit) => [unit.id, unit.name, unit.status]), "CurrentSchoolUnitIds", workbook);
  addReferenceBlock(referenceSheet, 9, "Kategori Aktif", ["Kode", "Nama"], references.categories.map((item) => [item.code, item.name]), "ActiveCategoryCodes", workbook);
  addReferenceBlock(referenceSheet, 12, "Sumber Dana Aktif", ["Kode", "Nama"], references.fundingSources.map((item) => [item.code, item.name]), "ActiveFundingCodes", workbook);
  addReferenceBlock(referenceSheet, 15, "Kondisi", ["Kode", "Nama"], [["BAIK", "Baik"], ["RUSAK_RINGAN", "Rusak Ringan"], ["RUSAK_BERAT", "Rusak Berat"]], "AssetConditions", workbook);
  referenceSheet.views = [{ state: "frozen", ySplit: 2 }];
  autoSizeColumns(referenceSheet, 14, 38);

  const activeUnitList = activeUnits.length > 0 ? "=ActiveSchoolUnitIds" : undefined;
  const currentUnitList = references.schoolUnits.length > 0 ? "=CurrentSchoolUnitIds" : undefined;
  const categoryList = references.categories.length > 0 ? "=ActiveCategoryCodes" : undefined;
  const fundingList = references.fundingSources.length > 0 ? "=ActiveFundingCodes" : undefined;
  const conditionList = "=AssetConditions";
  for (let row = 2; row <= INVENTORY_IMPORT_MAX_ROWS + 1; row += 1) {
    if (activeUnitList) data.getCell(row, 1).dataValidation = { type: "list", formulae: [activeUnitList], allowBlank: false, showErrorMessage: true, errorTitle: "Unit perolehan tidak valid", error: "Pilih ID unit aktif dari sheet Referensi." };
    if (currentUnitList) data.getCell(row, 2).dataValidation = { type: "list", formulae: [currentUnitList], allowBlank: true, showErrorMessage: true, errorTitle: "Unit saat ini tidak valid", error: "Pilih ID unit dari sheet Referensi." };
    if (categoryList) data.getCell(row, 3).dataValidation = { type: "list", formulae: [categoryList], allowBlank: false, showErrorMessage: true, errorTitle: "Kategori tidak valid", error: "Pilih kode kategori aktif dari sheet Referensi." };
    if (fundingList) data.getCell(row, 9).dataValidation = { type: "list", formulae: [fundingList], allowBlank: false, showErrorMessage: true, errorTitle: "Sumber dana tidak valid", error: "Pilih kode sumber dana aktif dari sheet Referensi." };
    data.getCell(row, 10).dataValidation = { type: "whole", operator: "between", formulae: [2000, 2100], allowBlank: false, showErrorMessage: true, errorTitle: "Tahun anggaran tidak valid", error: "Masukkan angka tahun 2000 sampai 2100." };
    data.getCell(row, 14).dataValidation = { type: "decimal", operator: "greaterThanOrEqual", formulae: [0], allowBlank: true, showErrorMessage: true, errorTitle: "Harga tidak valid", error: "Masukkan angka nol atau lebih." };
    data.getCell(row, 15).dataValidation = { type: "list", formulae: [conditionList], allowBlank: true, showErrorMessage: true, errorTitle: "Kondisi tidak valid", error: "Pilih kondisi dari daftar." };
  }

  const guide = addWorksheet(workbook, "Panduan");
  const guideRows: readonly (readonly unknown[])[] = [
    ["Impor Aset Inventaris OperatorOS"],
    ["Format", "XLSX saja. Isi sheet Data Aset dan pertahankan nama serta seluruh header."],
    ["Baris", `Satu baris untuk satu aset baru; maksimum ${INVENTORY_IMPORT_MAX_ROWS} aset per workbook.`],
    ["Unit perolehan", "Gunakan ID unit aktif dari sheet Referensi. Unit tidak aktif tidak dapat menjadi pemilik aset baru."],
    ["Unit saat ini", "Boleh kosong untuk memakai unit perolehan. ID unit historis yang masih ada tetap dapat dipilih."],
    ["Kategori dan sumber dana", "Gunakan kode aktif dari sheet Referensi."],
    ["Nomor dan kode", "Simpan nomor seri, kode rekening, dan referensi dokumen sebagai teks agar angka nol di depan tetap ada."],
    ["Tanggal dan harga", "Tanggal gunakan YYYY-MM-DD atau sel tanggal Excel. Harga masukkan sebagai angka tanpa simbol mata uang."],
    ["Kondisi", "Gunakan BAIK, RUSAK_RINGAN, atau RUSAK_BERAT. Jika kosong, kondisi menjadi BAIK."],
    ["Kode aset", "Kode aset dibuat berurutan oleh OperatorOS saat impor. Jangan masukkan kode atau status aset."],
    ["Konfirmasi", "Pratinjau memvalidasi semua baris. Tidak ada data yang disimpan sampai impor dikonfirmasi; satu baris tidak valid membatalkan seluruh workbook."],
    ["Pengulangan", "Mengirim workbook yang sama lagi tidak membuat duplikat; OperatorOS mengembalikan hasil impor sebelumnya."],
  ];
  guideRows.forEach((row) => appendRow(guide, row));
  styleHeader(guide, 1);
  guide.getColumn(1).width = 26;
  guide.getColumn(2).width = 100;
  guide.getColumn(2).alignment = { wrapText: true, vertical: "top" };
  return writeXlsxWorkbook(workbook);
}
