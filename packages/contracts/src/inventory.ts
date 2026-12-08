import { Type, type Static } from "@sinclair/typebox";
import { InventoryLabelHeaderModeSchema, InventoryLabelLayoutVersionSchema } from "./inventory-labels";

export const AssetCategory = Type.String({ minLength: 2, maxLength: 8, pattern: "^[A-Z0-9]+$" });
export type AssetCategoryDto = Static<typeof AssetCategory>;

export const FundingSource = Type.String({ minLength: 2, maxLength: 48, pattern: "^[A-Z0-9_]+$" });
export type FundingSourceDto = Static<typeof FundingSource>;

export const InventoryMasterEntry = Type.Object({
  code: Type.String(),
  name: Type.String(),
  is_active: Type.Boolean(),
  sort_order: Type.Integer({ minimum: 0 }),
  can_delete: Type.Boolean(),
});
export type InventoryMasterEntryDto = Static<typeof InventoryMasterEntry>;

export const InventoryMasterDataResponse = Type.Object({
  categories: Type.Array(InventoryMasterEntry),
  funding_sources: Type.Array(InventoryMasterEntry),
});
export type InventoryMasterDataResponseDto = Static<typeof InventoryMasterDataResponse>;

export const InventorySchoolUnit = Type.Object({
  id: Type.Integer({ minimum: 1 }),
  name: Type.String(),
  status: Type.Union([Type.Literal("ACTIVE"), Type.Literal("INACTIVE")]),
}, { additionalProperties: false });
export type InventorySchoolUnitDto = Static<typeof InventorySchoolUnit>;

export const InventorySchoolUnitListResponse = Type.Array(InventorySchoolUnit);
export type InventorySchoolUnitListResponseDto = Static<typeof InventorySchoolUnitListResponse>;

export const CreateAssetCategoryRequest = Type.Object({
  code: AssetCategory,
  name: Type.String({ minLength: 1, maxLength: 80 }),
});
export type CreateAssetCategoryRequestDto = Static<typeof CreateAssetCategoryRequest>;

export const CreateFundingSourceRequest = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 80 }),
});
export type CreateFundingSourceRequestDto = Static<typeof CreateFundingSourceRequest>;

export const UpdateInventoryMasterEntryRequest = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  is_active: Type.Optional(Type.Boolean()),
});
export type UpdateInventoryMasterEntryRequestDto = Static<typeof UpdateInventoryMasterEntryRequest>;

export const ReorderInventoryMasterEntriesRequest = Type.Object({
  codes: Type.Array(Type.String(), { minItems: 1 }),
});
export type ReorderInventoryMasterEntriesRequestDto = Static<typeof ReorderInventoryMasterEntriesRequest>;

export const AssetCondition = Type.Union([
  Type.Literal("BAIK"),
  Type.Literal("RUSAK_RINGAN"),
  Type.Literal("RUSAK_BERAT"),
]);
export type AssetConditionDto = Static<typeof AssetCondition>;

export const AssetStatus = Type.Union([
  Type.Literal("ACTIVE"),
  Type.Literal("RETIRED"),
]);
export type AssetStatusDto = Static<typeof AssetStatus>;

const NullableString = Type.Union([Type.String(), Type.Null()]);
const NullableNumber = Type.Union([Type.Number(), Type.Null()]);

export const AssetDto = Type.Object({
  id: Type.String(),
  asset_code: Type.String(),
  school_unit_id: Type.Integer({ minimum: 1 }),
  school_unit_name: Type.String(),
  current_unit_id: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
  current_unit_name: Type.Optional(NullableString),
  category: AssetCategory,
  category_name: Type.String(),
  item_name: Type.String(),
  brand: NullableString,
  model: NullableString,
  serial_number: NullableString,
  location: NullableString,
  funding_source: FundingSource,
  funding_source_name: Type.String(),
  budget_year: Type.Integer({ minimum: 2000, maximum: 2100 }),
  arkas_account_code: NullableString,
  purchase_document_reference: NullableString,
  acquisition_date: NullableString,
  price: NullableNumber,
  condition: AssetCondition,
  status: AssetStatus,
  retired_at: NullableString,
  retired_reason: NullableString,
  notes: NullableString,
  created_at: Type.String(),
  updated_at: Type.String(),
});
export type AssetDtoType = Static<typeof AssetDto>;

