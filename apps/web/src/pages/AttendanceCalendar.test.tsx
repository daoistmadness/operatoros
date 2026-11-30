import { mocked as mockedTestFunction, waitFor as waitForTest } from "@/test/bun-test-compat";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useLocation } from '@tanstack/react-router';
import { MemoryRouter } from '../test/TestRouter';
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import AttendanceCalendar from "./AttendanceCalendar";
import * as calendarApi from "../api/attendanceCalendar";
import * as analyticsHooks from "../hooks/useAnalyticsQueries";
import { AuthContext, type AuthContextValue } from "../context/AuthContext";
import { createTestQueryClient } from "../lib/query/queryClient";

vi.mock("../hooks/useAnalyticsQueries", () => ({ useAnalyticsFiltersQuery: vi.fn() }));
vi.mock("../api/attendanceCalendar", () => ({ fetchAttendanceCalendar: vi.fn(), saveAttendanceCalendarWeekdays: vi.fn(), saveAttendanceCalendarException: vi.fn(), deleteAttendanceCalendarException: vi.fn(), saveAttendanceSubmissionDeadline: vi.fn(), previewAttendanceCalendarPeriod: vi.fn(), applyAttendanceCalendarPeriod: vi.fn() }));

const auth: AuthContextValue = { user: { id: 1, username: "Admin", role: "admin", capabilities: [] }, loading: false, authenticated: true, can: () => true, login: vi.fn(), logout: vi.fn() };
const overview = {
  scope: { academicYearId: 1, academicYearLabel: "2026/2027", startDate: "2026-07-01", endDate: "2027-06-30" },
  jenjangs: [{ id: 1, name: "SMP", weekdays: Array.from({ length: 7 }, (_, weekday) => ({ weekday, expectation: weekday === 1 ? "EXPECTED" : null })), exceptions: [{ id: 5, date: "2026-08-17", expectation: "NOT_EXPECTED", reason: "HOLIDAY" }], submissionDeadlineLocalTime: "08:00" }],
};
const secondaryOverview = {
  scope: { academicYearId: 2, academicYearLabel: "2027/2028", startDate: "2027-07-01", endDate: "2028-06-30" },
  jenjangs: [{ id: 2, name: "Secondary", weekdays: Array.from({ length: 7 }, (_, weekday) => ({ weekday, expectation: null })), exceptions: [], submissionDeadlineLocalTime: null }],
};

function LocationText() {
  const location = useLocation();
  return <output id="location-text">{location.pathname}{location.searchStr}</output>;
}

let container: HTMLDivElement;
let root: Root;

