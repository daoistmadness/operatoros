import { describe, expect, it } from "bun:test";
import { canonicalizeQueryFilters, queryKeys } from "./queryKeys";

describe("query-key conventions", () => {
  it("canonicalizes filter property order", () => {
    expect(canonicalizeQueryFilters({ page: 2, status: "open" }))
      .toEqual(canonicalizeQueryFilters({ status: "open", page: 2 }));
  });

  it("removes undefined values while retaining null and false", () => {
    expect(canonicalizeQueryFilters({ omitted: undefined, empty: null, active: false }))
      .toEqual({ active: false, empty: null });
  });

  it("stabilizes scalar arrays without mutating the caller", () => {
    const values = ["b", "a"] as const;
    expect(canonicalizeQueryFilters({ values })).toEqual({ values: ["a", "b"] });
    expect(values).toEqual(["b", "a"]);
  });

  it("preserves leading-zero textual identifiers", () => {
    expect(queryKeys.uploads.history.detail("00017")).toContain("00017");
  });

  it("isolates the Inventory school-unit lookup from Staff-authorized master data", () => {
    expect(queryKeys.inventory.schoolUnits()).toEqual(["inventory", "school-units"]);
    expect(queryKeys.inventory.schoolUnits()).not.toEqual(queryKeys.staff.schoolUnits);
  });

  it("does not collide distinct detail identifiers", () => {
    expect(queryKeys.uploads.history.detail("001")).not.toEqual(queryKeys.uploads.history.detail("1"));
  });

  it("uses deterministic upload list keys", () => {
    expect(queryKeys.uploads.conflicts.list({ page: 1, workflow: "ROSTER" }))
      .toEqual(queryKeys.uploads.conflicts.list({ workflow: "ROSTER", page: 1 }));
  });

  it("keeps analytics filters in stable, filter-complete keys", () => {
    expect(queryKeys.analytics.overview({ academic_year_id: 1, class_name: "7A", term: "term_1" }))
      .toEqual(queryKeys.analytics.overview({ term: "term_1", class_name: "7A", academic_year_id: 1 }));
    expect(queryKeys.analytics.overview({ academic_year_id: 1, class_name: "7A" }))
      .not.toEqual(queryKeys.analytics.overview({ academic_year_id: 1, class_name: "7B" }));
  });

  it("isolates attendance analytics by every data filter", () => {
    const first = queryKeys.analytics.attendance("overview", { academic_year_id: 1, date_from: "2026-08-01", date_to: "2026-08-31", jenjang_id: 2, class_id: 7 });
    const second = queryKeys.analytics.attendance("overview", { academic_year_id: 1, date_from: "2026-08-01", date_to: "2026-08-31", jenjang_id: 2, class_id: 8 });
    expect(first).not.toEqual(second);
  });

  it("isolates reconciliation by academic year, class, month, and program scope", () => {
    const first = queryKeys.attendance.reconciliation({ academic_year_id: "2", class_id: "7", month: "2026-09", scope: "primary" });
    expect(first).not.toEqual(queryKeys.attendance.reconciliation({ academic_year_id: "2", class_id: "8", month: "2026-09", scope: "primary" }));
    expect(first).not.toEqual(queryKeys.attendance.reconciliation({ academic_year_id: "2", class_id: "7", month: "2026-10", scope: "primary" }));
    expect(first).not.toEqual(queryKeys.attendance.reconciliation({ academic_year_id: "2", class_id: "7", month: "2026-09", scope: "combined" }));
  });

  it("isolates academic analytics by every data filter", () => {
    const first = queryKeys.analytics.academicOverview({ academic_year_id: 1, jenjang_id: 2, class_id: 7, subject_id: 2, assessment_type: "sumatif" });
    const second = queryKeys.analytics.academicOverview({ academic_year_id: 1, jenjang_id: 2, class_id: 7, subject_id: 3, assessment_type: "sumatif" });
    expect(first).not.toEqual(second);
  });

  it("isolates management overview by shared scope filters", () => {
    const first = queryKeys.analytics.managementOverview({ academic_year_id: 1, jenjang_id: 2, class_id: 7 });
    const second = queryKeys.analytics.managementOverview({ academic_year_id: 1, jenjang_id: 2, class_id: 8 });
    expect(first).not.toEqual(second);
  });

  it("isolates student trends by window, scope, search, sort, and page", () => {
    const first = queryKeys.analytics.studentTrends({ window: "rolling_4w", academic_year_id: 1, jenjang_id: 2, class_id: 7, search: "Alya", sort: "attendance_delta", order: "desc", page: 1, page_size: 25 });
    const second = queryKeys.analytics.studentTrends({ window: "term", academic_year_id: 1, jenjang_id: 2, class_id: 8, search: "Bima", sort: "alfa_delta", order: "asc", page: 2, page_size: 25 });
    expect(first).not.toEqual(second);
  });

  it("changes dashboard keys when the selected period changes", () => {
    expect(queryKeys.dashboard.snapshot(8, 2026)).not.toEqual(queryKeys.dashboard.snapshot(9, 2026));
    expect(queryKeys.dashboard.snapshot(8, 2026)).not.toEqual(queryKeys.dashboard.snapshot(8, 2025));
  });

  it("keeps all machine-import student search dimensions in the key", () => {
    const base = queryKeys.machineImport.studentSearch("Alya", 4, 2);
    expect(base).not.toEqual(queryKeys.machineImport.studentSearch("Bima", 4, 2));
    expect(base).not.toEqual(queryKeys.machineImport.studentSearch("Alya", 5, 2));
    expect(base).not.toEqual(queryKeys.machineImport.studentSearch("Alya", 4, 3));
  });

  it("keeps teacher assignment filters in the key", () => {
    const base = queryKeys.teacherClassAssignments.assignments({ yearId: "4", classId: "7", activeOnly: true });
    expect(base).not.toEqual(queryKeys.teacherClassAssignments.assignments({ yearId: "5", classId: "7", activeOnly: true }));
    expect(base).not.toEqual(queryKeys.teacherClassAssignments.assignments({ yearId: "4", classId: "8", activeOnly: true }));
    expect(base).not.toEqual(queryKeys.teacherClassAssignments.assignments({ yearId: "4", classId: "7", activeOnly: false }));
  });

  it("keeps audit filters, page, and page size in the key", () => {
    const base = { page: 1, actor: "", operation: "", entityType: "", riskLevel: "", highRiskOnly: false, rollbackOnly: false, pageSize: 25 };
    expect(queryKeys.operationsAudit.list(base)).not.toEqual(queryKeys.operationsAudit.list({ ...base, page: 2 }));
    expect(queryKeys.operationsAudit.list(base)).not.toEqual(queryKeys.operationsAudit.list({ ...base, riskLevel: "HIGH" }));
    expect(queryKeys.operationsAudit.list(base)).not.toEqual(queryKeys.operationsAudit.list({ ...base, highRiskOnly: true }));
    expect(queryKeys.operationsAudit.list(base)).not.toEqual(queryKeys.operationsAudit.list({ ...base, rollbackOnly: true }));
    expect(queryKeys.operationsAudit.list(base)).not.toEqual(queryKeys.operationsAudit.list({ ...base, pageSize: 50 }));
  });
});
