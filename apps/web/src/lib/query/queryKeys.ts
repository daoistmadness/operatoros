import type { ReportQuery, ReportScope, ReportType } from "../../api/reports";
import type { StudentFilters } from "../../api/students";
import type { AttendanceReconciliationQuery } from "@operatoros/contracts/analytics";

type QueryPrimitive = string | number | boolean | null;
type CanonicalQueryValue = QueryPrimitive | readonly QueryPrimitive[];

export function canonicalizeQueryFilters(
  filters: Readonly<Record<string, QueryPrimitive | readonly QueryPrimitive[] | undefined>>,
): Readonly<Record<string, CanonicalQueryValue>> {
  return Object.fromEntries(
    Object.entries(filters)
      .filter((entry): entry is [string, QueryPrimitive | readonly QueryPrimitive[]] => entry[1] !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => [
        key,
        Array.isArray(value) ? [...value].sort((left, right) => String(left).localeCompare(String(right))) : value,
      ]),
  );
}

export const queryKeys = {
  setup: { all: ["setup"] as const, status: ["setup", "status"] as const },
  auth: { all: ["auth"] as const, me: ["auth", "me"] as const },
  system: { all: ["system"] as const, health: ["system", "health"] as const },
  readiness: { all: ["readiness"] as const, status: (userId: number | null) => ["readiness", "status", { userId }] as const },
  backups: {
    all: ["backups"] as const,
    status: ["backups", "status"] as const,
    list: ["backups", "list"] as const,
    scheduler: ["backups", "scheduler"] as const,
    history: ["backups", "history"] as const,
    recoveryHistory: ["backups", "recovery-history"] as const,
  },
  uppReports: {
    all: ["upp-reports"] as const,
    lists: ["upp-reports", "list"] as const,
    list: (month: string) => ["upp-reports", "list", { month }] as const,
    detail: (reportId: number) => ["upp-reports", "detail", reportId] as const,
  },
  inventory: {
    all: ["inventory"] as const,
    schoolUnits: () => ["inventory", "school-units"] as const,
    masterData: () => ["inventory", "master-data"] as const,
    labelSettings: () => ["inventory", "label-settings"] as const,
    labelHistory: () => ["inventory", "label-history"] as const,
    list: (params: Record<string, unknown> = {}) => ["inventory", "list", canonicalizeQueryFilters(params as any)] as const,
    summary: (params: Record<string, unknown> = {}) => ["inventory", "summary", canonicalizeQueryFilters(params as any)] as const,
    detail: (id: string) => ["inventory", "detail", id] as const,
  },
  reports: {
    all: ["reports"] as const,
    filters: (academicYearId?: number | null, scope?: ReportScope) => ["reports", "filters", { academicYearId: academicYearId ?? null, scope: scope ?? null }] as const,
    detail: (type: ReportType, query: ReportQuery) => ["reports", type, query] as const,
  },
  dashboard: {
    all: ["dashboard"] as const,
    snapshot: (month: number, year: number) => ["dashboard", "snapshot", { month, year }] as const,
  },
  analytics: {
    all: ["analytics"] as const,
    filtersAll: ["analytics", "filters"] as const,
    filters: (filters: Readonly<Record<string, QueryPrimitive | undefined>> = {}) => ["analytics", "filters", canonicalizeQueryFilters(filters)] as const,
    managementSummary: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "management-summary", canonicalizeQueryFilters(filters)] as const,
    managementOverview: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "management-overview", canonicalizeQueryFilters(filters)] as const,
    managementOverviewAll: ["analytics", "management-overview"] as const,
    managementReviewProfile: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "management-review-profile", canonicalizeQueryFilters(filters)] as const,
    managementReviewProfileAll: ["analytics", "management-review-profile"] as const,
    managementReviewTerms: (academicYearId: number | null) => ["analytics", "management-review-profile", "terms", { academicYearId }] as const,
    attendanceEffectiveTerms: (academicYearId: number | null) => ["analytics", "attendance", "effective-terms", { academicYearId }] as const,
    managementReviewPrograms: () => ["analytics", "management-review-profile", "programs"] as const,
    historicalTrends: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "historical-trends", canonicalizeQueryFilters(filters)] as const,
    interventionImpact: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "intervention-impact", canonicalizeQueryFilters(filters)] as const,
    overview: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "overview", canonicalizeQueryFilters(filters)] as const,
    recap: (kind: "students" | "staff", filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "recap", kind, canonicalizeQueryFilters(filters)] as const,
    dataQuality: (kind: "students" | "staff", filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "data-quality", kind, canonicalizeQueryFilters(filters)] as const,
    dataQualityIssues: (kind: "students" | "staff", filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "data-quality-issues", kind, canonicalizeQueryFilters(filters)] as const,
    dataQualityResolution: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "data-quality-resolution", canonicalizeQueryFilters(filters)] as const,
    trends: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "trends", canonicalizeQueryFilters(filters)] as const,
    studentTrends: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "student-trends", canonicalizeQueryFilters(filters)] as const,
    studentIndicators: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "student-indicators", canonicalizeQueryFilters(filters)] as const,
    cohorts: (dimension: "class" | "jenjang", filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["analytics", "cohorts", dimension, canonicalizeQueryFilters(filters)] as const,
    attendanceOptions: (academicYearId: number | null, jenjangId: number | null) => ["analytics", "attendance", "options", { academicYearId, jenjangId }] as const,
    tardinessJenjangs: ["analytics", "attendance", "tardiness-jenjangs"] as const,
    attendance: (section: "overview" | "classes" | "jenjang" | "daily" | "students", filters: Readonly<Record<string, QueryPrimitive | readonly QueryPrimitive[] | undefined>>) => ["analytics", "attendance", section, canonicalizeQueryFilters(filters)] as const,
    academicOptions: (academicYearId: number | null, jenjangId: number | null) => ["analytics", "academic", "options", { academicYearId, jenjangId }] as const,
    academicAll: ["analytics", "academic"] as const,
    academicOverview: (filters: Readonly<Record<string, QueryPrimitive | readonly QueryPrimitive[] | undefined>>) => ["analytics", "academic", "overview", canonicalizeQueryFilters(filters)] as const,
    academicStudents: (filters: Readonly<Record<string, QueryPrimitive | readonly QueryPrimitive[] | undefined>>) => ["analytics", "academic", "students", canonicalizeQueryFilters(filters)] as const,
    dailyAttendance: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["attendance", "daily-status", canonicalizeQueryFilters(filters)] as const,
  },
  grades: {
    all: ["grades"] as const,
    components: (subjectId?: number | null) => ["grades", "components", { subjectId: subjectId ?? null }] as const,
    assessmentOperations: (filters: Readonly<Record<string, QueryPrimitive | readonly QueryPrimitive[] | undefined>>) => ["grades", "assessment-operations", canonicalizeQueryFilters(filters)] as const,
    assessmentOperationsIdle: ["grades", "assessment-operations", "idle"] as const,
  },
  academicMasters: {
    all: ["academic-masters"] as const,
    jenjangs: ["academic-masters", "jenjangs"] as const,
    programs: ["academic-masters", "programs"] as const,
    grades: ["academic-masters", "grades"] as const,
    years: ["academic-masters", "years"] as const,
    classes: ["academic-masters", "classes"] as const,
    classReference: ["academic-masters", "class-reference"] as const,
  },
  attendance: {
    all: ["attendance"] as const,
    assignedClasses: ["assignedClasses"] as const,
    classRosters: ["classAttendanceRoster"] as const,
    classRoster: (classId: number | null, date: string) => ["classAttendanceRoster", classId, date] as const,
    calendar: (academicYearId: number | null) => ["attendance", "calendar", { academicYearId }] as const,
    correctionReview: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["attendance", "correction-review", canonicalizeQueryFilters(filters)] as const,
    correctionReviewClasses: (academicYearId: number | null) => ["attendance", "correction-review", "classes", academicYearId] as const,
    reconciliation: (query: AttendanceReconciliationQuery) => ["attendance", "reconciliation", canonicalizeQueryFilters(query)] as const,
  },
  students: {
    all: ["students"] as const,
    lists: ["students", "list"] as const,
    list: (filters: StudentFilters) => ["students", "list", canonicalizeQueryFilters({ ...filters })] as const,
    details: ["students", "detail"] as const,
    detail: (id: string) => ["students", "detail", id] as const,
    overview: (id: string) => ["students", "overview", id] as const,
    overviews: ["students", "overview"] as const,
    quality: ["students", "quality"] as const,
    history: (id: string) => ["students", "history", id] as const,
    deviceIdentities: (id: string) => ["students", "devices", id] as const,
    enrollments: (id: string) => ["students", "enrollments", id] as const,
    legacyLink: (id: string) => ["students", "legacy-link", id] as const,
    importSessions: ["students", "imports"] as const,
    importSession: (id: string) => ["students", "imports", id] as const,
  },
  classes: {
    all: ["classes"] as const,
    overviews: ["classes", "overview"] as const,
    overview: (classId: string, filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["classes", "overview", classId, canonicalizeQueryFilters(filters)] as const,
  },
  staff: {
    all: ["staff"] as const,
    lists: ["staff", "list"] as const,
    list: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["staff", "list", canonicalizeQueryFilters(filters)] as const,
    details: ["staff", "detail"] as const,
    detail: (id: string) => ["staff", "detail", id] as const,
    sensitive: (id: string) => ["staff", "sensitive", id] as const,
    ptk: (id: string) => ["staff", "ptk", id] as const,
    histories: ["staff", "history"] as const,
    history: (id: string) => ["staff", "history", id] as const,
    schoolUnits: ["staff", "school-units"] as const,
    positionsAll: ["staff", "positions"] as const,
    monthlyActivities: {
      all: ["staff", "monthly-activities"] as const,
      lists: ["staff", "monthly-activities", "list"] as const,
      list: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["staff", "monthly-activities", "list", canonicalizeQueryFilters(filters)] as const,
      listForMonth: (month: string) => ["staff", "monthly-activities", "list", { month }] as const,
      summaries: ["staff", "monthly-activities", "summary"] as const,
      summary: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) => ["staff", "monthly-activities", "summary", canonicalizeQueryFilters(filters)] as const,
      history: (activityId: number) => ["staff", "monthly-activities", "history", activityId] as const,
    },
    analyticsAll: ["staff", "analytics"] as const,
    analytics: (filters: Readonly<Record<string, QueryPrimitive | undefined>> = {}) => ["staff", "analytics", canonicalizeQueryFilters(filters)] as const,
    positions: (status: string) => ["staff", "positions", status] as const,
    importHistory: ["staff", "imports", "history"] as const,
    import: (id: string) => ["staff", "imports", id] as const,
  },
  teacherClassAssignments: {
    all: ["teacherClassAssignments"] as const,
    assignments: (filters: { yearId: string; classId: string; activeOnly: boolean }) =>
      ["teacherClassAssignments", filters.yearId, filters.classId, filters.activeOnly] as const,
    users: ["usersOptions"] as const,
    academicYears: ["academicYearsOptions"] as const,
    academicClasses: ["academicClassesOptions"] as const,
    subjects: ["subjectsOptions"] as const,
  },
  uploads: {
    all: ["uploads"] as const,
    history: {
      all: ["uploads", "history"] as const,
      list: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) =>
        ["uploads", "history", "list", canonicalizeQueryFilters(filters)] as const,
      detail: (uploadId: string) => ["uploads", "history", "detail", uploadId] as const,
      timeline: (uploadId: string) => ["uploads", "history", "timeline", uploadId] as const,
      rows: (uploadId: string, page: number, outcome?: string) =>
        ["uploads", "history", "rows", uploadId, canonicalizeQueryFilters({ page, outcome })] as const,
    },
    conflicts: {
      all: ["uploads", "conflicts"] as const,
      list: (filters: Readonly<Record<string, QueryPrimitive | undefined>>) =>
        ["uploads", "conflicts", "list", canonicalizeQueryFilters(filters)] as const,
      candidates: (itemId: string, search: string) =>
        ["uploads", "conflicts", "candidates", itemId, search] as const,
      comparison: (itemId: string, studentId: string) =>
        ["uploads", "conflicts", "comparison", itemId, studentId] as const,
    },
  },
  operator: {
    all: ["operator"] as const,
    workQueue: ["operator", "work-queue"] as const,
    dashboardOverview: ["operator", "dashboard-overview"] as const,
    bospReminder: ["operator", "bosp-reminder"] as const,
  },
  machineImport: {
    all: ["machine-import"] as const,
    studentSearch: (search: string, academicYearId: number | null, jenjangId: number | null) =>
      ["machine-import", "student-search", search, academicYearId, jenjangId] as const,
  },
  operationsAudit: {
    all: ["operations-audit"] as const,
    list: (filters: {
      page: number;
      actor: string;
      operation: string;
      entityType: string;
      riskLevel: string;
      highRiskOnly: boolean;
      rollbackOnly: boolean;
      pageSize: number;
    }) => ["operations-audit", filters.page, filters.actor, filters.operation, filters.entityType, filters.riskLevel, filters.highRiskOnly, filters.rollbackOnly, filters.pageSize] as const,
  },
};
