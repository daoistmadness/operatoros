import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { hoisted as hoistedTestValue } from "@/test/bun-test-compat";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";

const api = hoistedTestValue(() => ({
  createReportBranding: vi.fn(),
  fetchReportBranding: vi.fn(),
  removeReportBrandingLogo: vi.fn(),
  uploadReportBrandingLogo: vi.fn(),
}));
vi.mock("../../api/reportBuilder", () => api);

import InstitutionLogoSettingsCard from "./InstitutionLogoSettingsCard";

function brand(logoPreviewUrl: string | null = null) {
  return {
    id: 7,
    school_name: "Synthetic School",
    foundation_name: null,
    report_header_title: "Synthetic School",
    report_subtitle: "Institutional reports",
    primary_color: "#1E3A8A",
    secondary_color: "#0F172A",
    accent_color: "#F97316",
    logo_path: null,
    logo_preview_url: logoPreviewUrl,
    logo_label: "Official school logo",
    footer_text: "Prepared for school leadership review",
    prepared_by: "OperatorOS",
    is_default: true,
  };
}

describe("institution logo Settings", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    api.createReportBranding.mockResolvedValue(brand());
    api.fetchReportBranding.mockResolvedValue({ items: [brand()], default: brand(), resolved_default: brand() });
    api.removeReportBrandingLogo.mockResolvedValue({ status: "success", deleted: 1, cleanup_pending: false });
    api.uploadReportBrandingLogo.mockResolvedValue({ status: "success", branding_id: 7, mime_type: "image/png", size_bytes: 10, sha256: "a".repeat(64), logo_preview_url: "/logo", cleanup_pending: false });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.clearAllMocks();
  });

  it("creates shared institution branding when a fresh database has no configuration", async () => {
    api.fetchReportBranding.mockResolvedValueOnce({ items: [], default: null, resolved_default: null });
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const input = host.querySelector("#institution-branding-name") as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "Synthetic School");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const create = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Create institution branding"));
    await act(async () => create?.click());
    expect(api.createReportBranding).toHaveBeenCalledWith(expect.objectContaining({ school_name: "Synthetic School", is_default: true }));
    expect(host.textContent).toContain("Upload or replace");
  });

  it("uploads a selected image through the shared branding record", async () => {
    const savedBranding = brand("/api/report-builder/branding/7/logo?v=validated");
    api.fetchReportBranding.mockResolvedValueOnce({ items: [brand()], default: brand(), resolved_default: brand() });
    api.fetchReportBranding.mockResolvedValue({ items: [savedBranding], default: savedBranding, resolved_default: savedBranding });
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const file = new File([new Uint8Array([1, 2, 3])], "synthetic.png", { type: "image/png" });
    const input = host.querySelector("#institution-logo-file") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("Preview appears after the image is validated and saved.");
    const upload = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Upload or replace"));
    await act(async () => upload?.click());
    expect(api.uploadReportBrandingLogo).toHaveBeenCalledWith(7, file);
    expect(host.textContent).toContain("School logo saved and preview updated.");
    expect(host.querySelector("img")?.getAttribute("src")).toBe(savedBranding.logo_preview_url);
  });

  it("removes only the managed logo and refreshes its preview state", async () => {
    api.fetchReportBranding.mockResolvedValue({ items: [brand("/api/report-builder/branding/7/logo?v=abc")], default: brand("/api/report-builder/branding/7/logo?v=abc"), resolved_default: brand("/api/report-builder/branding/7/logo?v=abc") });
    api.removeReportBrandingLogo.mockImplementationOnce(async () => {
      const updated = brand();
      api.fetchReportBranding.mockResolvedValue({ items: [updated], default: updated, resolved_default: updated });
      return { status: "success", deleted: 1, cleanup_pending: false };
    });
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(host.querySelector("img")?.getAttribute("src")).toContain("/logo?v=abc");
    const remove = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Remove logo"));
    await act(async () => remove?.click());
    expect(api.removeReportBrandingLogo).toHaveBeenCalledWith(7);
    expect(host.textContent).toContain("School logo removed.");
    expect(host.querySelector("img")).toBeNull();
  });
});
