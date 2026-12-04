import { Elysia, t } from "elysia";
import { dirname } from "node:path";
import { openapi } from "@elysiajs/openapi";
import { DEFAULT_STUDENT_IOM_MAX_FILE_SIZE_BYTES, DEFAULT_UPP_REPORT_MAX_FILE_SIZE_BYTES, type BackendConfig } from "./config";
import { openDatabase } from "@operatoros/db";
import { authRoutes } from "./auth/routes";
import { assertAuthCookieSecret, defaultAuthConfig } from "./auth/service";
import { LoginRateLimiter } from "./auth/rate-limit";
import { installHttpSecurity } from "./security/http";
import { installFrontendServing } from "./security/frontend";
import { coreRoutes } from "./domains/core";
import { staffPtkRoutes } from "./domains/staff-ptk";
import { configRoutes, systemRoutes } from "./domains/config";
import { readinessRoutes } from "./domains/readiness";
import { attendanceRoutes } from "./domains/attendance";
import { attendanceImportRoutes } from "./domains/attendance-import";
import { gradeRoutes } from "./domains/grades";
import { assessmentOperationsRoutes } from "./domains/assessment-operations";
import { interventionRoutes } from "./domains/interventions";
import { progressionRoutes } from "./domains/progression";
import { reportRoutes } from "./domains/reports";
import { analyticsRoutes } from "./domains/analytics";
import { recapitulationRoutes } from "./domains/recapitulation";
import { dataQualityRoutes } from "./domains/data-quality";
import { attendanceAnalyticsRoutes } from "./domains/attendance-analytics";
import { termAttendanceRoutes } from "./domains/term-attendance";
import { termLatenessRoutes } from "./domains/term-lateness";
import { attendanceBasisRoutes } from "./domains/attendance-basis";
import { attendanceReconciliationRoutes } from "./domains/attendance-reconciliation";
import { academicAnalyticsRoutes } from "./domains/academic-analytics";
import { managementOverviewRoutes } from "./domains/management-overview";
import { managementReviewProfileRoutes } from "./domains/management-review-profile";
import { managementReviewAttendanceRoutes } from "./domains/management-review-attendance";
import { studentTrendRoutes } from "./domains/student-trends";
import { studentIndicatorRoutes } from "./domains/student-indicators";
import { safetyRoutes } from "./domains/safety";
import { dataResetRoutes } from "./domains/data-reset";
import { operatorRoutes } from "./domains/operator";
import { teacherAssignmentRoutes } from "./domains/teacher-assignments";
import { studentExportRoutes } from "./domains/student-exports";
import { studentAttendanceExportRoutes } from "./domains/student-attendance-export";
import { rosterRoutes } from "./domains/roster";
import { studentImportSessionRoutes } from "./domains/student-import-sessions";
import { dataPortabilityRoutes } from "./domains/data-portability";
import { uploadHistoryRoutes } from "./domains/upload-history";
import { attendanceFollowupRoutes } from "./domains/attendance-followups";
import { reportBuilderRoutes } from "./domains/report-builder";
import { uploadConflictRoutes } from "./domains/upload-conflicts";
import { studentUpdateRoutes } from "./domains/student-update";
import { studentOverviewRoutes } from "./domains/student-overview";
import { classOverviewRoutes } from "./domains/class-overview";
import { dailyAttendanceRoutes } from "./domains/daily-attendance";
import { attendanceCalendarRoutes } from "./domains/attendance-calendar";
import { machineAttendancePreviewRoutes } from "./domains/machine-attendance-preview";
import { staffMonthlyActivityRoutes } from "./domains/staff-monthly-activities";
import { uppReportRoutes } from "./domains/upp-reports";
import { registerStudentAdmin } from "./domains/student-admin";
import { inventoryRoutes } from "./domains/inventory";
import { openApiDocumentation } from "./openapi-contract";
import {
  admitExcelUploadRequest,
  ExcelUploadLimitError,
  excelUploadLimitForRequest,
  readBoundedUploadFormData,
  releaseExcelUploadRequest,
} from "./import/excel-upload-admission";