export const CreateAssetRequest = Type.Object({
  school_unit_id: Type.Integer({ minimum: 1 }),
  current_unit_id: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
  category: AssetCategory,
  item_name: Type.String({ minLength: 1 }),
  brand: Type.Optional(NullableString),
  model: Type.Optional(NullableString),
  serial_number: Type.Optional(NullableString),
  location: Type.Optional(NullableString),
  funding_source: FundingSource,
  budget_year: Type.Integer({ minimum: 2000, maximum: 2100 }),
  arkas_account_code: Type.Optional(NullableString),
  purchase_document_reference: Type.Optional(NullableString),
  acquisition_date: Type.Optional(NullableString),
  price: Type.Optional(NullableNumber),
  condition: Type.Optional(AssetCondition),
  notes: Type.Optional(NullableString),
});
export type CreateAssetRequestDto = Static<typeof CreateAssetRequest>;

export const BatchCreateAssetRequest = Type.Object({
  school_unit_id: Type.Integer({ minimum: 1 }),
  current_unit_id: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
  category: AssetCategory,
  item_name: Type.String({ minLength: 1 }),
  quantity: Type.Integer({ minimum: 1, maximum: 100 }),
  brand: Type.Optional(NullableString),
  model: Type.Optional(NullableString),
  serial_number: Type.Optional(NullableString),
  location: Type.Optional(NullableString),
  funding_source: FundingSource,
  budget_year: Type.Integer({ minimum: 2000, maximum: 2100 }),
  arkas_account_code: Type.Optional(NullableString),
  purchase_document_reference: Type.Optional(NullableString),
  acquisition_date: Type.Optional(NullableString),
  price_per_unit: Type.Optional(NullableNumber),
  condition: Type.Optional(AssetCondition),
  notes: Type.Optional(NullableString),
});
export type BatchCreateAssetRequestDto = Static<typeof BatchCreateAssetRequest>;

export const UpdateAssetRequest = Type.Object({
  item_name: Type.Optional(Type.String({ minLength: 1 })),
  category: Type.Optional(AssetCategory),
  current_unit_id: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
  brand: Type.Optional(NullableString),
  model: Type.Optional(NullableString),
  serial_number: Type.Optional(NullableString),
  location: Type.Optional(NullableString),
  funding_source: Type.Optional(FundingSource),
  budget_year: Type.Optional(Type.Integer({ minimum: 2000, maximum: 2100 })),
  arkas_account_code: Type.Optional(NullableString),
  purchase_document_reference: Type.Optional(NullableString),
  acquisition_date: Type.Optional(NullableString),
  price: Type.Optional(NullableNumber),
  condition: Type.Optional(AssetCondition),
  notes: Type.Optional(NullableString),
});
export type UpdateAssetRequestDto = Static<typeof UpdateAssetRequest>;

export const RetireAssetRequest = Type.Object({
  retired_reason: Type.String({ minLength: 1 }),
  retired_at: Type.Optional(Type.String()),
});
export type RetireAssetRequestDto = Static<typeof RetireAssetRequest>;

export const InventoryImportIssue = Type.Object({
  column: Type.String({ minLength: 1 }),
  message: Type.String({ minLength: 1 }),
});
export type InventoryImportIssueDto = Static<typeof InventoryImportIssue>;

export const InventoryImportRowIssue = Type.Object({
  row_number: Type.Integer({ minimum: 2 }),
  item_name: Type.String(),
  errors: Type.Array(InventoryImportIssue),
});
export type InventoryImportRowIssueDto = Static<typeof InventoryImportRowIssue>;

export const InventoryImportPreviewResponse = Type.Object({
  file_sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  total_rows: Type.Integer({ minimum: 0 }),
  valid_rows: Type.Integer({ minimum: 0 }),
  invalid_rows: Type.Integer({ minimum: 0 }),
  already_imported: Type.Boolean(),
  can_commit: Type.Boolean(),
  issues: Type.Array(InventoryImportRowIssue),
});
export type InventoryImportPreviewResponseDto = Static<typeof InventoryImportPreviewResponse>;

