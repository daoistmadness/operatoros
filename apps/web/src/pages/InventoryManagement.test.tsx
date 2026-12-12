import { mocked as mockedTestFunction } from "@/test/bun-test-compat";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { AssetListResponseDto, AssetDtoType, InventoryLabelHistoryResponseDto } from "@operatoros/contracts/inventory";
import * as api from "../api/inventory";
import { createTestQueryClient } from "../lib/query/queryClient";
import { queryKeys } from "../lib/query/queryKeys";
import { ApiError } from "../lib/api/errors";
import InventoryManagement from "./InventoryManagement";
import { AuthContext } from "../context/AuthContext";
import { MemoryRouter } from "../test/TestRouter";

vi.mock("../api/inventory", () => ({
  fetchInventorySchoolUnits: vi.fn(),
  fetchAssets: vi.fn(),
  fetchInventoryMasterData: vi.fn(),
  createAssetCategory: vi.fn(),
  createFundingSource: vi.fn(),
  updateAssetCategory: vi.fn(),
  updateFundingSource: vi.fn(),
  reorderAssetCategories: vi.fn(),
  reorderFundingSources: vi.fn(),
  deleteAssetCategory: vi.fn(),
  deleteFundingSource: vi.fn(),
  fetchInventorySummary: vi.fn(),
  fetchAsset: vi.fn(),
  createAsset: vi.fn(),
  batchCreateAssets: vi.fn(),
  updateAsset: vi.fn(),
  retireAsset: vi.fn(),
  previewLabels: vi.fn(),
  previewLabelsPdf: vi.fn(),
  generateInventoryLabelPdf: vi.fn(),
  resolveInventoryLabelSelection: vi.fn(),
  fetchInventoryLabelHistory: vi.fn(),
  confirmInventoryLabelPrint: vi.fn(),
  fetchInventoryLabelSettings: vi.fn(),
  updateInventoryLabelSettings: vi.fn(),
  downloadCalibrationPdf: vi.fn(),
  fetchLabelTemplates: vi.fn(),
  downloadInventoryXlsx: vi.fn(),
  downloadInventoryImportTemplate: vi.fn(),
  previewInventoryImport: vi.fn(),
  commitInventoryImport: vi.fn(),
}));

const sampleAssets: AssetDtoType[] = [
  {
    id: "ast_1",
    asset_code: "SD-IT-0001",
    school_unit_id: 1,
    school_unit_name: "SD Edelweiss",
    current_unit_id: 1,
    current_unit_name: "SD Edelweiss",
    category: "IT",
    category_name: "Peralatan TI / Komputer",
    item_name: "Laptop Asus Guru",
    brand: "ASUS",
    model: "Vivobook",
    serial_number: "SN123",
    location: "Ruang Guru",
    funding_source: "BOS",
    funding_source_name: "BOS (ARKAS)",
    budget_year: 2026,
    arkas_account_code: "5.1.02.01.01.0024",
    purchase_document_reference: "INV-001",
    acquisition_date: "2026-02-01",
    price: 8500000,
    condition: "BAIK",
    status: "ACTIVE",
    retired_at: null,
    retired_reason: null,
    notes: "Pengadaan tahap 1",
    created_at: "2026-02-01T08:00:00Z",
    updated_at: "2026-02-01T08:00:00Z",
  },
  {
    id: "ast_2",
    asset_code: "SD-FRN-0001",
    school_unit_id: 1,
    school_unit_name: "SD Edelweiss",
    current_unit_id: 1,
    current_unit_name: "SD Edelweiss",
    category: "FRN",
    category_name: "Furnitur / Mebel",
    item_name: "Meja Guru Kayu Jati",
    brand: "Informa",
    model: null,
    serial_number: null,
    location: "Ruang 1A",
    funding_source: "YAYASAN",
    funding_source_name: "Yayasan",
    budget_year: 2025,
    arkas_account_code: null,
    purchase_document_reference: null,
    acquisition_date: "2025-07-01",
    price: 1200000,
    condition: "BAIK",
    status: "ACTIVE",
    retired_at: null,
    retired_reason: null,
    notes: null,
    created_at: "2025-07-01T08:00:00Z",
    updated_at: "2025-07-01T08:00:00Z",
  },
];

const mockAssetList: AssetListResponseDto = {
  items: sampleAssets,
  total: 2,
  limit: 50,
  offset: 0,
};

const mockMasterData = {
  categories: [
    { code: "IT", name: "Peralatan TI / Komputer", is_active: true, sort_order: 0, can_delete: false },
    { code: "FRN", name: "Furnitur / Mebel", is_active: true, sort_order: 1, can_delete: false },
    { code: "CUS", name: "Peralatan Khusus", is_active: true, sort_order: 2, can_delete: true },
  ],
  funding_sources: [
    { code: "BOS", name: "BOS (ARKAS)", is_active: true, sort_order: 0, can_delete: false },
    { code: "YAYASAN", name: "Yayasan", is_active: true, sort_order: 1, can_delete: false },
    { code: "BOSP_REGULER", name: "BOSP REGULER", is_active: true, sort_order: 2, can_delete: false },
    { code: "BOSP_KINERJA", name: "BOSP KINERJA", is_active: true, sort_order: 3, can_delete: false },
    { code: "CUSTOM_0123456789ABCDEF0123456789ABCDEF", name: "Dana Sponsor Lokal", is_active: true, sort_order: 4, can_delete: true },
  ],
};