describe("AttendanceCalendar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedTestFunction(analyticsHooks.useAnalyticsFiltersQuery).mockReturnValue({ data: { academic_years: [{ id: 1, label: "2026/2027", is_default: true }], jenjangs: [], class_names: [], subjects: [] }, isPending: false, error: null, refetch: vi.fn() } as never);
    mockedTestFunction(calendarApi.fetchAttendanceCalendar).mockResolvedValue(overview as never);
    mockedTestFunction(calendarApi.saveAttendanceCalendarWeekdays).mockResolvedValue({ academicYearId: 1, jenjangId: 1, weekdays: overview.jenjangs[0].weekdays } as never);
    mockedTestFunction(calendarApi.saveAttendanceCalendarException).mockResolvedValue(undefined);
    mockedTestFunction(calendarApi.deleteAttendanceCalendarException).mockResolvedValue(undefined);
    mockedTestFunction(calendarApi.previewAttendanceCalendarPeriod).mockResolvedValue({} as never);
    mockedTestFunction(calendarApi.applyAttendanceCalendarPeriod).mockResolvedValue({} as never);
  });
  afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); Reflect.deleteProperty(window, "confirm"); });

  it("renders neutral server-provided calendar rules and exceptions", async () => {
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    expect(container.textContent).toContain("Unconfigured weekdays resolve to Unknown until a recurring rule or date exception applies.");
    expect(container.textContent).toContain("Holiday");
    expect(container.textContent).toContain("Submission deadline");
    expect(container.querySelector("table")).not.toBeNull();
  });

  it("keeps weekday edits dirty until one atomic save succeeds", async () => {
    const savedWeekdays = Array.from({ length: 7 }, (_, weekday) => ({ weekday, expectation: weekday >= 1 && weekday <= 5 ? "EXPECTED" : "NOT_EXPECTED" }));
    mockedTestFunction(calendarApi.fetchAttendanceCalendar).mockResolvedValueOnce(overview as never).mockResolvedValue({ ...overview, jenjangs: [{ ...overview.jenjangs[0], weekdays: savedWeekdays }] } as never);
    mockedTestFunction(calendarApi.saveAttendanceCalendarWeekdays).mockResolvedValue({ academicYearId: 1, jenjangId: 1, weekdays: savedWeekdays } as never);
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });

    for (const weekday of [1, 2, 3, 4, 5, 6, 0]) {
      const select = container.querySelector(`#weekday-${weekday}`) as HTMLSelectElement;
      const value = weekday >= 1 && weekday <= 5 ? "EXPECTED" : "NOT_EXPECTED";
      await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    expect(container.textContent).toContain("Unsaved changes");
    expect(calendarApi.saveAttendanceCalendarWeekdays).not.toHaveBeenCalled();

    await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Save recurring days")?.click(); });
    await waitForTest(() => expect(calendarApi.saveAttendanceCalendarWeekdays).toHaveBeenCalledTimes(1));
    expect(mockedTestFunction(calendarApi.saveAttendanceCalendarWeekdays).mock.calls[0]?.[0]).toEqual({ academic_year_id: 1, jenjang_id: 1, weekdays: savedWeekdays });
    await waitForTest(() => expect(container.textContent).toContain("Saved"));
  });

  it("keeps edits visible after a failed save and warns before leaving", async () => {
    mockedTestFunction(calendarApi.saveAttendanceCalendarWeekdays).mockRejectedValue(new Error("network unavailable"));
    const confirm = vi.fn().mockReturnValue(false);
    Object.defineProperty(window, "confirm", { configurable: true, value: confirm });
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter initialEntries={["/attendance/calendar?academic_year_id=1&jenjang_id=1&date=2026-08-17"]}><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    const monday = container.querySelector("#weekday-1") as HTMLSelectElement;
    await act(async () => { monday.value = "NOT_EXPECTED"; monday.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.textContent).toContain("Unsaved changes");

    await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Save recurring days")?.click(); });
    await waitForTest(() => expect(container.textContent).toContain("Changes were not saved"));
    expect((container.querySelector("#weekday-1") as HTMLSelectElement).value).toBe("NOT_EXPECTED");
    expect(container.textContent).toContain("Unsaved changes");
    await act(async () => { (container.querySelector('a[href="/attendance/daily"]') as HTMLAnchorElement).click(); });
    expect(confirm).toHaveBeenCalled();
    expect((container.querySelector("#weekday-1") as HTMLSelectElement).value).toBe("NOT_EXPECTED");
  });

  it("keeps calendar configuration read-only for attendance viewers", async () => {
    const viewer: AuthContextValue = { ...auth, user: { ...auth.user!, role: "staff" }, can: (capability) => capability === "view_attendance" };
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={viewer}><AttendanceCalendar /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    expect((container.querySelector("#weekday-1") as HTMLSelectElement).disabled).toBe(true);
    expect((container.querySelector("#submission-deadline") as HTMLInputElement).disabled).toBe(true);
    expect(container.querySelector("button[type=submit]:not([disabled])")).toBeNull();
    expect(container.textContent).toContain("read-only");
  });

  it("honors valid URL scope and date context", async () => {
    mockedTestFunction(analyticsHooks.useAnalyticsFiltersQuery).mockReturnValue({ data: { academic_years: [
      { id: 1, label: "2026/2027", is_default: true },
      { id: 2, label: "2027/2028", is_default: false },
    ], jenjangs: [], class_names: [], subjects: [] }, isPending: false, error: null, refetch: vi.fn() } as never);
    mockedTestFunction(calendarApi.fetchAttendanceCalendar).mockImplementation(async (id) => (id === 2 ? secondaryOverview : overview) as never);
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter initialEntries={["/attendance/calendar?academic_year_id=2&jenjang_id=2&date=2027-08-04"]}><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /><LocationText /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    expect((container.querySelector("#calendar-year") as HTMLSelectElement).value).toBe("2");
    expect((container.querySelector("#calendar-jenjang") as HTMLSelectElement).value).toBe("2");
    expect((container.querySelector("#exception-date") as HTMLInputElement).value).toBe("2027-08-04");
    expect(calendarApi.fetchAttendanceCalendar).toHaveBeenCalledWith(2, expect.any(AbortSignal));
    expect(container.querySelector("#location-text")?.textContent).toContain("academic_year_id=2");
  });

  it("normalizes invalid URL scope to the valid fallback", async () => {
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter initialEntries={["/attendance/calendar?academic_year_id=999&jenjang_id=999&date=2026-02-30"]}><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /><LocationText /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    await waitForTest(() => expect(container.querySelector("#location-text")?.textContent).toBe("/attendance/calendar?academic_year_id=1&jenjang_id=1"));
    expect((container.querySelector("#calendar-year") as HTMLSelectElement).value).toBe("1");
    expect((container.querySelector("#calendar-jenjang") as HTMLSelectElement).value).toBe("1");
    expect((container.querySelector("#exception-date") as HTMLInputElement).value).toBe("");
  });

  it("shows exception save states and retains form input after failure", async () => {
    mockedTestFunction(calendarApi.saveAttendanceCalendarException).mockRejectedValueOnce(new Error("network unavailable")).mockResolvedValueOnce(undefined);
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter initialEntries={["/attendance/calendar?academic_year_id=1&jenjang_id=1&date=2026-08-17"]}><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    const date = container.querySelector("#exception-date") as HTMLInputElement;
    expect(date.value).toBe("2026-08-17");
    await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Add exception")?.click(); });
    await waitForTest(() => expect(container.textContent).toContain("Date exception was not saved"));
    expect((container.querySelector("#exception-date") as HTMLInputElement).value).toBe("2026-08-17");
    expect(container.textContent).not.toContain("Date exception saved.");

    await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Add exception")?.click(); });
    await waitForTest(() => expect(container.textContent).toContain("Date exception saved."));
  });

  it("shows deadline save states and retains the attempted value after failure", async () => {
    mockedTestFunction(calendarApi.saveAttendanceSubmissionDeadline).mockRejectedValueOnce(new Error("network unavailable")).mockResolvedValueOnce(undefined);
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    const input = container.querySelector("#submission-deadline") as HTMLInputElement;
    await act(async () => { input.value = "09:00"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    const save = () => Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Save deadline")?.click();
    await act(async () => { save(); });
    await waitForTest(() => expect(container.textContent).toContain("Deadline was not saved"));
    expect((container.querySelector("#submission-deadline") as HTMLInputElement).value).toBe("09:00");
    expect(container.textContent).not.toContain("Deadline saved.");

    await act(async () => { save(); });
    await waitForTest(() => expect(container.textContent).toContain("Deadline saved."));
  });

  it("previews a range and requires explicit confirmation before applying it", async () => {
    mockedTestFunction(calendarApi.previewAttendanceCalendarPeriod).mockResolvedValue({
      request: { academic_year_id: 1, jenjang_id: 1, start_date: "2026-08-07", end_date: "2026-08-09", expectation: "NOT_EXPECTED", reason: "SCHOOL_BREAK" },
      summary: { totalDates: 3, creates: 2, noops: 1, conflicts: 0 },
      rows: ["2026-08-07", "2026-08-08", "2026-08-09"].map((date, index) => ({ date, classification: index === 1 ? "NOOP_SAME" : "CREATE", existingExpectation: index === 1 ? "NOT_EXPECTED" : null, existingReason: index === 1 ? "SCHOOL_BREAK" : null })),
      previewDigest: "a".repeat(64),
    } as never);
    mockedTestFunction(calendarApi.applyAttendanceCalendarPeriod).mockResolvedValue({ status: "applied", summary: { created: 2, noops: 1, conflicts: 0 } } as never);
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter><QueryClientProvider client={createTestQueryClient()}><AuthContext.Provider value={auth}><AttendanceCalendar /></AuthContext.Provider></QueryClientProvider></MemoryRouter>); });
    await waitForTest(() => expect(container.textContent).toContain("Attendance Calendar"), { timeout: 3000 });
    const start = container.querySelector("#period-start") as HTMLInputElement;
    const end = container.querySelector("#period-end") as HTMLInputElement;
    await act(async () => { start.value = "2026-08-07"; start.dispatchEvent(new Event("input", { bubbles: true })); end.value = "2026-08-09"; end.dispatchEvent(new Event("input", { bubbles: true })); container.querySelector("#period-start")?.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await waitForTest(() => expect(calendarApi.previewAttendanceCalendarPeriod).toHaveBeenCalled());
    expect(container.textContent).toContain("Period preview");
    const applyButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Create 2 date exceptions")) as HTMLButtonElement;
    expect(applyButton.disabled).toBe(true);
    await act(async () => { (container.querySelector("#period-confirmation") as HTMLInputElement).click(); });
    expect(applyButton.disabled).toBe(false);
    await act(async () => { applyButton.click(); });
    await waitForTest(() => expect(calendarApi.applyAttendanceCalendarPeriod).toHaveBeenCalled());
    expect(container.textContent).toContain("Period applied: 2 created");
  });
});