export const InventoryImportCommitResponse = Type.Object({
  created_count: Type.Integer({ minimum: 0 }),
  asset_codes: Type.Array(Type.String()),
  idempotent_replay: Type.Boolean(),
});
export type InventoryImportCommitResponseDto = Static<typeof InventoryImportCommitResponse>;

export const AssetQuery = Type.Object({
  school_unit_id: Type.Optional(Type.String()),
  current_unit_id: Type.Optional(Type.String()),
  category: Type.Optional(AssetCategory),
  funding_source: Type.Optional(FundingSource),
  condition: Type.Optional(AssetCondition),
  status: Type.Optional(AssetStatus),
  budget_year: Type.Optional(Type.String()),
  search: Type.Optional(Type.String()),
  limit: Type.Optional(Type.String()),
  offset: Type.Optional(Type.String()),
});
export type AssetQueryDto = Static<typeof AssetQuery>;

export const AssetListResponse = Type.Object({
  items: Type.Array(AssetDto),
  total: Type.Integer({ minimum: 0 }),
  limit: Type.Integer({ minimum: 1 }),
  offset: Type.Integer({ minimum: 0 }),
});
export type AssetListResponseDto = Static<typeof AssetListResponse>;

// A label operation is limited to 300 IDs per request and at most 300
// rendered pages in the bounded operator plan. 39 is the largest registered
// template capacity, so this caps one resolved selection at 11,700 assets.
export const INVENTORY_LABEL_SELECTION_MAX_ITEMS = 300 * 39;
const InventoryLabelSelectionFilters = Type.Object({
  school_unit_id: Type.Optional(Type.String()),
  current_unit_id: Type.Optional(Type.String()),
  category: Type.Optional(AssetCategory),
  funding_source: Type.Optional(FundingSource),
  condition: Type.Optional(AssetCondition),
  status: Type.Optional(AssetStatus),
  budget_year: Type.Optional(Type.String()),
  search: Type.Optional(Type.String()),
}, { additionalProperties: false });
export type InventoryLabelSelectionFiltersDto = Static<typeof InventoryLabelSelectionFilters>;

export const InventoryLabelSelectionRequest = Type.Object({
  scope: Type.Union([Type.Literal("IDS"), Type.Literal("FILTERS")]),
  asset_ids: Type.Optional(Type.Array(Type.String({ minLength: 1 }), {
    minItems: 1,
    maxItems: INVENTORY_LABEL_SELECTION_MAX_ITEMS,
  })),
  filters: Type.Optional(InventoryLabelSelectionFilters),
}, { additionalProperties: false });
export type InventoryLabelSelectionRequestDto = Static<typeof InventoryLabelSelectionRequest>;

export const InventoryLabelSelectionManifestResponse = Type.Object({
  items: Type.Array(Type.Object({
    id: Type.String({ minLength: 1 }),
    asset_code: Type.String({ minLength: 1 }),
  }), { maxItems: INVENTORY_LABEL_SELECTION_MAX_ITEMS }),
  missing_asset_ids: Type.Array(Type.String()),
});
export type InventoryLabelSelectionManifestResponseDto = Static<typeof InventoryLabelSelectionManifestResponse>;

export const InventorySummaryResponse = Type.Object({
  total_assets: Type.Integer({ minimum: 0 }),
  total_value: Type.Number({ minimum: 0 }),
  active_count: Type.Integer({ minimum: 0 }),
  retired_count: Type.Integer({ minimum: 0 }),
  by_condition: Type.Object({
    baik: Type.Integer({ minimum: 0 }),
    rusak_ringan: Type.Integer({ minimum: 0 }),
    rusak_berat: Type.Integer({ minimum: 0 }),
  }),
  by_category: Type.Array(Type.Object({
    category: AssetCategory,
    category_name: Type.String(),
    count: Type.Integer({ minimum: 0 }),
  })),
  by_funding: Type.Array(Type.Object({
    funding_source: FundingSource,
    funding_source_name: Type.String(),
    count: Type.Integer({ minimum: 0 }),
  })),
  by_unit: Type.Array(Type.Object({
    unit_id: Type.Integer({ minimum: 1 }),
    unit_name: Type.String(),
    count: Type.Integer({ minimum: 0 }),
  })),
});
export type InventorySummaryResponseDto = Static<typeof InventorySummaryResponse>;

