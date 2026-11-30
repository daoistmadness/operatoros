import { mocked as mockedTestFunction, waitFor as waitForTest, stubGlobal as stubGlobalCompat, unstubAllGlobals as unstubAllGlobalsCompat } from "@/test/bun-test-compat";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from '../test/TestRouter';
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import ManagementAnalytics from "./ManagementAnalytics";
import * as analyticsApi from "../api/analytics";
import * as overviewApi from "../api/managementOverview";
import * as academicApi from "../api/academicAnalytics";
import * as attendanceApi from "../api/attendanceAnalytics";
import { AuthContext, type AuthContextValue } from "../context/AuthContext";
import { createTestQueryClient } from "../lib/query/queryClient";
import { queryKeys } from "../lib/query/queryKeys";

vi.mock("react-chartjs-2", () => ({ Bar: ({ data }: { data: { datasets: { data: (number | null)[] }[] } }) => <div data-testid="bar-chart" data-values={JSON.stringify(data.datasets[0]?.data)} /> }));
vi.mock("../api/analytics", () => ({ fetchAnalyticsFilters: vi.fn() }));
vi.mock("../api/managementOverview", () => ({ fetchManagementOverview: vi.fn() }));
vi.mock("../api/academicAnalytics", () => ({ fetchAcademicAnalyticsOptions: vi.fn() }));
vi.mock("../api/attendanceAnalytics", () => ({ fetchAttendanceAnalyticsOptions: vi.fn() }));

const auth: AuthContextValue = { user: { id: 1, username: "Admin", role: "admin", capabilities: ["view_student", "view_staff", "view_attendance"] }, loading: false, authenticated: true, can: () => true, login: vi.fn(), logout: vi.fn() };
const filters = { academic_years: [{ id: 10, label: "2026/2027", is_default: true }], jenjangs: [{ id: 1, name: "SD", code: "SD" }], class_names: ["1A"], subjects: [] };
const overview = {
  scope: { academicYearId: 10, academicYearLabel: "2026/2027", jenjangId: null, classId: null, attendanceDateFrom: "2026-07-01", attendanceDateTo: "2027-06-30" },
  school: { students: { status: "available", activeStudents: 24, jenjangCount: 2, classCount: 4, byJenjang: [{ label: "SD", count: 24, percentage: 100 }] }, staff: { status: "available", activeStaff: 8, issueCount: 1 } },
  attendance: { status: "available", totalRecords: 100, attendanceRate: 92.5, present: 80, late: 10, alfa: 5, sakit: 3, izin: 2, overriddenRecords: 1, byJenjang: [{ label: "SD", attendanceRate: 92.5, totalRecords: 100 }] },
  academic: { status: "available", average: 84.5, students: 20, assessments: 6, participationPercentage: 88, byJenjang: [{ label: "SD", average: 84.5, students: 20 }] },
  dataQuality: { students: { status: "available", total: 24, issueCount: 2, completenessPercentage: 91.7 }, staff: { status: "available", total: 8, issueCount: 1, completenessPercentage: 87.5 } },
  links: { recapitulation: "/analytics/recapitulation", attendance: "/analytics/attendance", academic: "/analytics/academic", dataQuality: "/analytics/data-quality" },
};

let container: HTMLDivElement;
let root: Root;
let queryClient: ReturnType<typeof createTestQueryClient>;

