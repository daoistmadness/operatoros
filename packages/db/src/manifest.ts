export const S58_SCHEMA_VERSION = "20261203_s58";
export const S59_SCHEMA_VERSION = "20261203_s59";
export const S60_SCHEMA_VERSION = "20261204_s60";
export const S61_SCHEMA_VERSION = "20261208_s61";

// The current schema head is derived from canonical migration order. Consumers
// must import or query this value instead of redeclaring it.
export const SCHEMA_MIGRATIONS = [
  "20260722_s38",
  "20260722_s39",
  "20260722_s40",
  "20260722_s41",
  "20260724_s42",
  "20260725_s43",
  "20260831_s44",
  "20260901_s45",
  "20260901_s46",
  "20260929_s47",
  "20261002_s48",
  "20261027_s49",
  "20261027_s50",
  "20261027_s51",
  "20261027_s52",
  "20261027_s53",
  "20261027_s54",
  "20261125_s55",
  "20261126_s56",
  "20261127_s57",
  S58_SCHEMA_VERSION,
  S59_SCHEMA_VERSION,
  S60_SCHEMA_VERSION,
  S61_SCHEMA_VERSION,
] as const;

export const S47_SCHEMA_FINGERPRINT =
  "171c0e5e92d080a3f81931ec8c7f299c07cb153d038bba3dd890de96a6dd4f8d";

export const S48_SCHEMA_FINGERPRINT =
  "cdf77fe2cdebf360d57501a9e7ba695d820dcaec8451e832928a04b0679a640c";

export const S49_SCHEMA_FINGERPRINT =
  "d84583de1ee330c54bb98b2cc920381cda6282f5809cbd5729bb21f1fcedad6e";

export const CURRENT_SCHEMA_VERSION = SCHEMA_MIGRATIONS.at(-1)!;

export const S46_SOURCE_VARIANTS = {
  S4_6_VARIANT_A: "5b5ac2055aee5e90ee0f83ca5d309bd3503f8ecb61372cb491113de55cfb0ee4",
  S4_6_VARIANT_B: "dd798cf0171b3221577774cc1396cb5e1d57c33d927587fc2fc0c2cd45a88b0a",
} as const;

export function compareSchemaVersions(left: string, right: string): -1 | 0 | 1 | undefined {
  const leftIndex = SCHEMA_MIGRATIONS.indexOf(left as (typeof SCHEMA_MIGRATIONS)[number]);
  const rightIndex = SCHEMA_MIGRATIONS.indexOf(right as (typeof SCHEMA_MIGRATIONS)[number]);
  if (leftIndex < 0 || rightIndex < 0) return undefined;
  return leftIndex === rightIndex ? 0 : leftIndex < rightIndex ? -1 : 1;
}
export const S50_SCHEMA_FINGERPRINT =
  "53c13b4625f61ecf61f6866671e36b327e44739253cf16589b7dc3bc598dc265";

export const S51_SCHEMA_FINGERPRINT =
  "4c4f32112c4cd0270dcb9cd66bb7e116e7c4ec84f6b5c5eac62b5c1e8534a489";

export const S52_SCHEMA_FINGERPRINT =
  "e476f008cc75ec36f75dcc5db57d114f76d3986ce480eac41a0c1fbe3af52007";

export const S53_SCHEMA_FINGERPRINT =
  "c7a4cceddff5cdb89e0eb6cbb16d867effe6c68021c3b2b9faf071b1bc1bbc55";

export const S54_SCHEMA_FINGERPRINT =
  "4e469c743a4bd65eebe764488c96dcaed2ce913f65ebf9daff18f97e97449c25";

export const S55_SCHEMA_FINGERPRINT =
  "67687ecb5653878d36b74207b78facaa2ce825dbb599ddef9b75711c62b6a05f";

export const S56_SCHEMA_FINGERPRINT = "5782b7247e1cf60d6b4b83b86cf8bb8fd193b3675e736270cd74b8c5992798dc";

export const S57_SCHEMA_FINGERPRINT = "c3be114da9dde6586e6a59c23e89266f32a311612b3830949c020df02f7a812b";

// S59 adds funding master data only; its physical schema remains S58-compatible.
export const S58_SCHEMA_FINGERPRINT = "3b4bd1a58778c3c8682ea287696eff0ae88db2a9eca23f07a33b899c26c1ce0c";
export const S59_SCHEMA_FINGERPRINT = S58_SCHEMA_FINGERPRINT;
export const S60_SCHEMA_FINGERPRINT = "ee5d1727e9a83b3cdd6afdc752c8bec912e69544433819be2654ed63f1a6deee";
export const S61_SCHEMA_FINGERPRINT = "875e5834841df6b481d5ebd7bbee1f35900bdd6e3c067aab14ddb8373ee83a6d";
export const CURRENT_SCHEMA_FINGERPRINT = S61_SCHEMA_FINGERPRINT;