export * from "./inventory-labels";

export const LabelTemplateId = Type.String({ minLength: 1 });
export type LabelTemplateIdDto = Static<typeof LabelTemplateId>;

export const LabelPrintRequest = Type.Object({
  asset_ids: Type.Array(Type.String(), { minItems: 1, maxItems: 300 }),
  template_id: LabelTemplateId,
  starting_index: Type.Optional(Type.Integer({ minimum: 0, maximum: 38 })),
  offset_x_mm: Type.Optional(Type.Number({ minimum: -25, maximum: 25 })),
  offset_y_mm: Type.Optional(Type.Number({ minimum: -25, maximum: 25 })),
  monochrome: Type.Optional(Type.Boolean()),
  cutting_guides: Type.Optional(Type.Boolean()),
  preview_token: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
  replacement: Type.Optional(Type.Object({
    generation_id: Type.String({ minLength: 1, maxLength: 64 }),
    reason: Type.String({ minLength: 1, maxLength: 240 }),
  })),
});
export type LabelPrintRequestDto = Static<typeof LabelPrintRequest>;

export const InventoryLabelHistoryEntry = Type.Object({
  id: Type.String(),
  actor_id: Type.String(),
  actor_role: Type.String(),
  generated_at: Type.String(),
  template_id: LabelTemplateId,
  layout_version: Type.String(),
  generation_kind: Type.Union([Type.Literal("ORIGINAL"), Type.Literal("REPLACEMENT")]),
  replacement_of_id: Type.Union([Type.String(), Type.Null()]),
  replacement_reason: Type.Union([Type.String(), Type.Null()]),
  asset_manifest: Type.Array(Type.Object({ id: Type.String(), asset_code: Type.String() }), { minItems: 1, maxItems: 300 }),
  starting_index: Type.Integer({ minimum: 0, maximum: 38 }),
  page_count: Type.Integer({ minimum: 1, maximum: 300 }),
  monochrome: Type.Boolean(),
  cutting_guides: Type.Boolean(),
  offset_x_mm: Type.Number({ minimum: -25, maximum: 25 }),
  offset_y_mm: Type.Number({ minimum: -25, maximum: 25 }),
  output_bytes: Type.Integer({ minimum: 1, maximum: 10485760 }),
  output_sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  physical_print_confirmed_at: Type.Union([Type.String(), Type.Null()]),
  physical_print_confirmed_by: Type.Union([Type.String(), Type.Null()]),
});
export type InventoryLabelHistoryEntryDto = Static<typeof InventoryLabelHistoryEntry>;

export const InventoryLabelHistoryResponse = Type.Object({
  items: Type.Array(InventoryLabelHistoryEntry, { maxItems: 20 }),
  next_cursor: Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Null()]),
});
export type InventoryLabelHistoryResponseDto = Static<typeof InventoryLabelHistoryResponse>;

export const InventoryLabelHistoryQuery = Type.Object({
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
});
export type InventoryLabelHistoryQueryDto = Static<typeof InventoryLabelHistoryQuery>;

export const LabelFitField = Type.Union([
  Type.Literal("institution_name"),
  Type.Literal("school_unit_name"),
  Type.Literal("asset_code"),
  Type.Literal("item_name"),
  Type.Literal("brand"),
  Type.Literal("location"),
  Type.Literal("funding_source"),
]);
export type LabelFitFieldDto = Static<typeof LabelFitField>;

export const LabelFitDiagnostic = Type.Object({
  asset_id: Type.String(),
  asset_code: Type.String(),
  field: LabelFitField,
  template_id: LabelTemplateId,
  template_name: Type.String(),
  code: Type.Union([Type.Literal("TEXT_DOES_NOT_FIT"), Type.Literal("UNSUPPORTED_GLYPH")]),
  message: Type.String(),
  recommended_template_id: Type.Optional(LabelTemplateId),
});
export type LabelFitDiagnosticDto = Static<typeof LabelFitDiagnostic>;