export interface AppError { error: { code: string; message: string } }

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function createApp(_config: Partial<BackendConfig> = {}) {
  if ((_config.environment ?? process.env.NODE_ENV) !== "test") assertAuthCookieSecret(_config.auth?.authCookieSecret);
  const database = _config.databaseHandle ?? (_config.databasePath ? openDatabase(_config.databasePath) : undefined);
  const securityConfig = defaultAuthConfig(_config.auth);
  const context = database && _config.auth?.authCookieSecret ? { database, config: securityConfig, passwordVerifier: _config.passwordVerifier, loginRateLimiter: new LoginRateLimiter(securityConfig.rateLimit), now: _config.clock ?? (() => new Date()) } : null;
  let applicationRoutesRegistered = false;
  const app = new Elysia({ name: "operatoros-api" })
    .onRequest(({ request, set }) => {
      const decision = admitExcelUploadRequest(request);
      if (!decision.admitted) {
        set.status = decision.status;
        set.headers["content-type"] = "application/json";
        return { detail: decision.detail };
      }
    })
    .onParse(async ({ request, contentType }) => {
      if (!contentType?.includes("multipart/form-data")) return undefined;
      const pathname = new URL(request.url).pathname;
      const maxBytes = excelUploadLimitForRequest(request.method, pathname);
      if (maxBytes === null) return undefined;
      return readBoundedUploadFormData(request, maxBytes);
    })
    .onAfterHandle(({ request }) => {
      releaseExcelUploadRequest(request);
    })
    .onAfterResponse(({ request }) => {
      releaseExcelUploadRequest(request);
    })
    .onError(({ code, error, request, set }) => {
      releaseExcelUploadRequest(request);
      set.headers["content-type"] = "application/json";
      if (error instanceof ExcelUploadLimitError) {
        set.status = error.status;
        return { detail: error.message };
      }
      if (code === "VALIDATION") {
        set.status = 400;
        return errorBody("VALIDATION_ERROR", "Request failed schema validation.");
      }
      if (code === "NOT_FOUND") {
        set.status = 404;
        return errorBody("NOT_FOUND", "Unknown route.");
      }
      set.status = 500;
      return errorBody("INTERNAL_ERROR", "Internal server error.");
    })
    .get("/", () => ({ status: "ok", message: "School Attendance Analytics API" }))
    .get("/health", () => ({ status: "ok" }))
    .get("/ready", () => ({ ready: applicationRoutesRegistered, persistence: database ? "sqlite" : "not-configured" }));
  installHttpSecurity(app, { allowedOrigins: securityConfig.allowedOrigins });
  if (_config.frontendDir) {
    installFrontendServing(app, {
      frontendDir: _config.frontendDir,
      dataDir: _config.dataPaths?.dataDir ?? (_config.databasePath && _config.databasePath !== ":memory:" ? dirname(_config.databasePath) : undefined),
      devHosts: new Set([...securityConfig.allowedOrigins.map((origin) => new URL(origin).host), `127.0.0.1:${_config.port}`, `localhost:${_config.port}`]),
      devReload: _config.environment === "development" && process.env.NODE_ENV !== "production" && _config.frontendDevReload === true,
    });
  }

  if (context) {
    authRoutes(app, context);
    coreRoutes(app, context);
    staffMonthlyActivityRoutes(app, context);
    const databasePath = typeof context.database?.path === "string" ? context.database.path : undefined;
    const reportDataDir = _config.dataPaths?.dataDir ?? (databasePath && databasePath !== ":memory:" ? dirname(databasePath) : undefined);
    app.use(staffPtkRoutes(context, reportDataDir));
    uppReportRoutes(app, context, {
      storageDir: reportDataDir,
      maxFileSizeBytes: _config.uppReportMaxFileSizeBytes ?? DEFAULT_UPP_REPORT_MAX_FILE_SIZE_BYTES,
    });
    registerStudentAdmin(app, context, {
      ..._config,
      studentIomMaxFileSizeBytes: _config.studentIomMaxFileSizeBytes ?? DEFAULT_STUDENT_IOM_MAX_FILE_SIZE_BYTES,
      dataPaths: _config.dataPaths ?? (reportDataDir ? { dataDir: reportDataDir } as any : undefined),
    } as any);
    configRoutes(app, context);
    readinessRoutes(app, context);
    attendanceRoutes(app, context);
    attendanceImportRoutes(app, context);
    gradeRoutes(app, context);
    assessmentOperationsRoutes(app, context);
    interventionRoutes(app, context);
    progressionRoutes(app, context);
    reportRoutes(app, context);
    analyticsRoutes(app, context);
    recapitulationRoutes(app, context);
    dataQualityRoutes(app, context);
    attendanceAnalyticsRoutes(app, context);
    termAttendanceRoutes(app, context);
    termLatenessRoutes(app, context);
    attendanceBasisRoutes(app, context);
    attendanceReconciliationRoutes(app, context);
    academicAnalyticsRoutes(app, context);
    managementOverviewRoutes(app, context);
    managementReviewProfileRoutes(app, context);
    managementReviewAttendanceRoutes(app, context);
    studentTrendRoutes(app, context);
    studentIndicatorRoutes(app, context);
    operatorRoutes(app, context);
    teacherAssignmentRoutes(app, context);
    studentExportRoutes(app, context);
    studentAttendanceExportRoutes(app, context);
    rosterRoutes(app, context);
    studentImportSessionRoutes(app, context);
    dataPortabilityRoutes(app, context);
    uploadHistoryRoutes(app, context);
    attendanceFollowupRoutes(app, context);
    reportBuilderRoutes(app, context, reportDataDir);
    uploadConflictRoutes(app, context);
    studentUpdateRoutes(app, context);
    studentOverviewRoutes(app, context);
    classOverviewRoutes(app, context);
    dailyAttendanceRoutes(app, context);
    attendanceCalendarRoutes(app, context);
    machineAttendancePreviewRoutes(app, context);
    inventoryRoutes(app, context, reportDataDir);
    const safetyConfig = {
      backupDir: _config.backupDir ?? context.config.auditDir,
      destructiveOperationsEnabled: _config.destructiveOperationsEnabled ?? false,
      backupEncryption: _config.backupEncryption ?? null,
      reportStorageDir: reportDataDir,
      diskSpaceProbe: _config.diskSpaceProbe ?? null,
      restoreFileSystem: _config.restoreFileSystem ?? null,
    };
    safetyRoutes(app, context, safetyConfig);
    dataResetRoutes(app, context, {
      destructiveOperationsEnabled: safetyConfig.destructiveOperationsEnabled,
      backup: safetyConfig,
    });
  }
  systemRoutes(app, { destructiveOperationsEnabled: _config.destructiveOperationsEnabled ?? false });

  if (_config.environment !== "test") {
    app.use(openapi({
      path: "/openapi",
      exclude: { staticFile: false },
      documentation: context ? openApiDocumentation() : undefined,
    }));
  }
  applicationRoutesRegistered = context !== null;
  return app;
}

export { t };
export type { AppError as AppErrorShape };
export function createTestApp() {
  const app = createApp({ environment: "test" }) as any;
  app.post("/diag/body", ({ body }: any) => ({ echo: body }), { body: t.Object({ name: t.String(), count: t.Number() }) });
  app.get("/diag/query", ({ query }: any) => ({ echo: query }), { query: t.Object({ limit: t.Number({ minimum: 1 }) }) });
  app.get("/diag/param/:id", ({ params }: any) => ({ id: params.id }), { params: t.Object({ id: t.Number() }) });
  app.get("/diag/broken-response", () => ({ unexpected: true }), { response: t.Object({ expected: t.String() }) });
  app.get("/diag/internal", () => { throw new Error("secret internal detail /abs/path"); });
  return app;
}
