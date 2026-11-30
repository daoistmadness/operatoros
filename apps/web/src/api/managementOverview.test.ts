import { mocked as mockedTestFunction } from "@/test/bun-test-compat";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { apiRequest } from "../lib/api/client";
import { fetchManagementOverview } from "./managementOverview";

vi.mock("../lib/api/client", () => ({ apiRequest: vi.fn() }));

describe("fetchManagementOverview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("forwards cancellation to the authenticated API request", async () => {
    const signal = new AbortController().signal;
    mockedTestFunction(apiRequest).mockResolvedValue({ data: {} as never, status: 200, headers: {} });

    await fetchManagementOverview({ academic_year_id: 10, jenjang_id: 2, class_id: 7 }, signal);

    expect(apiRequest).toHaveBeenCalledWith({
      path: "/api/analytics/management-overview",
      params: {
        academic_year_id: "10",
        jenjang_id: "2",
        class_id: "7",
        attendance_date_from: undefined,
        attendance_date_to: undefined,
      },
      signal,
    });
  });
});
