import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { hoisted as hoistedTestValue } from "@/test/bun-test-compat";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";

const api = hoistedTestValue(() => ({
  createReportBranding: vi.fn(),
  fetchReportBranding: vi.fn(),
  fetchReportBrandingLogo: vi.fn(),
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
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:verified-school-logo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    api.createReportBranding.mockResolvedValue(brand());
    api.fetchReportBranding.mockResolvedValue({ items: [brand()], default: brand(), resolved_default: brand() });
    api.fetchReportBrandingLogo.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
    api.removeReportBrandingLogo.mockResolvedValue({ status: "success", deleted: 1, cleanup_pending: false });
    api.uploadReportBrandingLogo.mockResolvedValue({ status: "success", branding_id: 7, mime_type: "image/png", size_bytes: 10, sha256: "a".repeat(64), logo_preview_url: "/logo", cleanup_pending: false });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.clearAllMocks();
    vi.restoreAllMocks();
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
    api.uploadReportBrandingLogo.mockResolvedValueOnce({ status: "success", branding_id: 7, mime_type: "image/png", size_bytes: 10, sha256: "validated", logo_preview_url: savedBranding.logo_preview_url, cleanup_pending: false });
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
    expect(api.fetchReportBrandingLogo).toHaveBeenCalledWith(7);
    expect(host.textContent).toContain("School logo saved, retrieved, and previewed.");
    expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:verified-school-logo");
  });

  it("distinguishes a configured logo whose authenticated image cannot be retrieved", async () => {
    const configured = brand("/api/report-builder/branding/7/logo?v=missing");
    api.fetchReportBranding.mockResolvedValue({ items: [configured], default: configured, resolved_default: configured });
    api.fetchReportBrandingLogo.mockRejectedValueOnce(new Error("The configured school logo is unavailable."));
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(host.textContent).toContain("configured, but its image could not be retrieved");
    expect(host.textContent).not.toContain("No managed logo is configured.");
  });

  it("reports upload success only after the saved image can be retrieved", async () => {
    const savedBranding = brand("/api/report-builder/branding/7/logo?v=validated");
    api.fetchReportBranding.mockResolvedValueOnce({ items: [brand()], default: brand(), resolved_default: brand() });
    api.fetchReportBranding.mockResolvedValue({ items: [savedBranding], default: savedBranding, resolved_default: savedBranding });
    api.uploadReportBrandingLogo.mockResolvedValueOnce({ status: "success", branding_id: 7, mime_type: "image/png", size_bytes: 10, sha256: "validated", logo_preview_url: savedBranding.logo_preview_url, cleanup_pending: false });
    api.fetchReportBrandingLogo.mockRejectedValueOnce(new Error("storage read failed"));
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const input = host.querySelector("#institution-logo-file") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array([1, 2, 3])], "synthetic.png", { type: "image/png" })] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    const upload = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Upload or replace"));
    await act(async () => upload?.click());
    expect(host.textContent).toContain("The upload was accepted, but its saved image could not be verified.");
    expect(host.textContent).not.toContain("School logo saved, retrieved, and previewed.");
  });

  it("keeps validation and storage errors actionable without claiming success", async () => {
    api.uploadReportBrandingLogo
      .mockRejectedValueOnce(new Error("Logo content must be a valid PNG or JPEG image."))
      .mockRejectedValueOnce(new Error("Logo storage could not be written; the current logo remains configured."));
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const input = host.querySelector("#institution-logo-file") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array([1])], "invalid.png", { type: "image/png" })] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    const upload = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Upload or replace"));

    await act(async () => upload?.click());
    expect(host.textContent).toContain("Logo content must be a valid PNG or JPEG image.");
    expect(host.textContent).not.toContain("School logo saved, retrieved, and previewed.");

    await act(async () => upload?.click());
    expect(host.textContent).toContain("Logo storage could not be written; the current logo remains configured.");
    expect(host.textContent).not.toContain("School logo saved, retrieved, and previewed.");
  });

  it("prevents duplicate uploads while a submission is still running", async () => {
    const updated = brand("/api/report-builder/branding/7/logo?v=updated");
    api.fetchReportBranding.mockResolvedValueOnce({ items: [brand()], default: brand(), resolved_default: brand() });
    api.fetchReportBranding.mockResolvedValue({ items: [updated], default: updated, resolved_default: updated });
    let finishUpload!: (value: { status: "success"; branding_id: number; mime_type: "image/png"; size_bytes: number; sha256: string; logo_preview_url: string; cleanup_pending: boolean }) => void;
    api.uploadReportBrandingLogo.mockImplementationOnce(() => new Promise((resolve) => { finishUpload = resolve; }));
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const input = host.querySelector("#institution-logo-file") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array([1])], "synthetic.png", { type: "image/png" })] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    const upload = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Upload or replace"));

    await act(async () => upload?.click());
    await act(async () => upload?.click());
    expect(api.uploadReportBrandingLogo).toHaveBeenCalledTimes(1);
    await act(async () => finishUpload({ status: "success", branding_id: 7, mime_type: "image/png", size_bytes: 10, sha256: "updated", logo_preview_url: updated.logo_preview_url!, cleanup_pending: false }));
    expect(host.textContent).toContain("School logo saved, retrieved, and previewed.");
  });

  it("reports when a concurrent default change supersedes an accepted upload", async () => {
    const superseding = { ...brand("/api/report-builder/branding/8/logo?v=current"), id: 8 };
    api.fetchReportBranding.mockResolvedValueOnce({ items: [brand()], default: brand(), resolved_default: brand() });
    api.fetchReportBranding.mockResolvedValue({ items: [superseding], default: superseding, resolved_default: superseding });
    api.uploadReportBrandingLogo.mockResolvedValueOnce({ status: "success", branding_id: 7, mime_type: "image/png", size_bytes: 10, sha256: "older", logo_preview_url: "/older", cleanup_pending: false });
    await act(async () => root.render(<InstitutionLogoSettingsCard />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const input = host.querySelector("#institution-logo-file") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array([1])], "synthetic.png", { type: "image/png" })] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    const upload = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Upload or replace"));

    await act(async () => upload?.click());
    expect(api.fetchReportBrandingLogo).toHaveBeenCalledWith(8);
    expect(host.textContent).toContain("a newer branding change superseded it");
    expect(host.textContent).not.toContain("School logo saved, retrieved, and previewed.");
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
    expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:verified-school-logo");
    const remove = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Remove logo"));
    await act(async () => remove?.click());
    expect(api.removeReportBrandingLogo).toHaveBeenCalledWith(7);
    expect(host.textContent).toContain("School logo removed.");
    expect(host.querySelector("img")).toBeNull();
  });
});