const mockSchoolUnits = [
  { id: 1, name: "SD Edelweiss", status: "ACTIVE" as const, version: 1, created_at: "", updated_at: "" },
  { id: 2, name: "SMP Edelweiss", status: "ACTIVE" as const, version: 1, created_at: "", updated_at: "" },
  { id: 3, name: "SMA Edelweiss Nonaktif", status: "INACTIVE" as const, version: 1, created_at: "", updated_at: "" },
];

const mockAuthValue: any = {
  authenticated: true,
  user: {
    id: 1,
    username: "admin",
    role: "admin",
    capabilities: ["view_inventory", "manage_inventory", "export_inventory"],
  },
  can: (cap: string) => true,
  loading: false,
};

const queryClient = createTestQueryClient();
let container: HTMLDivElement;
let root: Root;

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

async function renderInventory(container: HTMLDivElement, root: Root): Promise<void> {
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

async function openInventoryButton(label: string): Promise<void> {
  const button = Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
  expect(button).toBeDefined();
  await act(async () => button?.click());
  await flush();
}

async function setInputValue(selector: string, value: string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function setSelectValue(selector: string, value: string): Promise<void> {
  const select = document.querySelector<HTMLSelectElement>(selector)!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
}

describe("InventoryManagement Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    window.localStorage.clear();
    mockAuthValue.can = () => true;
    mockedTestFunction(api.fetchAssets).mockResolvedValue(mockAssetList);
    mockedTestFunction(api.fetchInventoryMasterData).mockResolvedValue(mockMasterData);
    mockedTestFunction(api.fetchInventorySummary).mockResolvedValue({
      total_assets: 2,
      total_value: 9700000,
      active_count: 2,
      retired_count: 0,
      by_condition: { baik: 2, rusak_ringan: 0, rusak_berat: 0 },
      by_category: [{ category: "IT", category_name: "Peralatan TI / Komputer", count: 1 }, { category: "FRN", category_name: "Furnitur / Mebel", count: 1 }],
      by_funding: [{ funding_source: "BOS", funding_source_name: "BOS (ARKAS)", count: 1 }, { funding_source: "YAYASAN", funding_source_name: "Yayasan", count: 1 }],
      by_unit: [{ unit_id: 1, unit_name: "SD Edelweiss", count: 2 }],
    });
    mockedTestFunction(api.fetchInventorySchoolUnits).mockResolvedValue(mockSchoolUnits);
    mockedTestFunction(api.previewLabels).mockResolvedValue({ fits: true, diagnostics: [], preview_token: "synthetic-preview-token" } as any);
    mockedTestFunction(api.resolveInventoryLabelSelection).mockResolvedValue({
      items: sampleAssets.map(({ id, asset_code }) => ({ id, asset_code })),
      missing_asset_ids: [],
    });
    mockedTestFunction(api.fetchInventoryLabelHistory).mockResolvedValue({ items: [], next_cursor: null });
    mockedTestFunction(api.fetchInventoryLabelSettings).mockResolvedValue({
      layout_version: "institutional-v1",
      header_mode: "LOGO_AND_NAME",
      updated_at: "2026-12-08T00:00:00.000Z",
    });
    mockedTestFunction(api.updateInventoryLabelSettings).mockImplementation(async (settings) => ({
      ...settings,
      updated_at: "2026-12-08T00:01:00.000Z",
    }));
    mockedTestFunction(api.confirmInventoryLabelPrint).mockResolvedValue(undefined);
    mockedTestFunction(api.previewLabelsPdf).mockResolvedValue(new Blob(["synthetic preview pdf"], { type: "application/pdf" }));
    mockedTestFunction(api.generateInventoryLabelPdf).mockResolvedValue({
      blob: new Blob(["synthetic pdf"], { type: "application/pdf" }),
      generationId: "synthetic-generation-id",
    });
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root.unmount());
    }
  });

  it("renders asset list table and header metrics", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });

    await flush();

    expect(container.textContent).toContain("Inventaris & Label Aset");
    expect(container.textContent).toContain("SD-IT-0001");
    expect(container.textContent).toContain("Laptop Asus Guru");
    expect(container.textContent).toContain("SD-FRN-0001");
    expect(container.textContent).toContain("Meja Guru Kayu Jati");
    expect(container.textContent).toContain("Tambah Aset");
    expect(container.textContent).toContain("Tambah Massal");
    expect(container.textContent).toContain("Cetak Label");
    expect(container.textContent).toContain("Ekspor Excel");
  });

  it("sends condition and status filters using the inventory query contract", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);

    await setSelectValue("#condition-select", "BAIK");
    await setSelectValue("#status-select", "RETIRED");

    expect(mockedTestFunction(api.fetchAssets)).toHaveBeenCalledWith(expect.objectContaining({
      condition: "BAIK",
      status: "RETIRED",
      limit: "50",
      offset: "0",
    }));
  });

  it("previews an XLSX file before committing and refreshes inventory data", async () => {
    const file = new File(["synthetic workbook"], "assets.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    mockedTestFunction(api.previewInventoryImport).mockResolvedValue({
      file_sha256: "a".repeat(64),
      total_rows: 1,
      valid_rows: 1,
      invalid_rows: 0,
      already_imported: false,
      can_commit: true,
      issues: [],
    });
    mockedTestFunction(api.commitInventoryImport).mockResolvedValue({
      created_count: 1,
      asset_codes: ["SD-IT-0003"],
      idempotent_replay: false,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Impor Excel");

    const previewButton = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau"));
    expect(previewButton?.hasAttribute("disabled")).toBe(true);
    const input = document.querySelector<HTMLInputElement>("#inventory-import-file")!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await openInventoryButton("Pratinjau");

    expect(api.previewInventoryImport).toHaveBeenCalledTimes(1);
    expect(mockedTestFunction(api.previewInventoryImport).mock.calls[0]?.[0]?.name).toBe("assets.xlsx");
    expect(document.body.textContent).toContain("1 baris · 1 valid · 0 bermasalah");
    await openInventoryButton("Impor aset");
    expect(api.commitInventoryImport).toHaveBeenCalledTimes(1);
    expect(mockedTestFunction(api.commitInventoryImport).mock.calls[0]?.[0]?.name).toBe("assets.xlsx");
    expect(mockedTestFunction(api.commitInventoryImport).mock.calls[0]?.[1]).toBe("a".repeat(64));
    expect(document.body.textContent).toContain("1 aset berhasil diimpor.");
  });

  it("opens single asset registration modal when clicking Tambah Aset", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });

    await flush();

    const addBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Tambah Aset"),
    );
    expect(addBtn).toBeDefined();

    await act(async () => {
      addBtn?.click();
    });

    await flush();

    expect(document.body.textContent).toContain("Tambah Aset Baru");
    const unit = document.querySelector<HTMLSelectElement>("#reg-unit")!;
    const funding = document.querySelector<HTMLSelectElement>("#reg-fund")!;
    expect(unit.value).toBe("");
    expect(unit.required).toBe(true);
    expect(unit.options[0]?.textContent).toBe("Pilih unit sekolah");
    expect(unit.validity.valueMissing).toBe(true);
    expect(Array.from(funding.options).map((option) => option.textContent)).toContain("BOSP REGULER");
    expect(Array.from(funding.options).map((option) => option.textContent)).toContain("BOSP KINERJA");
    for (const id of ["reg-unit", "reg-cat", "reg-fund", "reg-year", "reg-price"]) {
      expect(document.querySelector(`label[for="${id}"]`)?.closest(".min-h-6")).not.toBeNull();
    }
    const date = document.querySelector("#reg-date");
    expect(date?.closest(".overflow-y-auto")).not.toBeNull();
    expect(document.querySelector('button[type="submit"]')?.textContent).toBe("Simpan Aset");
    await act(async () => {
      unit.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(document.body.textContent).toContain("Pilih unit sekolah.");
    expect(api.createAsset).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Nomor kode aset unik akan otomatis dialokasikan");
    expect((document.querySelector("#reg-cat option[value='CUS']") as HTMLOptionElement)?.textContent).toBe("Peralatan Khusus");
  });

  it("keeps the selector in loading until a delayed lookup selects its sole active unit", async () => {
    let resolveUnits!: (units: typeof mockSchoolUnits) => void;
    mockedTestFunction(api.fetchInventorySchoolUnits).mockReturnValueOnce(new Promise((resolve) => { resolveUnits = resolve; }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Tambah Aset");

    expect(document.body.textContent).toContain("Memuat unit sekolah...");
    expect(document.querySelector("#reg-unit")).toBeNull();

    await act(async () => resolveUnits([mockSchoolUnits[0]!]));
    await flush();
    const unit = document.querySelector<HTMLSelectElement>("#reg-unit")!;
    expect(unit.value).toBe("1");
    expect(Array.from(unit.options).map((option) => option.value)).toEqual(["", "1"]);
  });

  it("shows an explicit lookup error and retries successfully", async () => {
    mockedTestFunction(api.fetchInventorySchoolUnits)
      .mockRejectedValueOnce(new Error("synthetic lookup failure"))
      .mockResolvedValueOnce(mockSchoolUnits);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Tambah Aset");

    expect(document.body.textContent).toContain("Gagal memuat unit sekolah.");
    expect(document.querySelector("#reg-unit")).toBeNull();
    await openInventoryButton("Coba lagi");
    expect(document.querySelector<HTMLSelectElement>("#reg-unit")?.value).toBe("");
    expect(Array.from(document.querySelectorAll("#reg-unit option")).map((option) => option.getAttribute("value"))).toEqual(["", "1", "2"]);
    expect(api.fetchInventorySchoolUnits).toHaveBeenCalledTimes(2);
  });

  it("explains that no active school units exist and links managers to Staff management", async () => {
    mockedTestFunction(api.fetchInventorySchoolUnits).mockResolvedValue([]);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Tambah Aset");

    expect(document.body.textContent).toContain("Belum ada unit sekolah aktif.");
    expect(document.querySelector("#reg-unit")).toBeNull();
    expect(document.body.querySelector('a[href="/staff"]')?.textContent).toContain("Kelola unit sekolah");
  });

  it("does not expose Staff management to an Inventory-only user", async () => {
    mockedTestFunction(api.fetchInventorySchoolUnits).mockResolvedValue([]);
    mockAuthValue.can = (capability: string) => capability === "view_inventory" || capability === "manage_inventory";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Tambah Aset");

    expect(document.body.textContent).toContain("Belum ada unit sekolah aktif.");
    expect(document.body.querySelector('a[href="/staff"]')).toBeNull();
  });

  it("submits only selected active units for single and batch registration and preserves a valid selection", async () => {
    mockedTestFunction(api.fetchInventorySchoolUnits).mockResolvedValue([
      ...mockSchoolUnits,
      { id: 4, name: "TK Edelweiss", status: "ACTIVE" as const, version: 1, created_at: "", updated_at: "" },
    ]);
    mockedTestFunction(api.createAsset).mockResolvedValue(sampleAssets[0]!);
    mockedTestFunction(api.batchCreateAssets).mockResolvedValue({ created_count: 1, items: [sampleAssets[0]!] } as never);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Tambah Aset");

    const singleUnit = document.querySelector<HTMLSelectElement>("#reg-unit")!;
    expect(singleUnit.value).toBe("");
    expect(Array.from(singleUnit.options).map((option) => option.value)).toEqual(["", "1", "2", "4"]);
    await setSelectValue("#reg-unit", "2");
    await act(async () => {
      queryClient.setQueryData(queryKeys.inventory.schoolUnits(), [
        ...mockSchoolUnits,
        { id: 4, name: "TK Edelweiss", status: "ACTIVE" as const, version: 1, created_at: "", updated_at: "" },
      ]);
    });
    await flush();
    expect(document.querySelector<HTMLSelectElement>("#reg-unit")?.value).toBe("2");
    await setInputValue("#reg-name", "Synthetic single registration");
    await act(async () => document.querySelector("#reg-unit")?.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
    expect(mockedTestFunction(api.createAsset).mock.calls[0]?.[0]).toMatchObject({ school_unit_id: 2, item_name: "Synthetic single registration" });

    await openInventoryButton("Tambah Massal");
    const batchUnit = document.querySelector<HTMLSelectElement>("#batch-unit")!;
    expect(batchUnit.value).toBe("");
    expect(Array.from(batchUnit.options).map((option) => option.value)).toEqual(["", "1", "2", "4"]);
    const batchForm = batchUnit.closest("form")!;
    await setInputValue("#batch-name", "Synthetic batch registration");
    await act(async () => batchForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
    expect(document.body.textContent).toContain("Pilih unit sekolah aktif.");
    expect(api.batchCreateAssets).not.toHaveBeenCalled();

    await setSelectValue("#batch-unit", "4");
    await act(async () => batchForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
    expect(mockedTestFunction(api.batchCreateAssets).mock.calls[0]?.[0]).toMatchObject({ school_unit_id: 4, item_name: "Synthetic batch registration" });
  });

  it("opens master management without losing the registration draft", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });
    await flush();

    await act(async () => {
      Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Tambah Aset"))?.click();
    });
    await flush();

    const itemName = document.querySelector("#reg-name") as HTMLInputElement;
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      valueSetter?.call(itemName, "Draft laptop");
      itemName.dispatchEvent(new Event("input", { bubbles: true }));
    });

    for (const label of ["Kelola kategori aset", "Kelola sumber dana"]) {
      await act(async () => {
        document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click();
      });
      await flush();
      expect(document.body.textContent).toContain("Kelola Data Inventaris");
      expect(document.body.textContent).toContain("Kategori Aset");
      expect(document.body.textContent).toContain("Sumber Dana");
      expect(document.activeElement?.id).not.toBe("new-category-code");

      await act(async () => {
        Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Tutup")?.click();
      });
      await flush();
      expect(document.body.textContent).not.toContain("Kelola Data Inventaris");
    }
    expect((document.querySelector("#reg-name") as HTMLInputElement)?.value).toBe("Draft laptop");
  });

  it("keeps master names readable and preserves save, reorder, toggle and delete controls", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });
    await flush();
    await act(async () => {
      Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Tambah Aset"))?.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[aria-label="Kelola kategori aset"]')?.click();
    });
    await flush();

    const input = document.querySelector<HTMLInputElement>('input[aria-label="Nama kategori CUS"]')!;
    const funding = document.querySelector<HTMLInputElement>('input[aria-label="Nama sumber dana BOS"]')!;
    for (const field of [input, funding]) {
      expect(field.classList.contains("flex-1")).toBe(true);
      expect(field.classList.contains("min-w-0")).toBe(true);
    }
    const button = (row: Element, label: string) => Array.from(row.querySelectorAll("button")).find(
      (node) => (node.getAttribute("aria-label") ?? node.textContent?.trim()) === label,
    )!;
    const card = input.parentElement!.parentElement!;
    expect(button(input.parentElement!, "Simpan").disabled).toBe(true);
    expect(button(card, "Turunkan Peralatan Khusus").disabled).toBe(true);
    expect(button(document.body, "Naikkan Peralatan TI / Komputer").disabled).toBe(true);
    expect(button(funding.parentElement!.parentElement!, "Hapus").disabled).toBe(true);

    const inactive = { ...mockMasterData.categories[2]!, is_active: false };
    mockedTestFunction(api.updateAssetCategory).mockResolvedValue(inactive);
    mockedTestFunction(api.reorderAssetCategories).mockResolvedValue(undefined);
    mockedTestFunction(api.deleteAssetCategory).mockResolvedValue(undefined);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Nama baru");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button(input.parentElement!, "Simpan").disabled).toBe(false);
    await act(async () => { button(input.parentElement!, "Simpan").click(); });
    await flush();
    expect(api.updateAssetCategory).toHaveBeenCalledWith("CUS", { name: "Nama baru" });
    await act(async () => { button(card, "Naikkan Peralatan Khusus").click(); });
    await flush();
    expect(mockedTestFunction(api.reorderAssetCategories).mock.calls[0]?.[0]).toEqual({ codes: ["IT", "CUS", "FRN"] });

    mockedTestFunction(api.fetchInventoryMasterData).mockResolvedValue({
      ...mockMasterData, categories: [...mockMasterData.categories.slice(0, 2), inactive],
    });
    await act(async () => { button(card, "Nonaktifkan").click(); });
    await flush();
    expect(api.updateAssetCategory).toHaveBeenCalledWith("CUS", { is_active: false });
    expect(card.textContent).toContain("Nonaktif");
    await act(async () => { button(card, "Aktifkan").click(); });
    await flush();
    expect(api.updateAssetCategory).toHaveBeenCalledWith("CUS", { is_active: true });
    await act(async () => { button(card, "Hapus").click(); });
    await flush();
    expect(mockedTestFunction(api.deleteAssetCategory).mock.calls[0]?.[0]).toBe("CUS");
  });

  it("refreshes active dropdown options after creating a master entry", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });
    await flush();

    await act(async () => {
      Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Tambah Aset"))?.click();
    });
    await flush();
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Kelola")?.click();
    });
    await flush();

    const newEntry = { code: "NEW", name: "Peralatan Baru", is_active: true, sort_order: 3, can_delete: true };
    mockedTestFunction(api.createAssetCategory).mockResolvedValue(newEntry);
    mockedTestFunction(api.fetchInventoryMasterData).mockResolvedValueOnce({
      ...mockMasterData,
      categories: [...mockMasterData.categories, newEntry],
    });
    const setValue = (input: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => {
      setValue(document.querySelector("[aria-label='Kode kategori baru']") as HTMLInputElement, "new");
      setValue(document.querySelector("[aria-label='Nama kategori baru']") as HTMLInputElement, "Peralatan Baru");
    });
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Tambah")?.click();
    });
    await flush();
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Tutup")?.click();
    });
    await flush();

    expect((document.querySelector("#reg-cat option[value='NEW']") as HTMLOptionElement)?.textContent).toBe("Peralatan Baru");
  });

  it("opens batch asset registration modal when clicking Tambah Massal", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });

    await flush();

    const batchBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Tambah Massal"),
    );
    expect(batchBtn).toBeDefined();

    await act(async () => {
      batchBtn?.click();
    });

    await flush();

    expect(document.body.textContent).toContain("Pendaftaran Aset Massal (Batch)");
    expect(document.body.textContent).toContain("Jumlah Unit (1-100)");
  });

  it("opens label printing modal and displays templates and sticker slots", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });

    await flush();

    const printBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Cetak Label"),
    );
    expect(printBtn).toBeDefined();

    await act(async () => {
      printBtn?.click();
    });

    await flush();

    expect(document.body.textContent).toContain("Cetak Label Stiker Presisi");
    expect(document.body.textContent).toContain("Lembar Stiker Pabrikan");
    expect(document.body.textContent).toContain("Kertas Standar");
    expect(document.body.textContent).toContain("Labelindo No. 103");
    expect(document.body.textContent).toContain("Labelindo No. 107");
    expect(document.body.textContent).toContain("A4 Standar");
    expect(document.body.textContent).toContain("A4 Kompak");
    expect(document.body.textContent).toContain("Posisi Awal Stiker");
    expect(document.body.textContent).toContain("Kalibrasi Margin Printer");
    expect(document.body.textContent).toContain("Lembar Kalibrasi PDF");
    expect(document.body.textContent).toContain("Header institusi");
    expect(document.body.textContent).toContain("Legacy (institutional-v1)");
    expect(document.querySelector<HTMLElement>('[aria-label="Riwayat pembuatan label PDF"]')?.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('[aria-label="Kalibrasi Margin Printer (+X kanan, +Y atas)"]')?.hidden).toBe(true);

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Riwayat")?.click();
    });
    await flush();
    expect(document.querySelector<HTMLElement>('[aria-label="Riwayat pembuatan label PDF"]')?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('[aria-label="Kalibrasi Margin Printer (+X kanan, +Y atas)"]')?.hidden).toBe(true);
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Kalibrasi")?.click();
    });
    await flush();
    expect(document.querySelector<HTMLElement>('[aria-label="Kalibrasi Margin Printer (+X kanan, +Y atas)"]')?.hidden).toBe(false);
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Cetak label")?.click();
    });
    await flush();

    await setSelectValue("#inventory-label-layout-version", "institutional-v2");
    await setSelectValue("#inventory-label-header-mode", "NAME_ONLY");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Simpan header label"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.updateInventoryLabelSettings).mock.calls[0]?.[0]).toEqual({
      layout_version: "institutional-v2",
      header_mode: "NAME_ONLY",
    });
    expect(document.querySelector<HTMLSelectElement>("#inventory-label-layout-version")?.value).toBe("institutional-v2");
    expect(document.querySelector<HTMLSelectElement>("#inventory-label-header-mode")?.value).toBe("NAME_ONLY");

    // Switch to A4 Standar and verify cutting guides option appears and slot count updates to 24
    const a4Btn = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("A4 Standar"),
    );
    expect(a4Btn).toBeDefined();
    await act(async () => {
      a4Btn?.click();
    });
    await flush();

    expect(document.body.textContent).toContain("Kapasitas: 24/lembar");
    expect(document.body.textContent).toContain("Tampilkan Garis Bantu Potong");
  });

  it("keeps selected rows, current page, and all filtered results as separate scopes", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    const firstRow = document.querySelector<HTMLInputElement>('input[aria-label="Pilih aset SD-IT-0001"]')!;
    await act(async () => firstRow.click());
    await flush();
    await openInventoryButton("Cetak Label");

    expect(mockedTestFunction(api.resolveInventoryLabelSelection).mock.calls[0]?.[0]).toEqual({
      scope: "IDS",
      asset_ids: ["ast_1"],
    });
    expect(document.body.textContent).toContain("Baris dipilih (1)");
    expect(document.body.textContent).toContain("Halaman ini (2)");

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Halaman ini"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.resolveInventoryLabelSelection).mock.calls.at(-1)?.[0]).toEqual({
      scope: "IDS",
      asset_ids: ["ast_1", "ast_2"],
    });

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Semua hasil filter aktif"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.resolveInventoryLabelSelection).mock.calls.at(-1)?.[0]).toEqual({
      scope: "FILTERS",
      filters: { status: "ACTIVE" },
    });
  });

  it("re-resolves the active filtered scope when filters change while printing is closed", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Semua hasil filter aktif"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.resolveInventoryLabelSelection).mock.calls.at(-1)?.[0]).toEqual({
      scope: "FILTERS",
      filters: { status: "ACTIVE" },
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]')?.click();
    });
    await setInputValue("#search-input", "Laptop");
    await flush();
    await openInventoryButton("Cetak Label");
    await flush();

    expect(mockedTestFunction(api.resolveInventoryLabelSelection).mock.calls.at(-1)?.[0]).toEqual({
      scope: "FILTERS",
      filters: { search: "Laptop", status: "ACTIVE" },
    });
  });

  it("previews and generates each server-bounded batch with its own exact asset manifest and token", async () => {
    const items = Array.from({ length: 301 }, (_, index) => ({ id: `batch-asset-${index}`, asset_code: `BATCH-${index}` }));
    mockedTestFunction(api.resolveInventoryLabelSelection).mockResolvedValueOnce({ items, missing_asset_ids: [] });
    mockedTestFunction(api.previewLabels).mockImplementation(async (body) => ({
      fits: true,
      diagnostics: [],
      preview_token: `token-${body.asset_ids[0]}`,
    } as any));
    const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:batch-preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");
    await flush();
    expect(document.body.textContent).toContain("Batch 1: 300 label");
    expect(document.body.textContent).toContain("Batch 2: 1 label");

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.previewLabels).mock.calls[0]?.[0].asset_ids).toHaveLength(300);
    expect(mockedTestFunction(api.previewLabelsPdf).mock.calls[0]?.[0]).toMatchObject({
      asset_ids: items.slice(0, 300).map(({ id }) => id),
      starting_index: 0,
      preview_token: "token-batch-asset-0",
    });

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.generateInventoryLabelPdf).mock.calls[0]?.[0]).toMatchObject({
      asset_ids: items.slice(0, 300).map(({ id }) => id),
      preview_token: "token-batch-asset-0",
    });
    expect(document.body.textContent).toContain("Batch 2/2");

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 2"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.previewLabels).mock.calls[1]?.[0]).toMatchObject({
      asset_ids: ["batch-asset-300"],
      starting_index: 0,
    });
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 2"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.generateInventoryLabelPdf).mock.calls[1]?.[0]).toMatchObject({
      asset_ids: ["batch-asset-300"],
      preview_token: "token-batch-asset-300",
    });
    expect(document.body.textContent).toContain("301 label selesai dibuat dalam 2 batch");
    expect(createObjectUrl).toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("requires an explicit smaller replan after a generation resource-limit response", async () => {
    const items = Array.from({ length: 200 }, (_, index) => ({ id: `limited-asset-${index}`, asset_code: `LIMIT-${index}` }));
    mockedTestFunction(api.resolveInventoryLabelSelection).mockResolvedValueOnce({ items, missing_asset_ids: [] });
    mockedTestFunction(api.previewLabels).mockImplementation(async (body) => ({
      fits: true,
      diagnostics: [],
      preview_token: `token-${body.asset_ids[0]}`,
    } as any));
    mockedTestFunction(api.generateInventoryLabelPdf)
      .mockRejectedValueOnce(new ApiError("Synthetic PDF resource limit.", { status: 413 }))
      .mockResolvedValueOnce({
        blob: new Blob(["synthetic smaller PDF"], { type: "application/pdf" }),
        generationId: "synthetic-smaller-generation-id",
      });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:limited-preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");
    await flush();

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.click();
    });
    await flush();

    expect(document.body.textContent).toContain("Gagal; belum tercatat");
    expect(document.body.textContent).not.toContain("Belum pasti; periksa riwayat");
    const replan = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Bagi batch lebih kecil"));
    expect(replan).toBeDefined();
    await act(async () => replan?.click());
    await flush();
    expect(document.body.textContent).toContain("Batch 1: 100 label");
    expect(document.body.textContent).toContain("Batch 2: 100 label");

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.previewLabels).mock.calls[1]?.[0].asset_ids).toEqual(items.slice(0, 100).map(({ id }) => id));
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.generateInventoryLabelPdf).mock.calls[1]?.[0]).toMatchObject({
      asset_ids: items.slice(0, 100).map(({ id }) => id),
      starting_index: 0,
      preview_token: "token-limited-asset-0",
    });
    vi.restoreAllMocks();
  });

  it("holds a lost generation response as uncertain until history is checked and retry risk is acknowledged", async () => {
    mockedTestFunction(api.generateInventoryLabelPdf).mockRejectedValueOnce(new Error("network disconnected after request"));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:uncertain-preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.click();
    });
    await flush();
    expect(document.body.textContent).toContain("Batch 1: 2 label · 1 lembar · mulai slot #1 · Belum pasti; periksa riwayat");
    expect(document.body.textContent).toContain("Respons akhir tidak memastikan");

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Periksa riwayat batch"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.fetchInventoryLabelHistory)).toHaveBeenCalled();
    expect(document.body.textContent).toContain("percobaan ulang dapat menghasilkan duplikasi");

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Izinkan percobaan ulang berisiko"))?.click();
    });
    await flush();
    expect(document.body.textContent).toContain("Pratinjau batch 1");
    expect(document.body.textContent).toContain("Percobaan ulang diizinkan dengan risiko duplikasi");
    vi.restoreAllMocks();
  });

  it("shows preflight fit diagnostics and does not request a PDF for unfit content", async () => {
    mockedTestFunction(api.previewLabels).mockResolvedValueOnce({
      fits: false,
      diagnostics: [{
        asset_id: "ast_1",
        asset_code: "SD-IT-0001",
        field: "item_name",
        template_id: "107",
        template_name: "Labelindo No. 107",
        code: "TEXT_DOES_NOT_FIT",
        message: "Nama aset SD-IT-0001 tidak muat pada Labelindo No. 107. Gunakan Labelindo No. 103.",
        recommended_template_id: "103",
      }],
    } as any);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={mockAuthValue}>
            <InventoryManagement />
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
    });
    await flush();

    await act(async () => {
      Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Cetak Label"))?.click();
    });
    await flush();
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();

    expect(document.body.textContent).toContain("Perbaiki isi label yang belum muat");
    expect(document.body.textContent).toContain("SD-IT-0001");
    expect(document.body.textContent).toContain("Gunakan Labelindo No. 103");
    expect(mockedTestFunction(api.previewLabelsPdf)).not.toHaveBeenCalled();
    expect(mockedTestFunction(api.generateInventoryLabelPdf)).not.toHaveBeenCalled();
  });

  it("blocks PDF generation when preflight reports a stale selected asset", async () => {
    mockedTestFunction(api.previewLabels).mockResolvedValueOnce({
      fits: false,
      diagnostics: [],
      missing_asset_ids: ["deleted-asset-id"],
    } as any);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();

    expect(document.body.textContent).toContain("Muat ulang daftar aset dan pilih kembali");
    expect(document.body.textContent).toContain("ID aset deleted-asset-id tidak ditemukan");
    expect(mockedTestFunction(api.previewLabelsPdf)).not.toHaveBeenCalled();
    expect(mockedTestFunction(api.generateInventoryLabelPdf)).not.toHaveBeenCalled();
  });

  it("invalidates and releases the PDF preview when an output setting changes", async () => {
    const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:inventory-label-preview");
    const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();

    expect(document.querySelector<HTMLIFrameElement>('iframe[title="Pratinjau visual PDF label"]')?.src)
      .toContain("blob:inventory-label-preview");
    const monochrome = document.querySelector<HTMLInputElement>("#mono-chk")!;
    await act(async () => monochrome.click());
    await flush();

    expect(document.querySelector('iframe[title="Pratinjau visual PDF label"]')).toBeNull();
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:inventory-label-preview");
    expect(Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.disabled)
      .toBe(true);
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("requires a new visual preview after server-side snapshot invalidation", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:stale-label-preview");
    const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    mockedTestFunction(api.generateInventoryLabelPdf).mockRejectedValueOnce(new ApiError("stale", {
      status: 409,
      data: { code: "LABEL_PREVIEW_STALE", detail: "Label inputs changed after preview." },
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.click();
    });
    await flush();

    expect(document.body.textContent).toContain("Data label berubah setelah pratinjau");
    expect(document.querySelector('iframe[title="Pratinjau visual PDF label"]')).toBeNull();
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:stale-label-preview");
    expect(mockedTestFunction(api.generateInventoryLabelPdf)).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("shows PDF preview retrieval failures without enabling final download", async () => {
    mockedTestFunction(api.previewLabelsPdf).mockRejectedValueOnce(new Error("synthetic preview retrieval failure"));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();

    expect(document.body.textContent).toContain("synthetic preview retrieval failure");
    expect(document.querySelector('iframe[title="Pratinjau visual PDF label"]')).toBeNull();
    expect(Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.disabled)
      .toBe(true);
    expect(mockedTestFunction(api.generateInventoryLabelPdf)).not.toHaveBeenCalled();
  });

  it("separates PDF generation from physical confirmation and submits replacements against existing assets", async () => {
    const history: InventoryLabelHistoryResponseDto = {
      items: [{
        id: "generation-1",
        actor_id: "admin",
        actor_role: "admin",
        generated_at: "2026-12-04T08:00:00.000Z",
        template_id: "103",
        layout_version: "institutional-v1",
        generation_kind: "ORIGINAL",
        replacement_of_id: null,
        replacement_reason: null,
        asset_manifest: [
          { id: "ast_1", asset_code: "SD-IT-0001" },
          { id: "ast_1", asset_code: "SD-IT-0001" },
        ],
        starting_index: 0,
        page_count: 1,
        monochrome: false,
        cutting_guides: false,
        offset_x_mm: 0,
        offset_y_mm: 0,
        output_bytes: 1200,
        output_sha256: "a".repeat(64),
        physical_print_confirmed_at: null,
        physical_print_confirmed_by: null,
      }],
      next_cursor: "older-cursor",
    };
    const olderEntry = { ...history.items[0]!, id: "generation-older", actor_id: "older-admin" };
    mockedTestFunction(api.fetchInventoryLabelHistory).mockImplementation(async (cursor) => cursor
      ? { items: [olderEntry], next_cursor: null }
      : history);
    mockedTestFunction(api.confirmInventoryLabelPrint).mockRejectedValueOnce(new Error("synthetic audit persistence failure"));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:synthetic-label");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");

    expect(document.body.textContent).toContain("Belum dikonfirmasi sebagai cetak fisik");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Muat riwayat lebih lama"))?.click();
    });
    await flush();
    expect(document.body.textContent).toContain("older-admin");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Konfirmasi cetak fisik"))?.click();
    });
    await flush();
    expect(mockedTestFunction(api.confirmInventoryLabelPrint).mock.calls[0]?.[0]).toBe("generation-1");
    expect(document.body.textContent).toContain("Konfirmasi cetak fisik tidak dapat disimpan");
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Konfirmasi cetak fisik"))?.click();
    });
    await flush();

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).filter((button) => button.textContent?.includes("Buat label pengganti")).at(-1)?.click();
    });
    await flush();
    expect(document.body.textContent).toContain("Label pengganti");
    const secondReplacementAsset = document.querySelector<HTMLInputElement>("#inventory-label-replacement-asset-1")!;
    expect(secondReplacementAsset.checked).toBe(true);
    await act(async () => {
      secondReplacementAsset.click();
    });
    await flush();
    expect(secondReplacementAsset.checked).toBe(false);

    const reason = document.querySelector<HTMLTextAreaElement>("#inventory-label-replacement-reason")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "Label rusak saat pemasangan");
      reason.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();
    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Pratinjau batch 1"))?.click();
    });
    await flush();

    expect(mockedTestFunction(api.previewLabelsPdf)).toHaveBeenLastCalledWith(expect.objectContaining({
      asset_ids: ["ast_1"],
      preview_token: "synthetic-preview-token",
    }));
    expect(mockedTestFunction(api.generateInventoryLabelPdf)).not.toHaveBeenCalled();

    await act(async () => {
      Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Buat & unduh batch 1"))?.click();
    });
    await flush();

    expect(mockedTestFunction(api.previewLabels)).toHaveBeenLastCalledWith(expect.objectContaining({ asset_ids: ["ast_1"] }));
    expect(mockedTestFunction(api.generateInventoryLabelPdf)).toHaveBeenLastCalledWith(expect.objectContaining({
      asset_ids: ["ast_1"],
      replacement: { generation_id: "generation-older", reason: "Label rusak saat pemasangan" },
      preview_token: "synthetic-preview-token",
    }));
  });

  it("keeps label history accessible when no assets match the current filter", async () => {
    mockedTestFunction(api.fetchAssets).mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await renderInventory(container, root);
    await openInventoryButton("Cetak Label");

    expect(document.body.textContent).toContain("Riwayat PDF label");
    expect(document.body.textContent).toContain("Belum ada PDF label yang dibuat.");
    expect(mockedTestFunction(api.generateInventoryLabelPdf)).not.toHaveBeenCalled();
  });
});