const LabelPreviewTemplate = Type.Object({
  id: LabelTemplateId,
  name: Type.String(),
  family: Type.Union([Type.Literal("manufacturer"), Type.Literal("standard_paper")]),
  columns: Type.Integer({ minimum: 1 }),
  rows: Type.Integer({ minimum: 1 }),
  slots_per_page: Type.Integer({ minimum: 1 }),
  page_width_mm: Type.Number({ exclusiveMinimum: 0 }),
  page_height_mm: Type.Number({ exclusiveMinimum: 0 }),
  orientation: Type.Union([Type.Literal("portrait"), Type.Literal("landscape")]),
  label_width_mm: Type.Number({ exclusiveMinimum: 0 }),
  label_height_mm: Type.Number({ exclusiveMinimum: 0 }),
  supports_cutting_guides: Type.Boolean(),
  verification_status: Type.Union([
    Type.Literal("verified_pdf_provisional_physical"),
    Type.Literal("verified_standard_paper"),
    Type.Literal("calibrated"),
  ]),
});

const LabelPreviewPlacement = Type.Object({
  page_number: Type.Integer({ minimum: 1 }),
  slot_index: Type.Integer({ minimum: 0 }),
  asset_code: Type.String(),
  item_name: Type.String(),
  school_unit_name: Type.String(),
});

export const LabelPrintPreflightResponse = Type.Object({
  layout_version: InventoryLabelLayoutVersionSchema,
  header_mode: InventoryLabelHeaderModeSchema,
  template: LabelPreviewTemplate,
  total_assets: Type.Integer({ minimum: 0 }),
  starting_index: Type.Integer({ minimum: 0 }),
  total_pages: Type.Integer({ minimum: 1 }),
  fits: Type.Boolean(),
  preview_token: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
  missing_asset_ids: Type.Array(Type.String()),
  diagnostics: Type.Array(LabelFitDiagnostic),
  items: Type.Array(LabelPreviewPlacement),
  pages: Type.Array(Type.Object({
    page_number: Type.Integer({ minimum: 1 }),
    start_slot: Type.Integer({ minimum: 0 }),
    labels_on_page: Type.Integer({ minimum: 0 }),
    labels: Type.Array(Type.Object({
      slot_index: Type.Integer({ minimum: 0 }),
      asset_code: Type.String(),
      item_name: Type.String(),
      school_unit_name: Type.String(),
    })),
  })),
});
export type LabelPrintPreflightResponseDto = Static<typeof LabelPrintPreflightResponse>;

export const LabelPrintContentFitError = Type.Object({
  detail: Type.String(),
  diagnostics: Type.Array(LabelFitDiagnostic),
});
export type LabelPrintContentFitErrorDto = Static<typeof LabelPrintContentFitError>;

export const LabelPrintAssetSelectionError = Type.Object({
  detail: Type.String(),
  missing_asset_ids: Type.Array(Type.String()),
});
export type LabelPrintAssetSelectionErrorDto = Static<typeof LabelPrintAssetSelectionError>;

export const LabelPreviewConsistencyError = Type.Object({
  code: Type.Union([
    Type.Literal("LABEL_PREVIEW_REQUIRED"),
    Type.Literal("LABEL_PREVIEW_INVALID"),
    Type.Literal("LABEL_PREVIEW_STALE"),
  ]),
  detail: Type.String(),
});
export type LabelPreviewConsistencyErrorDto = Static<typeof LabelPreviewConsistencyError>;

export const LabelPrintPdfError = Type.Union([
  LabelPrintContentFitError,
  LabelPrintAssetSelectionError,
]);

export const LabelPrintOperationError = Type.Object({ detail: Type.String() });
export type LabelPrintOperationErrorDto = Static<typeof LabelPrintOperationError>;
export const LabelPrintConflictError = Type.Union([LabelPrintOperationError, LabelPreviewConsistencyError]);

export const LabelCalibrationRequest = Type.Object({
  template_id: LabelTemplateId,
  offset_x_mm: Type.Optional(Type.Number({ minimum: -25, maximum: 25 })),
  offset_y_mm: Type.Optional(Type.Number({ minimum: -25, maximum: 25 })),
  monochrome: Type.Optional(Type.Boolean()),
  cutting_guides: Type.Optional(Type.Boolean()),
});
export type LabelCalibrationRequestDto = Static<typeof LabelCalibrationRequest>;
