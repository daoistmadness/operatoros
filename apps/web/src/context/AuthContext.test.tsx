import { mocked as mockedTestFunction } from "@/test/bun-test-compat";
import React from "react";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { getCurrentUser, login, logout } from "../api/auth";
import { AUTH_UNAUTHORIZED_EVENT } from "../lib/api/client";
import { ApiError } from "../lib/api/errors";
import { AuthProvider, useAuth } from "./AuthContext";
import { QueryClientProvider } from "@tanstack/react-query";
import { createTestQueryClient } from "../lib/query/queryClient";

vi.mock("../api/auth", () => ({ getCurrentUser: vi.fn(), login: vi.fn(), logout: vi.fn() }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const admin = { id: 1, username: "admin", role: "admin" as const, capabilities: ["view_student"] };
const PROTECTED_KEY = ["students", "list", "synthetic"] as const;
let container: HTMLDivElement;
let root: Root;

function Probe() {
  const auth = useAuth();
  const [logoutError, setLogoutError] = useState("");
  return <div>
    <span data-testid="state">{auth.loading ? "loading" : auth.authenticated ? `${auth.user?.username}:${auth.user?.role}` : "anonymous"}</span>
    <span data-testid="verification">{auth.sessionVerification}</span>
    <button onClick={() => void auth.login("admin", "secret")}>login</button>
    <button onClick={() => { setLogoutError(""); void auth.logout().catch(() => setLogoutError("logout failed")); }}>logout</button>
    <button onClick={() => void auth.retrySessionVerification?.()}>retry session</button>
    <span data-testid="logout-error">{logoutError}</span>
  </div>;
}

async function renderProvider() {
  const client = createTestQueryClient();
  await act(async () => { root.render(<QueryClientProvider client={client}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>); });
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)); });
  return { client };
}

async function waitForText(expected: string) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (container.textContent?.includes(expected)) return;
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)); });
  }
  expect(container.textContent).toContain(expected);
}

function clickButton(index: number) {
  const button = container.querySelectorAll("button").item(index);
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button ${index}`);
  button.click();
}

describe("AuthProvider", () => {
  beforeEach(() => { vi.clearAllMocks(); container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it("bootstraps the authenticated session once", async () => {
    mockedTestFunction(getCurrentUser).mockResolvedValue(admin);
    await renderProvider();
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("admin:admin");
  });

  it("settles as anonymous when no session exists", async () => {
    mockedTestFunction(getCurrentUser).mockRejectedValue(new ApiError("Unauthorized", { status: 401 }));
    await renderProvider();
    expect(container.textContent).toContain("anonymous");
    expect(container.querySelector('[data-testid="verification"]')?.textContent).toBe("idle");
  });

  it("keeps a transient initial session failure retryable instead of treating it as anonymous", async () => {
    mockedTestFunction(getCurrentUser).mockRejectedValue(new ApiError("The server could not be reached.", { kind: "network" }));
    await renderProvider();
    expect(container.querySelector('[data-testid="state"]')?.textContent).toBe("anonymous");
    expect(container.querySelector('[data-testid="verification"]')?.textContent).toBe("unavailable");
  });

  it("recovers the initial session after retry succeeds", async () => {
    mockedTestFunction(getCurrentUser)
      .mockRejectedValueOnce(new ApiError("The server could not be reached.", { kind: "network" }))
      .mockResolvedValueOnce(admin);
    await renderProvider();
    expect(container.querySelector('[data-testid="verification"]')?.textContent).toBe("unavailable");

    await act(async () => { clickButton(2); });
    await waitForText("admin:admin");
    expect(container.querySelector('[data-testid="verification"]')?.textContent).toBe("idle");
  });

  it("updates state after login and clears it after logout", async () => {
    mockedTestFunction(getCurrentUser).mockRejectedValue(new ApiError("Unauthorized", { status: 401 }));
    mockedTestFunction(login).mockResolvedValue(admin);
    mockedTestFunction(logout).mockResolvedValue(undefined);
    await renderProvider();
    await act(async () => { (container.querySelectorAll("button")[0] as HTMLButtonElement).click(); });
    await waitForText("admin:admin");
    await act(async () => { (container.querySelectorAll("button")[1] as HTMLButtonElement).click(); });
    await waitForText("anonymous");
  });

  it.each([
    ["a network failure", new ApiError("The server could not be reached.", { kind: "network" })],
    ["a rejected request", new ApiError("The server could not complete the request.", { status: 500 })],
  ])("keeps the session and protected cache after logout fails with %s", async (_label, failure) => {
    mockedTestFunction(getCurrentUser).mockResolvedValue(admin);
    mockedTestFunction(logout).mockRejectedValue(failure);
    const { client } = await renderProvider();
    client.setQueryData(PROTECTED_KEY, ["student"]);

    await act(async () => { (container.querySelectorAll("button")[1] as HTMLButtonElement).click(); });
    await waitForText("logout failed");

    expect(container.textContent).toContain("admin:admin");
    expect(client.getQueryData(PROTECTED_KEY)).toEqual(["student"]);
  });

  it("clears the session and protected cache only after a logout retry is confirmed", async () => {
    mockedTestFunction(getCurrentUser).mockResolvedValue(admin);
    mockedTestFunction(logout)
      .mockRejectedValueOnce(new ApiError("The server could not be reached.", { kind: "network" }))
      .mockResolvedValueOnce(undefined);
    const { client } = await renderProvider();
    client.setQueryData(PROTECTED_KEY, ["student"]);

    await act(async () => { (container.querySelectorAll("button")[1] as HTMLButtonElement).click(); });
    await waitForText("logout failed");
    expect(container.textContent).toContain("admin:admin");
    expect(client.getQueryData(PROTECTED_KEY)).toEqual(["student"]);

    await act(async () => { (container.querySelectorAll("button")[1] as HTMLButtonElement).click(); });
    await waitForText("anonymous");
    expect(client.getQueryData(PROTECTED_KEY)).toBeUndefined();
  });

  it("clears authenticated state on a global 401 event", async () => {
    mockedTestFunction(getCurrentUser).mockResolvedValue(admin);
    await renderProvider();
    await act(async () => { window.dispatchEvent(new Event(AUTH_UNAUTHORIZED_EVENT)); await new Promise((resolve) => window.setTimeout(resolve, 0)); });
    expect(container.textContent).toContain("anonymous");
  });
});