async function renderPage(currentAuth = auth) {
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  queryClient = createTestQueryClient();
  await act(async () => { root.render(<MemoryRouter><QueryClientProvider client={queryClient}><AuthContext.Provider value={currentAuth}><ManagementAnalytics /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
  return container;
}

describe("ManagementAnalytics overview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubGlobalCompat("IntersectionObserver", undefined);
    mockedTestFunction(analyticsApi.fetchAnalyticsFilters).mockResolvedValue(filters);
    mockedTestFunction(overviewApi.fetchManagementOverview).mockResolvedValue(overview as never);
    mockedTestFunction(academicApi.fetchAcademicAnalyticsOptions).mockResolvedValue({ academicYears: [], jenjangs: [], classes: [{ id: 7, name: "1A", jenjangId: 1 }], subjects: [], assessmentTypes: [] } as never);
    mockedTestFunction(attendanceApi.fetchAttendanceAnalyticsOptions).mockResolvedValue({ academicYears: [], jenjangs: [], classes: [] } as never);
  });
  afterEach(async () => { if (root) await act(async () => root.unmount()); queryClient?.clear(); container?.remove(); unstubAllGlobalsCompat(); });

  it("renders server values and canonical drill-through links", async () => {
    const view = await renderPage();
    await waitForTest(() => expect(view.textContent).toContain("Management Overview"));
    await waitForTest(() => expect(view.querySelector('[role="img"][aria-label^="Attendance status distribution:"] svg')).toBeTruthy(), { timeout: 5000 });
    expect(view.textContent).toContain("24");
    expect(view.textContent).toContain("92.5%");
    expect(view.textContent).toContain("84.5");
    const attendanceChart = view.querySelector('[role="img"][aria-label^="Attendance status distribution:"]');
    expect(attendanceChart?.getAttribute("aria-label")).toBe("Attendance status distribution: Present 80, Late 10, Sakit 3, Izin 2, Alfa 5");
    expect(view.querySelector('[aria-label="Attendance status colors"]')?.textContent).toContain("Sakit");
    const attendanceTable = Array.from(view.querySelectorAll("table")).find((table) => table.querySelector("caption")?.textContent === "Attendance status distribution");
    expect(Array.from(attendanceTable?.querySelectorAll("tbody tr") ?? [], (row) => row.textContent?.replace(/\s+/g, "").trim())).toEqual([
      "Present80",
      "Late10",
      "Sakit3",
      "Izin2",
      "Alfa5",
    ]);
    expect(view.querySelector('a[href="/analytics/attendance?academic_year_id=10"]')).toBeTruthy();
    expect(view.querySelector('a[href="/analytics/academic?academic_year_id=10"]')).toBeTruthy();
    const overviewRequest = mockedTestFunction(overviewApi.fetchManagementOverview).mock.calls.find(([request]) => request.academic_year_id === 10);
    expect(overviewRequest?.[0]).toEqual({ academic_year_id: 10, jenjang_id: null, class_id: null });
    expect(overviewRequest?.[1]).toBeInstanceOf(AbortSignal);
  });

  it("shows report dates and leaves unavailable averages out of the chart while preserving zero", async () => {
    mockedTestFunction(overviewApi.fetchManagementOverview).mockResolvedValue({
      ...overview,
      academic: { ...overview.academic, byJenjang: [
        { label: "Primary", average: null, students: 1 },
        { label: "Secondary", average: 0, students: 1 },
      ] },
    } as never);
    const view = await renderPage();
    await waitForTest(() => expect(view.querySelector('[data-testid="bar-chart"]')?.getAttribute("data-values")).toBe("[null,0]"));
    expect(Array.from(view.querySelectorAll("time"), (time) => time.dateTime)).toEqual(["2026-07-01", "2027-06-30"]);
    expect(view.querySelector('[aria-label="Academic averages by jenjang: Primary unavailable, Secondary 0"]')).toBeTruthy();
  });

  it("explains when there are no academic averages to chart", async () => {
    mockedTestFunction(overviewApi.fetchManagementOverview).mockResolvedValue({
      ...overview,
      academic: { ...overview.academic, average: null, byJenjang: [{ label: "Primary", average: null, students: 1 }] },
    } as never);
    const view = await renderPage();
    await waitForTest(() => expect(view.textContent).toContain("No score averages are available for this scope."));
    expect(view.querySelector('[data-testid="bar-chart"]')).toBeNull();
  });

  it("aborts an in-flight overview request when its query is cancelled", async () => {
    let signal: AbortSignal | undefined;
    mockedTestFunction(overviewApi.fetchManagementOverview).mockImplementation((_filters, requestSignal) => {
      signal = requestSignal;
      return new Promise<never>(() => {});
    });
    await renderPage();
    await waitForTest(() => expect(signal).toBeInstanceOf(AbortSignal));

    await act(async () => {
      await queryClient.cancelQueries({ queryKey: queryKeys.analytics.managementOverview({ academic_year_id: 10, jenjang_id: null, class_id: null }) });
    });

    expect(signal?.aborted).toBe(true);
  });

  it("shows section-level authorization without exposing unavailable metrics", async () => {
    mockedTestFunction(overviewApi.fetchManagementOverview).mockResolvedValue({ ...overview, school: { ...overview.school, staff: { status: "unavailable", reason: "unauthorized" } }, attendance: { status: "unavailable", reason: "unauthorized" }, dataQuality: { ...overview.dataQuality, staff: { status: "unavailable", reason: "unauthorized" } } } as never);
    const view = await renderPage({ ...auth, user: { ...auth.user!, capabilities: ["view_student"] }, can: (capability) => capability === "view_student" });
    await waitForTest(() => expect(view.textContent).toContain("Staff snapshot is not available for this account."));
    expect(view.textContent).toContain("Attendance summary is not available for this account.");
    expect(view.querySelector('[role="img"][aria-label^="Attendance status distribution:"]')).toBeNull();
    expect(view.textContent).toContain("Staff quality is not available for this account.");
  });

  it("keeps the restricted state when the account has no analytics capability", async () => {
    const restricted = { ...auth, user: { ...auth.user!, capabilities: [] }, can: () => false };
    const view = await renderPage(restricted);
    expect(view.textContent).toContain("Access restricted");
    expect(overviewApi.fetchManagementOverview).not.toHaveBeenCalled();
  });
});
