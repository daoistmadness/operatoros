import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useLocation } from '@tanstack/react-router';
import { MemoryRouter } from '../test/TestRouter';
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import StudentTrendInsights from "./StudentTrendInsights";
import { AuthContext, type AuthContextValue } from "../context/AuthContext";
import * as analyticsHooks from "../hooks/useAnalyticsQueries";
import * as attendanceHooks from "../hooks/useAttendanceAnalyticsQueries";
import * as academicHooks from "../hooks/useAcademicAnalyticsQueries";

vi.mock("../hooks/useAnalyticsQueries", () => ({ useAnalyticsFiltersQuery: vi.fn(), useStudentTrendInsightsQuery: vi.fn() }));
vi.mock("../hooks/useAttendanceAnalyticsQueries", () => ({ useAttendanceAnalyticsOptionsQuery: vi.fn() }));
vi.mock("../hooks/useAcademicAnalyticsQueries", () => ({ useAcademicAnalyticsOptionsQuery: vi.fn() }));

const auth: AuthContextValue = { user: { id: 1, username: "Admin", role: "admin", capabilities: ["view_student", "view_attendance"] }, loading: false, authenticated: true, can: () => true, login: vi.fn(), logout: vi.fn() };
const filters = { academic_years: [{ id: 1, label: "2026/2027", is_default: true }], jenjangs: [{ id: 1, name: "SMP" }], class_names: [], subjects: [] };
const response = {
  scope: { academicYearId: 1, academicYearLabel: "2026/2027", jenjangId: null, classId: null },
  window: { kind: "rolling_4w", anchorDate: "2026-03-15", currentStart: "2026-02-16", currentEnd: "2026-03-15", previousStart: "2026-01-19", previousEnd: "2026-02-15", currentEligibleDays: 28, previousEligibleDays: 28, comparison: "comparable" },
  totalStudents: 1, page: 1, pageSize: 25,
  rows: [{ studentId: "student-a", studentName: "Alya", className: "7A", jenjang: "SMP", attendance: { unit: "percent", current: 90, previous: 80, delta: 10, direction: "up", currentSampleSize: 20, previousSampleSize: 20, currentRecordedStudentDays: 20, previousRecordedStudentDays: 20 }, academic: { unit: "score", current: null, previous: null, delta: null, direction: "insufficient_data", currentSampleSize: 0, previousSampleSize: 0 }, tardiness: { unit: "percent", current: 15, previous: 10, delta: 5, direction: "up", currentSampleSize: 20, previousSampleSize: 20, currentRecordedStudentDays: 20, previousRecordedStudentDays: 20 }, alfa: { unit: "percent", current: 0, previous: 10, delta: -10, direction: "down", currentSampleSize: 20, previousSampleSize: 20, currentRecordedStudentDays: 20, previousRecordedStudentDays: 20 } }],
  limitations: [],
};

let container: HTMLDivElement;
let root: Root;
const mocked = (value: unknown) => value as { mockReturnValue: (result: unknown) => void };

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.searchStr}</output>;
}

const renderTrends = async (initialEntries: string[]) => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={initialEntries}>
        <AuthContext.Provider value={auth}>
          <StudentTrendInsights filters={{ academic_year_id: 1, jenjang_id: null, class_id: null, window: "rolling_4w", search: "" }} enabled />
          <LocationProbe />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
  });
};

describe("StudentTrendInsights", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked(analyticsHooks.useAnalyticsFiltersQuery).mockReturnValue({ data: filters, isPending: false, error: null });
    mocked(analyticsHooks.useStudentTrendInsightsQuery).mockReturnValue({ data: response, isPending: false, isFetching: false, error: null, refetch: vi.fn() });
    mocked(attendanceHooks.useAttendanceAnalyticsOptionsQuery).mockReturnValue({ data: { classes: [{ id: 1, name: "7A", jenjangId: 1 }], jenjangs: [], academicYears: [] }, isPending: false, error: null });
    mocked(academicHooks.useAcademicAnalyticsOptionsQuery).mockReturnValue({ data: { classes: [], jenjangs: [] }, isPending: false, error: null });
  });
  afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); });

  it("renders server values and neutral insufficient-data text", async () => {
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter><AuthContext.Provider value={auth}><StudentTrendInsights filters={{ academic_year_id: 1, jenjang_id: null, class_id: null, window: "rolling_4w", search: "" }} enabled /></AuthContext.Provider></MemoryRouter>); });
    expect(container.textContent).toContain("Attendance Rate change");
    expect(container.textContent).toContain("Academic change compares the latest observed grading period with its preceding period");
    expect(container.textContent).toContain("80.00% → 90.00% (+10.00 pp)");
    expect(container.textContent).toContain("10.00% → 15.00% (+5.00 pp)");
    expect(container.textContent).toContain("Attendance rows: 20/20 expected Student-Days current, 20/20 previous");
    expect(container.textContent).toContain("Scored results: 0 current, 0 previous");
    expect(container.textContent).toContain("Not available");
    expect(container.textContent).not.toMatch(/at.?risk|alert|intervention|warning severity/i);
  });

  it("keeps server sorting in the URL when a v9-rendered header is activated", async () => {
    await renderTrends(["/?sort=name&order=asc"]);

    const studentHeader = Array.from(container.querySelectorAll<HTMLButtonElement>("th button")).find((button) => button.textContent === "Student");
    expect(studentHeader).toBeDefined();
    await act(async () => studentHeader?.click());

    expect(container.querySelector('[data-testid="location"]')?.textContent).toBe("?sort=name&order=desc");
    expect(analyticsHooks.useStudentTrendInsightsQuery).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "name", order: "desc", page: 1 }), true);
  });

  it("keeps server pagination working through the rendered table controls", async () => {
    mocked(analyticsHooks.useStudentTrendInsightsQuery).mockReturnValue({ data: { ...response, totalStudents: 50 }, isPending: false, isFetching: false, error: null, refetch: vi.fn() });
    await renderTrends(["/"]);

    const next = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Next");
    expect(next).toBeDefined();
    await act(async () => next?.click());

    expect(container.querySelector('[data-testid="location"]')?.textContent).toBe("?page=2");
    expect(analyticsHooks.useStudentTrendInsightsQuery).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: 25 }), true);
  });
});
