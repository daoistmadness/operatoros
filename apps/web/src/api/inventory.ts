import type {
  AssetDtoType,
  AssetListResponseDto,
  AssetQueryDto,
  BatchCreateAssetRequestDto,
  CreateAssetRequestDto,
  InventorySummaryResponseDto,
  InventoryMasterDataResponseDto,
  InventorySchoolUnitListResponseDto,
  InventoryMasterEntryDto,
  CreateAssetCategoryRequestDto,
  CreateFundingSourceRequestDto,
  UpdateInventoryMasterEntryRequestDto,
  ReorderInventoryMasterEntriesRequestDto,
  LabelCalibrationRequestDto,
  LabelPrintPreflightResponseDto,
  LabelPrintRequestDto,
  InventoryLabelHistoryResponseDto,
  InventoryLabelSettingsResponseDto,
  InventoryLabelSettingsUpdateRequestDto,
  InventoryLabelSelectionRequestDto,
  InventoryLabelSelectionManifestResponseDto,
  ResolvedLabelTemplate,
  RetireAssetRequestDto,
  UpdateAssetRequestDto,
  InventoryImportPreviewResponseDto,
  InventoryImportCommitResponseDto,
} from "@operatoros/contracts/inventory";
import { apiRequest } from "../lib/api/client";

export type InventorySummaryQuery = Pick<AssetQueryDto, "school_unit_id" | "funding_source" | "budget_year">;

export async function fetchInventorySchoolUnits(): Promise<InventorySchoolUnitListResponseDto> {
  return (await apiRequest<InventorySchoolUnitListResponseDto>({
    path: "/api/inventory/school-units",
  })).data;
}

export async function fetchInventoryMasterData(): Promise<InventoryMasterDataResponseDto> {
  return (await apiRequest<InventoryMasterDataResponseDto>({
    path: "/api/inventory/master-data",
  })).data;
}

export async function createAssetCategory(body: CreateAssetCategoryRequestDto): Promise<InventoryMasterEntryDto> {
  return (await apiRequest<InventoryMasterEntryDto>({
    path: "/api/inventory/master-data/categories",
    method: "POST",
    body,
  })).data;
}

export async function createFundingSource(body: CreateFundingSourceRequestDto): Promise<InventoryMasterEntryDto> {
  return (await apiRequest<InventoryMasterEntryDto>({
    path: "/api/inventory/master-data/funding-sources",
    method: "POST",
    body,
  })).data;
}

export async function updateAssetCategory(code: string, body: UpdateInventoryMasterEntryRequestDto): Promise<InventoryMasterEntryDto> {
  return (await apiRequest<InventoryMasterEntryDto>({
    path: `/api/inventory/master-data/categories/${encodeURIComponent(code)}`,
    method: "PATCH",
    body,
  })).data;
}

export async function updateFundingSource(code: string, body: UpdateInventoryMasterEntryRequestDto): Promise<InventoryMasterEntryDto> {
  return (await apiRequest<InventoryMasterEntryDto>({
    path: `/api/inventory/master-data/funding-sources/${encodeURIComponent(code)}`,
    method: "PATCH",
    body,
  })).data;
}

export async function reorderAssetCategories(body: ReorderInventoryMasterEntriesRequestDto): Promise<void> {
  await apiRequest({ path: "/api/inventory/master-data/categories/order", method: "PUT", body });
}

export async function reorderFundingSources(body: ReorderInventoryMasterEntriesRequestDto): Promise<void> {
  await apiRequest({ path: "/api/inventory/master-data/funding-sources/order", method: "PUT", body });
}

export async function deleteAssetCategory(code: string): Promise<void> {
  await apiRequest({ path: `/api/inventory/master-data/categories/${encodeURIComponent(code)}`, method: "DELETE" });
}

export async function deleteFundingSource(code: string): Promise<void> {
  await apiRequest({ path: `/api/inventory/master-data/funding-sources/${encodeURIComponent(code)}`, method: "DELETE" });
}

export async function fetchInventorySummary(
  query: InventorySummaryQuery = {},
): Promise<InventorySummaryResponseDto> {
  return (await apiRequest<InventorySummaryResponseDto>({
    path: "/api/inventory/summary",
    params: query,
  })).data;
}

export async function fetchAssets(query: AssetQueryDto = {}): Promise<AssetListResponseDto> {
  return (await apiRequest<AssetListResponseDto>({
    path: "/api/inventory/assets",
    params: query,
  })).data;
}

export async function resolveInventoryLabelSelection(
  body: InventoryLabelSelectionRequestDto,
): Promise<InventoryLabelSelectionManifestResponseDto> {
  return (await apiRequest<InventoryLabelSelectionManifestResponseDto>({
    path: "/api/inventory/labels/selection-manifest",
    method: "POST",
    body,
  })).data;
}

export async function fetchAsset(id: string): Promise<AssetDtoType> {
  return (await apiRequest<AssetDtoType>({
    path: `/api/inventory/assets/${id}`,
  })).data;
}