export const REQUIRED_TRIGGERS = [
  "trg_academic_roster_batch_session_type",
  "trg_academic_roster_batch_session_type_update",
  "trg_attendance_correction_audit_no_delete",
  "trg_attendance_correction_audit_no_update",
  "trg_attendance_follow_up_audit_no_delete",
  "trg_attendance_follow_up_audit_no_update",
  "trg_attendance_override_history_no_delete",
  "trg_attendance_override_history_no_update",
  "trg_attendance_period_audit_no_delete",
  "trg_attendance_period_audit_no_update",
  "trg_dismissal_policy_audits_no_delete",
  "trg_dismissal_policy_audits_no_update",
  "trg_early_departure_excuse_audits_no_delete",
  "trg_early_departure_excuse_audits_no_update",
  "trg_attendance_ledger_class_month_no_delete",
  "trg_attendance_ledger_class_month_no_update",
  "trg_attendance_ledger_revision_no_delete",
  "trg_attendance_ledger_revision_no_update",
  "trg_attendance_ledger_revision_sequence",
  "trg_attendance_ledger_revision_transition",
  "trg_attendance_ledger_class_month_scope",
  "trg_attendance_ledger_student_totals_mode",
  "trg_attendance_ledger_student_totals_scope",
  "trg_attendance_ledger_student_totals_no_delete",
  "trg_attendance_ledger_student_totals_no_update",
  "trg_jenjang_lateness_policy_no_delete",
  "trg_jenjang_lateness_policy_no_update",
  "trg_jenjang_lateness_policy_backfill_once",
  "trg_student_enrollment_class_history_no_delete",
  "trg_student_enrollment_class_history_no_update",
  "trg_student_enrollment_lifecycle_audit_no_delete",
  "trg_student_enrollment_lifecycle_audit_no_update",
  "trg_student_import_actions_immutable",
  "trg_student_import_actions_no_delete",
  "trg_student_import_batch_session_type",
  "trg_student_import_batch_session_type_update",
  "trg_student_master_change_history_no_delete",
  "trg_student_master_change_history_no_update",
  "trg_student_progression_audit_no_delete",
  "trg_student_progression_audit_no_update",
  "trg_staff_school_unit_assignment_active_unit",
  "trg_staff_school_unit_assignment_open_on_create",
  "trg_staff_school_unit_assignment_no_overlap",
  "trg_staff_school_unit_assignment_no_overlap_update",
  "trg_staff_school_unit_assignment_close_once",
  "trg_staff_school_unit_assignment_no_delete",
  "trg_staff_monthly_activity_period_no_update",
  "trg_staff_monthly_activity_period_no_delete",
  "trg_staff_monthly_activity_history_no_update",
  "trg_staff_monthly_activity_history_no_delete",
  "trg_staff_monthly_activity_history_sequence",
  "trg_staff_monthly_activity_no_delete",
  "trg_staff_monthly_activity_update_history",
  "trg_staff_monthly_activity_status_transition",
  "trg_upp_report_status_transition",
  "trg_upp_report_identity_immutable",
  "trg_upp_monthly_reports_no_delete",
  "trg_upp_report_versions_active_once",
  "trg_upp_report_versions_no_delete",
  "trg_upp_report_history_no_update",
  "trg_upp_report_history_no_delete",
  "trg_upp_report_evidence_no_update",
  "trg_upp_report_evidence_no_delete",
  "trg_teacher_class_assignment_audit_no_delete",
  "trg_teacher_class_assignment_audit_no_update",
  "trg_student_identity_verification_history_no_update",
  "trg_student_identity_verification_history_no_delete",
  "trg_student_identity_verification_status_transition",
  "trg_student_dapodik_status_transition",
  "trg_student_dapodik_history_no_update",
  "trg_student_dapodik_history_no_delete",
  "trg_student_iom_documents_no_delete",
  "trg_student_iom_documents_immutable_fields",
  "trg_inventory_assets_no_delete",
  "trg_inventory_assets_immutable_code",
  "trg_inventory_asset_sequences_no_delete",
  "trg_inventory_asset_categories_code_immutable",
  "trg_inventory_funding_sources_code_immutable",
  "trg_inventory_assets_category_active_insert",
  "trg_inventory_assets_category_active_update",
  "trg_inventory_assets_funding_active_insert",
  "trg_inventory_assets_funding_active_update",
  "trg_inventory_prefix_sequences_no_delete",
] as const;

export const PROTECTED_DATABASE_BASENAME = "attendance.db";
