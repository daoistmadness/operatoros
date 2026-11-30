import { mocked as mockedTestFunction } from "@/test/bun-test-compat";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { advanceAuthSessionEpoch, apiRequest } from "../lib/api/client";
import { getCurrentUser, login, logout } from "./auth";

vi.mock("../lib/api/client", () => ({ apiRequest: vi.fn(), advanceAuthSessionEpoch: vi.fn() }));

const user = { id: 1, username: "administrator", role: "admin" as const, capabilities: [] as string[] };

describe("authentication API", () => {
  beforeEach(() => vi.clearAllMocks());

  it("logs in through the canonical cookie-session endpoint", async () => {
    mockedTestFunction(apiRequest).mockResolvedValueOnce({ data: user, status: 200, headers: {} });
    await expect(login("administrator", "secret")).resolves.toEqual(user);
    expect(apiRequest).toHaveBeenCalledWith({ path: "/api/auth/login", method: "POST", body: { username: "administrator", password: "secret" } });
    expect(advanceAuthSessionEpoch).toHaveBeenCalledOnce();
  });

  it("loads the current session through the canonical endpoint", async () => {
    mockedTestFunction(apiRequest).mockResolvedValueOnce({ data: user, status: 200, headers: {} });
    const controller = new AbortController();
    await getCurrentUser(controller.signal);
    expect(apiRequest).toHaveBeenCalledWith({ path: "/api/auth/me", signal: controller.signal });
  });

  it("logs out through the canonical endpoint", async () => {
    mockedTestFunction(apiRequest).mockResolvedValueOnce({ data: null, status: 204, headers: {} });
    await logout();
    expect(apiRequest).toHaveBeenCalledWith({ path: "/api/auth/logout", method: "POST" });
    expect(advanceAuthSessionEpoch).toHaveBeenCalledOnce();
  });

  it("does not advance the session epoch when login or logout is rejected", async () => {
    mockedTestFunction(apiRequest).mockRejectedValue(new Error("request rejected"));

    await expect(login("administrator", "wrong-password")).rejects.toThrow("request rejected");
    await expect(logout()).rejects.toThrow("request rejected");

    expect(advanceAuthSessionEpoch).not.toHaveBeenCalled();
  });
});