export async function createAsset(body: CreateAssetRequestDto): Promise<AssetDtoType> {
  return (await apiRequest<AssetDtoType>({
    path: "/api/inventory/assets",
    method: "POST",
    body,
  })).data;
}

export async function batchCreateAssets(
  body: BatchCreateAssetRequestDto,
): Promise<{ items: AssetDtoType[]; created_count: number }> {
  return (await apiRequest<{ items: AssetDtoType[]; created_count: number }>({
    path: "/api/inventory/assets/batch",
    method: "POST",
    body,
  })).data;
}

export async function updateAsset(id: string, body: UpdateAssetRequestDto): Promise<AssetDtoType> {
  return (await apiRequest<AssetDtoType>({
    path: `/api/inventory/assets/${id}`,
    method: "PUT",
    body,
  })).data;
}

export async function retireAsset(id: string, body: RetireAssetRequestDto): Promise<AssetDtoType> {
  return (await apiRequest<AssetDtoType>({
    path: `/api/inventory/assets/${id}/retire`,
    method: "POST",
    body,
  })).data;
}

export async function fetchLabelTemplates(): Promise<{ items: ResolvedLabelTemplate[] }> {
  return (await apiRequest<{ items: ResolvedLabelTemplate[] }>({
    path: "/api/inventory/labels/templates",
  })).data;
}

export async function fetchInventoryLabelSettings(): Promise<InventoryLabelSettingsResponseDto> {
  return (await apiRequest<InventoryLabelSettingsResponseDto>({
    path: "/api/inventory/labels/settings",
  })).data;
}

export async function updateInventoryLabelSettings(body: InventoryLabelSettingsUpdateRequestDto): Promise<InventoryLabelSettingsResponseDto> {
  return (await apiRequest<InventoryLabelSettingsResponseDto>({
    path: "/api/inventory/labels/settings",
    method: "PUT",
    body,
  })).data;
}

export async function previewLabels(body: LabelPrintRequestDto): Promise<LabelPrintPreflightResponseDto> {
  return (await apiRequest<LabelPrintPreflightResponseDto>({
    path: "/api/inventory/labels/preview",
    method: "POST",
    body,
  })).data;
}

export async function previewLabelsPdf(body: LabelPrintRequestDto): Promise<Blob> {
  return (await apiRequest<Blob>({
    path: "/api/inventory/labels/preview-pdf",
    method: "POST",
    body,
    responseType: "blob",
    expectedBlobTypes: ["application/pdf"],
  })).data;
}

export async function downloadLabelsPdf(body: LabelPrintRequestDto): Promise<Blob> {
  return (await generateInventoryLabelPdf(body)).blob;
}

export async function generateInventoryLabelPdf(body: LabelPrintRequestDto): Promise<{
  blob: Blob;
  generationId: string | null;
}> {
  const response = await apiRequest<Blob>({
    path: "/api/inventory/labels/pdf",
    method: "POST",
    body,
    responseType: "blob",
    expectedBlobTypes: ["application/pdf"],
  });
  return {
    blob: response.data,
    generationId: response.headers["x-inventory-label-generation-id"] ?? null,
  };
}

export async function fetchInventoryLabelHistory(cursor?: string): Promise<InventoryLabelHistoryResponseDto> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return (await apiRequest<InventoryLabelHistoryResponseDto>({ path: `/api/inventory/labels/history${query}` })).data;
}

export async function confirmInventoryLabelPrint(generationId: string): Promise<void> {
  await apiRequest({ path: `/api/inventory/labels/history/${encodeURIComponent(generationId)}/confirm-print`, method: "POST" });
}

export async function downloadCalibrationPdf(body: LabelCalibrationRequestDto): Promise<Blob> {
  return (await apiRequest<Blob>({
    path: "/api/inventory/labels/calibration-pdf",
    method: "POST",
    body,
    responseType: "blob",
    expectedBlobTypes: ["application/pdf"],
  })).data;
}

export async function downloadInventoryXlsx(query: Record<string, any> = {}): Promise<Blob> {
  return (await apiRequest<Blob>({
    path: "/api/inventory/export/xlsx",
    params: query,
    responseType: "blob",
    expectedBlobTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  })).data;
}

export async function downloadInventoryImportTemplate(): Promise<Blob> {
  return (await apiRequest<Blob>({
    path: "/api/inventory/import/template.xlsx",
    responseType: "blob",
    expectedBlobTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  })).data;
}

export async function previewInventoryImport(file: File): Promise<InventoryImportPreviewResponseDto> {
  const body = new FormData();
  body.set("file", file, file.name);
  return (await apiRequest<InventoryImportPreviewResponseDto>({
    path: "/api/inventory/import/preview",
    method: "POST",
    body,
  })).data;
}

export async function commitInventoryImport(file: File, fileSha256: string): Promise<InventoryImportCommitResponseDto> {
  const body = new FormData();
  body.set("file", file, file.name);
  body.set("file_sha256", fileSha256);
  return (await apiRequest<InventoryImportCommitResponseDto>({
    path: "/api/inventory/import/commit",
    method: "POST",
    body,
  })).data;
}
