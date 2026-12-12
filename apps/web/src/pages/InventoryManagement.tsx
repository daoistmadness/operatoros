import { useState, useMemo, useEffect } from "react";
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Layers,
  Printer,
  Search,
  Edit2,
  Trash2,
  FileSpreadsheet,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import {
  DEFAULT_LABEL_TEMPLATE_ID,
  getLabelTemplate,
  getRegisteredLabelTemplates,
  paginateLabelItems,
  type AssetDtoType,
  type AssetCategoryDto,
  type AssetQueryDto,
  type FundingSourceDto,
  type AssetConditionDto,
  type CreateAssetRequestDto,
  type BatchCreateAssetRequestDto,
  type UpdateAssetRequestDto,
  type ResolvedLabelTemplate,
  type InventoryMasterEntryDto,
  type InventorySchoolUnitDto,
  type LabelFitDiagnosticDto,
  type InventoryLabelHistoryEntryDto,
  type InventoryLabelSettingsResponseDto,
  type InventoryLabelSettingsUpdateRequestDto,
  type InventoryLabelSelectionFiltersDto,
  type InventoryLabelSelectionRequestDto,
} from "@operatoros/contracts/inventory";
import { AppLink } from "../components/AppLink";
import { PageHeader } from "../components/common/page-header";
import { EmptyState, ErrorState, LoadingState } from "../components/common/state-message";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { queryKeys } from "../lib/query/queryKeys";
import { getPageApiError, isApiError } from "../lib/api/errors";
import {
  fetchAssets,
  fetchInventorySchoolUnits,
  fetchInventorySummary,
  createAsset,
  batchCreateAssets,
  updateAsset,
  retireAsset,
  downloadInventoryXlsx,
  downloadInventoryImportTemplate,
  previewInventoryImport,
  commitInventoryImport,
  previewLabels,
  previewLabelsPdf,
  fetchInventoryLabelHistory,
  confirmInventoryLabelPrint,
  downloadCalibrationPdf,
  fetchInventoryLabelSettings,
  updateInventoryLabelSettings,
  resolveInventoryLabelSelection,
  generateInventoryLabelPdf,
  type InventorySummaryQuery,
  fetchInventoryMasterData,
} from "../api/inventory";
import { useAuth } from "../context/AuthContext";
import { InventoryMasterDataDialog } from "../components/inventory/InventoryMasterDataDialog";
import { saveBlob } from "../lib/download";
import {
  createInventoryLabelBatchPlan,
  splitInventoryLabelBatch,
  InventoryLabelBatchPlanError,
  type InventoryLabelManifestItem,
  type InventoryLabelBatch,
} from "../lib/inventory/label-batching";

const CONDITIONS: { value: AssetConditionDto; label: string; variant: "success" | "warning" | "danger" }[] = [
  { value: "BAIK", label: "Baik", variant: "success" },
  { value: "RUSAK_RINGAN", label: "Rusak Ringan", variant: "warning" },
  { value: "RUSAK_BERAT", label: "Rusak Berat", variant: "danger" },
];

function formatRupiah(amount: number | null): string {
  if (amount == null) return "-";
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(amount);
}

function useActiveSchoolUnitSelection(schoolUnits: InventorySchoolUnitDto[], ready: boolean) {
  const activeUnits = useMemo(() => schoolUnits.filter((unit) => unit.status === "ACTIVE"), [schoolUnits]);
  const [selectedUnitId, setSelectedUnitId] = useState<number | "">("");

  useEffect(() => {
    if (!ready) return;
    setSelectedUnitId((current) => {
      if (current !== "" && activeUnits.some((unit) => unit.id === current)) return current;
      return activeUnits.length === 1 ? activeUnits[0]!.id : "";
    });
  }, [activeUnits, ready]);

  return {
    activeUnits,
    selectedUnitId,
    setSelectedUnitId,
    hasValidSelection: selectedUnitId !== "" && activeUnits.some((unit) => unit.id === selectedUnitId),
  };
}

function SchoolUnitSelector({
  id,
  activeUnits,
  selectedUnitId,
  onChange,
  loading,
  error,
  ready,
  onRetry,
  canManageSchoolUnits,
}: {
  id: string;
  activeUnits: InventorySchoolUnitDto[];
  selectedUnitId: number | "";
  onChange: (value: string) => void;
  loading: boolean;
  error: boolean;
  ready: boolean;
  onRetry: () => void;
  canManageSchoolUnits: boolean;
}) {
  return (
    <div>
      <Label htmlFor={id} className="flex min-h-6 items-center justify-between">Unit Sekolah *</Label>
      {loading ? (
        <p className="mt-1 text-sm text-muted-foreground" role="status">Memuat unit sekolah...</p>
      ) : error ? (
        <div className="mt-1 flex flex-wrap items-center gap-2" role="alert">
          <p className="text-sm text-destructive">Gagal memuat unit sekolah.</p>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>Coba lagi</Button>
        </div>
      ) : activeUnits.length === 0 ? (
        <div className="mt-1 space-y-1" role="status">
          <p className="text-sm text-muted-foreground">Belum ada unit sekolah aktif.</p>
          {canManageSchoolUnits && <AppLink className="inline-flex text-sm font-medium text-primary underline-offset-4 hover:underline" to="/staff">Kelola unit sekolah</AppLink>}
        </div>
      ) : (
        <select
          id={id}
          aria-label="Pilih Unit Sekolah"
          className="mt-1 flex h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
          value={selectedUnitId}
          required
          disabled={!ready}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="" disabled>Pilih unit sekolah</option>
          {activeUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
        </select>
      )}
    </div>
  );
}

export default function InventoryManagement() {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canManage = can("manage_inventory");
  const canManageSchoolUnits = can("view_staff") && can("manage_staff");
  const canExport = can("export_inventory");

  // Filter state
  const [search, setSearch] = useState("");
  const [selectedUnit, setSelectedUnit] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [selectedFunding, setSelectedFunding] = useState<string>("");
  const [selectedCondition, setSelectedCondition] = useState<NonNullable<AssetQueryDto["condition"]> | "">("");
  const [selectedStatus, setSelectedStatus] = useState<NonNullable<AssetQueryDto["status"]> | "">("ACTIVE");
  const [budgetYear, setBudgetYear] = useState<string>("");
  const [page, setPage] = useState(0);
  const pageSize = 50;

  // Selection for batch operations / label printing
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set());

  // Modal states
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<AssetDtoType | null>(null);
  const [retiringAsset, setRetiringAsset] = useState<AssetDtoType | null>(null);
  const [isLabelModalOpen, setIsLabelModalOpen] = useState(false);
  const [hasOpenedLabelModal, setHasOpenedLabelModal] = useState(false);
  const [isMasterDataOpen, setIsMasterDataOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);

  // School units query
  const schoolUnitsQuery = useQuery({
    queryKey: queryKeys.inventory.schoolUnits(),
    queryFn: fetchInventorySchoolUnits,
  });
  const schoolUnitsLoading = schoolUnitsQuery.isPending || schoolUnitsQuery.isFetching;
  const schoolUnitsReady = schoolUnitsQuery.isSuccess && !schoolUnitsQuery.isFetching;

  const masterDataQuery = useQuery({
    queryKey: queryKeys.inventory.masterData(),
    queryFn: fetchInventoryMasterData,
  });
  const categories = masterDataQuery.data?.categories ?? [];
  const fundingSources = masterDataQuery.data?.funding_sources ?? [];

  const queryParams = useMemo<AssetQueryDto>(() => {
    const p: AssetQueryDto = {
      limit: String(pageSize),
      offset: String(page * pageSize),
    };
    if (search.trim()) p.search = search.trim();
    if (selectedUnit) p.school_unit_id = selectedUnit;
    if (selectedCategory) p.category = selectedCategory;
    if (selectedFunding) p.funding_source = selectedFunding;
    if (selectedCondition) p.condition = selectedCondition;
    if (selectedStatus) p.status = selectedStatus;
    if (budgetYear) p.budget_year = budgetYear;
    return p;
  }, [search, selectedUnit, selectedCategory, selectedFunding, selectedCondition, selectedStatus, budgetYear, page]);

  const labelSelectionFilters = useMemo<InventoryLabelSelectionFiltersDto>(() => {
    const { limit: _limit, offset: _offset, ...filters } = queryParams;
    return filters;
  }, [queryParams]);

  const summaryParams = useMemo<InventorySummaryQuery>(() => {
    const p: InventorySummaryQuery = {};
    if (selectedUnit) p.school_unit_id = selectedUnit;
    if (selectedFunding) p.funding_source = selectedFunding;
    if (budgetYear) p.budget_year = budgetYear;
    return p;
  }, [selectedUnit, selectedFunding, budgetYear]);

  const assetsQuery = useQuery({
    queryKey: queryKeys.inventory.list(queryParams),
    queryFn: () => fetchAssets(queryParams),
  });

  const summaryQuery = useQuery({
    queryKey: queryKeys.inventory.summary(summaryParams),
    queryFn: () => fetchInventorySummary(summaryParams),
  });

  const assets = assetsQuery.data?.items ?? [];
  const totalAssets = assetsQuery.data?.total ?? 0;
  const totalPages = Math.ceil(totalAssets / pageSize);
  const summary = summaryQuery.data;

  const templateMutation = useMutation({
    mutationFn: downloadInventoryImportTemplate,
    onSuccess: (blob) => saveBlob(blob, "template-impor-aset-operatoros.xlsx"),
  });
  const importPreviewMutation = useMutation({ mutationFn: previewInventoryImport });
  const importCommitMutation = useMutation({
    mutationFn: ({ file, fileSha256 }: { file: File; fileSha256: string }) => commitInventoryImport(file, fileSha256),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all }),
  });

  const closeImportDialog = () => {
    setIsImportOpen(false);
    setImportFile(null);
    templateMutation.reset();
    importPreviewMutation.reset();
    importCommitMutation.reset();
  };

  const toggleSelectAll = () => {
    if (selectedAssetIds.size === assets.length && assets.length > 0) {
      setSelectedAssetIds(new Set());
    } else {
      setSelectedAssetIds(new Set(assets.map((a) => a.id)));
    }
  };

  const toggleSelectAsset = (id: string) => {
    const next = new Set(selectedAssetIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedAssetIds(next);
  };

  const handleExportXlsx = async () => {
    try {
      const blob = await downloadInventoryXlsx(queryParams);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `inventaris-aset-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert("Gagal mengunduh file Excel: " + (err instanceof Error ? err.message : "Kesalahan sistem"));
    }
  };

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Inventaris & Label Aset"
        description="Buku inventaris aset sekolah untuk pengadaan dana BOS/ARKAS, Yayasan, dan Hibah, dilengkapi pencetakan label stiker presisi."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <>
                <Button onClick={() => setIsRegisterOpen(true)} className="gap-1.5">
                  <Plus className="size-4" />
                  Tambah Aset
                </Button>
                <Button onClick={() => setIsBatchOpen(true)} variant="outline" className="gap-1.5">
                  <Layers className="size-4" />
                  Tambah Massal
                </Button>
                <Button onClick={() => setIsImportOpen(true)} variant="outline" className="gap-1.5">
                  <Upload className="size-4" />
                  Impor Excel
                </Button>
              </>
            )}
            <Button
              onClick={() => {
                setHasOpenedLabelModal(true);
                setIsLabelModalOpen(true);
              }}
              variant="outline"
              className="gap-1.5"
            >
              <Printer className="size-4" />
              Cetak Label {selectedAssetIds.size > 0 ? `(${selectedAssetIds.size})` : ""}
            </Button>
            {canExport && (
              <Button onClick={handleExportXlsx} variant="outline" className="gap-1.5">
                <FileSpreadsheet className="size-4" />
                Ekspor Excel
              </Button>
            )}
          </div>
        }
      />

      {/* Summary Statistics Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Total Aset</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{summary?.total_assets ?? "-"}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Semua unit terdaftar</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Total Nilai Buku</div>
          <div className="mt-1 whitespace-nowrap font-mono text-sm font-bold tabular-nums text-success sm:text-base lg:text-2xl">
            {summary ? formatRupiah(summary.total_value) : "-"}
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">Biaya perolehan aset</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Aset Aktif</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-primary">{summary?.active_count ?? "-"}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Operasional sekolah</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Kondisi Baik</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-success">
            {summary?.by_condition.baik ?? "-"}
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">
            Rusak: {(summary?.by_condition.rusak_ringan ?? 0) + (summary?.by_condition.rusak_berat ?? 0)}
          </div>
        </Card>
      </div>

      {/* Filter and Search Bar */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
            <div>
              <Label htmlFor="search-input" className="text-xs font-semibold text-muted-foreground">Pencarian</Label>
              <div className="relative mt-1">
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input
                  id="search-input"
                  placeholder="Nama, kode, merk, lokasi..."
                  className="pl-8 text-sm"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="unit-select" className="text-xs font-semibold text-muted-foreground">Unit Sekolah</Label>
              <select
                id="unit-select"
                aria-label="Filter Unit Sekolah"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={selectedUnit}
                onChange={(e) => {
                  setSelectedUnit(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">Semua Unit</option>
                {schoolUnitsQuery.data?.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="category-select" className="text-xs font-semibold text-muted-foreground">Kategori</Label>
              <select
                id="category-select"
                aria-label="Filter Kategori"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={selectedCategory}
                onChange={(e) => {
                  setSelectedCategory(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">Semua Kategori</option>
                {categories.map((category) => (
                  <option key={category.code} value={category.code}>{category.name}{category.is_active ? "" : " (Nonaktif)"}</option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="funding-select" className="text-xs font-semibold text-muted-foreground">Sumber Dana</Label>
              <select
                id="funding-select"
                aria-label="Filter Sumber Dana"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={selectedFunding}
                onChange={(e) => {
                  setSelectedFunding(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">Semua Sumber</option>
                {fundingSources.map((funding) => (
                  <option key={funding.code} value={funding.code}>{funding.name}{funding.is_active ? "" : " (Nonaktif)"}</option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="condition-select" className="text-xs font-semibold text-muted-foreground">Kondisi</Label>
              <select
                id="condition-select"
                aria-label="Filter Kondisi"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={selectedCondition}
                onChange={(e) => {
                  const selected = CONDITIONS.find(({ value }) => value === e.target.value)?.value ?? "";
                  setSelectedCondition(selected);
                  setPage(0);
                }}
              >
                <option value="">Semua Kondisi</option>
                {CONDITIONS.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="status-select" className="text-xs font-semibold text-muted-foreground">Status</Label>
              <select
                id="status-select"
                aria-label="Filter Status"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={selectedStatus}
                onChange={(e) => {
                  const selected = e.target.value;
                  setSelectedStatus(selected === "ACTIVE" || selected === "RETIRED" ? selected : "");
                  setPage(0);
                }}
              >
                <option value="">Semua Status</option>
                <option value="ACTIVE">Aktif</option>
                <option value="RETIRED">Dihapusbukukan</option>
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main Asset Table */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base font-semibold">Daftar Buku Inventaris</CardTitle>
          {selectedAssetIds.size > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {selectedAssetIds.size} aset dipilih
              </span>
              <Button size="sm" variant="outline" onClick={() => setSelectedAssetIds(new Set())}>
                Batal Pilih
              </Button>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {assetsQuery.isPending ? (
            <LoadingState title="Memuat buku inventaris aset…" />
          ) : assetsQuery.isError ? (
            <ErrorState
              title="Gagal memuat inventaris aset"
              description={getPageApiError(assetsQuery.error, "Gagal memuat inventaris aset.")}
            />
          ) : assets.length === 0 ? (
            <EmptyState
              title="Belum ada data aset"
              description="Daftarkan barang atau aset sekolah dengan tombol Tambah Aset di atas."
            />
          ) : (
            <div role="region" aria-label="Inventory asset records" tabIndex={0} className="overflow-x-auto focus-visible:outline-offset-2">
              <table className="w-full min-w-[67rem] text-left text-sm [&_th]:whitespace-nowrap">
                <thead className="bg-muted/50 text-xs font-medium uppercase text-muted-foreground">
                  <tr>
                    <th className="w-10 px-4 py-3 text-center">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua baris aset"
                        className="rounded border-gray-300"
                        checked={selectedAssetIds.size === assets.length && assets.length > 0}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th className="px-4 py-3">Kode Aset</th>
                    <th className="px-4 py-3">Nama Barang</th>
                    <th className="px-4 py-3">Kategori</th>
                    <th className="px-4 py-3">Unit</th>
                    <th className="px-4 py-3">Merk / Lokasi</th>
                    <th className="px-4 py-3">Sumber / Tahun</th>
                    <th className="px-4 py-3 text-right">Harga</th>
                    <th className="px-4 py-3">Kondisi</th>
                    <th className="px-4 py-3">Status</th>
                    {canManage && <th className="px-4 py-3 text-center">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {assets.map((asset) => {
                    const isSelected = selectedAssetIds.has(asset.id);
                    const cond = CONDITIONS.find((c) => c.value === asset.condition);
                    const isRetired = asset.status === "RETIRED";

                    return (
                      <tr
                        key={asset.id}
                        className={`transition-colors hover:bg-muted/30 ${isSelected ? "bg-muted/40" : ""} ${isRetired ? "opacity-75" : ""}`}
                      >
                        <td className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Pilih aset ${asset.asset_code}`}
                            className="rounded border-gray-300"
                            checked={isSelected}
                            onChange={() => toggleSelectAsset(asset.id)}
                          />
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-primary">
                          {asset.asset_code}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{asset.item_name}</div>
                          {asset.notes && (
                            <div className="text-xs text-muted-foreground">{asset.notes}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="secondary" className="text-xs font-normal">
                            {asset.category_name}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          <div>{asset.current_unit_name || asset.school_unit_name}</div>
                          {asset.current_unit_id && asset.current_unit_id !== asset.school_unit_id && (
                            <div className="text-[10px] text-muted-foreground">Asal: {asset.school_unit_name}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div>{asset.brand || "-"}</div>
                          <div className="text-muted-foreground">{asset.location || "-"}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div>{asset.funding_source_name}</div>
                          <div className="text-muted-foreground">{asset.budget_year}</div>
                        </td>
                        <td className="px-4 py-3 text-right text-xs font-mono">
                          {formatRupiah(asset.price)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={cond?.variant ?? "secondary"} className="text-xs">
                            {cond?.label ?? asset.condition}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          {isRetired ? (
                            <Badge variant="secondary" className="text-xs">
                              Dihapus
                            </Badge>
                          ) : (
                            <Badge variant="success" className="text-xs">
                              Aktif
                            </Badge>
                          )}
                        </td>
                        {canManage && (
                          <td className="px-4 py-3 text-center">
                            <div className="flex items-center justify-center gap-1">
                              {!isRetired && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setEditingAsset(asset)}
                                    aria-label={`Edit asset ${asset.asset_code}`}
                                    title="Edit data aset"
                                    className="h-8 w-8 p-0"
                                  >
                                    <Edit2 className="size-3.5" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setRetiringAsset(asset)}
                                    aria-label={`Retire asset ${asset.asset_code}`}
                                    title="Hapusbukukan aset"
                                    className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                </>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t p-4">
              <span className="text-xs text-muted-foreground">
                Menampilkan {page * pageSize + 1}–{Math.min((page + 1) * pageSize, totalAssets)} dari {totalAssets} aset
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Sebelumnya
                </Button>
                <span className="text-xs font-medium">
                  Halaman {page + 1} dari {totalPages}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Selanjutnya
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modals */}
      {isImportOpen && (
        <Dialog open onOpenChange={(open) => { if (!open) closeImportDialog(); }}>
          <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
            <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
              <DialogTitle>Impor Aset dari Excel</DialogTitle>
              <DialogDescription>
                Unduh template, isi satu aset baru per baris, lalu pratinjau semua data sebelum menyimpan.
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-4">
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={templateMutation.isPending}
                  onClick={() => templateMutation.mutate()}
                >
                  <FileSpreadsheet className="size-4" />
                  {templateMutation.isPending ? "Menyiapkan template..." : "Unduh template XLSX"}
                </Button>
                <p className="text-xs text-muted-foreground">Maksimal 500 aset per file. Kode aset dibuat oleh OperatorOS.</p>
              </div>
              {templateMutation.isError && <p role="alert" className="text-sm text-destructive">{getPageApiError(templateMutation.error, "Template XLSX gagal diunduh.")}</p>}

              <div className="space-y-2">
                <Label htmlFor="inventory-import-file">File workbook (.xlsx)</Label>
                <Input
                  id="inventory-import-file"
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  disabled={importPreviewMutation.isPending || importCommitMutation.isPending}
                  onChange={(event) => {
                    setImportFile(event.currentTarget.files?.[0] ?? null);
                    importPreviewMutation.reset();
                    importCommitMutation.reset();
                  }}
                />
              </div>

              {importPreviewMutation.isError && <p role="alert" className="text-sm text-destructive">{getPageApiError(importPreviewMutation.error, "Workbook gagal dipratinjau.")}</p>}
              {importPreviewMutation.data && (
                <section aria-live="polite" className="space-y-3 rounded-lg border border-border bg-surface-muted p-4">
                  <h3 className="text-sm font-semibold">Hasil pratinjau</h3>
                  <p className="text-sm text-muted-foreground">
                    {importPreviewMutation.data.total_rows} baris · {importPreviewMutation.data.valid_rows} valid · {importPreviewMutation.data.invalid_rows} bermasalah
                  </p>
                  {importPreviewMutation.data.already_imported && <p role="status" className="text-sm text-warning-foreground">Workbook ini sudah pernah diimpor. Pengiriman ulang tidak akan membuat aset duplikat.</p>}
                  {importPreviewMutation.data.issues.length > 0 && (
                    <ul className="max-h-52 space-y-2 overflow-y-auto text-sm" aria-label="Kesalahan baris impor">
                      {importPreviewMutation.data.issues.slice(0, 50).map((issue) => (
                        <li key={issue.row_number} className="rounded-md border border-border bg-surface p-3">
                          <p className="font-medium">Baris {issue.row_number}{issue.item_name ? ` · ${issue.item_name}` : ""}</p>
                          <ul className="mt-1 list-inside list-disc text-muted-foreground">
                            {issue.errors.map((error, index) => <li key={`${error.column}-${index}`}>{error.column}: {error.message}</li>)}
                          </ul>
                        </li>
                      ))}
                      {importPreviewMutation.data.issues.length > 50 && <li className="text-muted-foreground">Menampilkan 50 kesalahan pertama.</li>}
                    </ul>
                  )}
                </section>
              )}

              {importCommitMutation.isError && <p role="alert" className="text-sm text-destructive">{getPageApiError(importCommitMutation.error, "Impor gagal. Periksa kembali workbook lalu coba lagi.")}</p>}
              {importCommitMutation.isSuccess && (
                <p role="status" className="rounded-md border border-success/20 bg-success/5 p-3 text-sm text-success">
                  {importCommitMutation.data.idempotent_replay
                    ? `Workbook ini sudah diproses sebelumnya (${importCommitMutation.data.created_count} aset). Tidak ada duplikat yang dibuat.`
                    : `${importCommitMutation.data.created_count} aset berhasil diimpor.`}
                </p>
              )}
            </div>
            <DialogFooter className="mt-0 shrink-0 border-t px-5 py-3">
              <Button type="button" variant="outline" onClick={closeImportDialog}>
                {importCommitMutation.isSuccess ? "Selesai" : "Batal"}
              </Button>
              {!importPreviewMutation.data?.already_imported && !importCommitMutation.isSuccess && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!importFile || importPreviewMutation.isPending || importCommitMutation.isPending}
                    onClick={() => importFile && importPreviewMutation.mutate(importFile)}
                  >
                    {importPreviewMutation.isPending ? "Memeriksa..." : "Pratinjau"}
                  </Button>
                  {importPreviewMutation.data?.can_commit && (
                    <Button
                      type="button"
                      disabled={importCommitMutation.isPending}
                      onClick={() => {
                        const preview = importPreviewMutation.data;
                        if (importFile && preview?.can_commit) {
                          importCommitMutation.mutate({ file: importFile, fileSha256: preview.file_sha256 });
                        }
                      }}
                    >
                      {importCommitMutation.isPending ? "Mengimpor..." : "Impor aset"}
                    </Button>
                  )}
                </>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {isRegisterOpen && (
        <SingleAssetRegisterModal
          schoolUnits={schoolUnitsQuery.data ?? []}
          schoolUnitsLoading={schoolUnitsLoading}
          schoolUnitsError={schoolUnitsQuery.isError}
          schoolUnitsReady={schoolUnitsReady}
          onRetrySchoolUnits={() => { void schoolUnitsQuery.refetch(); }}
          canManageSchoolUnits={canManageSchoolUnits}
          categories={categories}
          fundingSources={fundingSources}
          canManage={canManage}
          onManageMasterData={() => setIsMasterDataOpen(true)}
          onClose={() => setIsRegisterOpen(false)}
          onSuccess={() => {
            setIsRegisterOpen(false);
            queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
          }}
        />
      )}

      {isBatchOpen && (
        <BatchAssetRegisterModal
          schoolUnits={schoolUnitsQuery.data ?? []}
          schoolUnitsLoading={schoolUnitsLoading}
          schoolUnitsError={schoolUnitsQuery.isError}
          schoolUnitsReady={schoolUnitsReady}
          onRetrySchoolUnits={() => { void schoolUnitsQuery.refetch(); }}
          canManageSchoolUnits={canManageSchoolUnits}
          categories={categories}
          fundingSources={fundingSources}
          canManage={canManage}
          onManageMasterData={() => setIsMasterDataOpen(true)}
          onClose={() => setIsBatchOpen(false)}
          onSuccess={() => {
            setIsBatchOpen(false);
            queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
          }}
        />
      )}

      {editingAsset && (
        <EditAssetModal
          asset={editingAsset}
          schoolUnits={schoolUnitsQuery.data ?? []}
          categories={categories}
          fundingSources={fundingSources}
          canManage={canManage}
          onManageMasterData={() => setIsMasterDataOpen(true)}
          onClose={() => setEditingAsset(null)}
          onSuccess={() => {
            setEditingAsset(null);
            queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
          }}
        />
      )}

      {retiringAsset && (
        <RetireAssetModal
          asset={retiringAsset}
          onClose={() => setRetiringAsset(null)}
          onSuccess={() => {
            setRetiringAsset(null);
            queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
          }}
        />
      )}

      {hasOpenedLabelModal && (
        <LabelPrintModal
          open={isLabelModalOpen}
          selectedIds={Array.from(selectedAssetIds)}
          currentPageIds={assets.map((asset) => asset.id)}
          filters={labelSelectionFilters}
          onClose={() => setIsLabelModalOpen(false)}
        />
      )}

      {isMasterDataOpen && canManage && (
        <InventoryMasterDataDialog
          data={masterDataQuery.data}
          isPending={masterDataQuery.isPending}
          isError={masterDataQuery.isError}
          loadError={masterDataQuery.error}
          onClose={() => setIsMasterDataOpen(false)}
        />
      )}
    </div>
  );
}

function SingleAssetRegisterModal({
  schoolUnits,
  schoolUnitsLoading,
  schoolUnitsError,
  schoolUnitsReady,
  onRetrySchoolUnits,
  canManageSchoolUnits,
  categories,
  fundingSources,
  canManage,
  onManageMasterData,
  onClose,
  onSuccess,
}: {
  schoolUnits: InventorySchoolUnitDto[];
  schoolUnitsLoading: boolean;
  schoolUnitsError: boolean;
  schoolUnitsReady: boolean;
  onRetrySchoolUnits: () => void;
  canManageSchoolUnits: boolean;
  categories: InventoryMasterEntryDto[];
  fundingSources: InventoryMasterEntryDto[];
  canManage: boolean;
  onManageMasterData: () => void;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { activeUnits, selectedUnitId: unitId, setSelectedUnitId, hasValidSelection } = useActiveSchoolUnitSelection(schoolUnits, schoolUnitsReady);
  const [category, setCategory] = useState<AssetCategoryDto>("");
  const [itemName, setItemName] = useState("");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [serialNumber, setSerialNumber] = useState("");
  const [location, setLocation] = useState("");
  const [fundingSource, setFundingSource] = useState<FundingSourceDto>("");
  const [budgetYear, setBudgetYear] = useState<number>(new Date().getFullYear());
  const [arkasCode, setArkasCode] = useState("");
  const [docRef, setDocRef] = useState("");
  const [acquisitionDate, setAcquisitionDate] = useState("");
  const [price, setPrice] = useState<string>("");
  const [condition, setCondition] = useState<AssetConditionDto>("BAIK");
  const [notes, setNotes] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!categories.some((entry) => entry.code === category)) {
      setCategory(categories.find((entry) => entry.is_active)?.code ?? "");
    }
  }, [categories, category]);
  useEffect(() => {
    if (!fundingSources.some((entry) => entry.code === fundingSource)) {
      setFundingSource(fundingSources.find((entry) => entry.is_active)?.code ?? "");
    }
  }, [fundingSources, fundingSource]);

  const createMutation = useMutation({
    mutationFn: createAsset,
    onSuccess,
    onError: (err) => setErrorMsg(getPageApiError(err, "Gagal mendaftarkan aset baru.")),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!schoolUnitsReady || unitId === "" || !activeUnits.some((unit) => unit.id === unitId)) {
      setErrorMsg("Pilih unit sekolah.");
      return;
    }
    if (!itemName.trim()) {
      setErrorMsg("Nama barang wajib diisi.");
      return;
    }
    if (!categories.some((entry) => entry.code === category && entry.is_active)) {
      setErrorMsg("Pilih kategori aset yang aktif.");
      return;
    }
    if (!fundingSources.some((entry) => entry.code === fundingSource && entry.is_active)) {
      setErrorMsg("Pilih sumber dana yang aktif.");
      return;
    }
    setErrorMsg("");
    createMutation.mutate({
      school_unit_id: unitId,
      category,
      item_name: itemName.trim(),
      brand: brand.trim() || undefined,
      model: model.trim() || undefined,
      serial_number: serialNumber.trim() || undefined,
      location: location.trim() || undefined,
      funding_source: fundingSource,
      budget_year: Number(budgetYear),
      arkas_account_code: arkasCode.trim() || undefined,
      purchase_document_reference: docRef.trim() || undefined,
      acquisition_date: acquisitionDate || undefined,
      price: price ? Number(price) : undefined,
      condition,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
          <DialogTitle>Tambah Aset Baru</DialogTitle>
          <DialogDescription>
            Nomor kode aset unik akan otomatis dialokasikan sesuai unit sekolah dan kategori yang dipilih.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div role="region" aria-label="Asset registration fields" tabIndex={0} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            {errorMsg && (
              <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{errorMsg}</div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <SchoolUnitSelector
                id="reg-unit"
                activeUnits={activeUnits}
                selectedUnitId={unitId}
                onChange={(value) => setSelectedUnitId(value === "" ? "" : Number(value))}
                loading={schoolUnitsLoading}
                error={schoolUnitsError}
                ready={schoolUnitsReady}
                onRetry={onRetrySchoolUnits}
                canManageSchoolUnits={canManageSchoolUnits}
              />

              <div>
                <div className="flex min-h-6 items-center justify-between gap-1">
                  <Label htmlFor="reg-cat">Kategori</Label>
                  {canManage && <Button type="button" size="sm" variant="ghost" aria-label="Kelola kategori aset" className="h-6 gap-1 px-1.5 text-primary hover:underline" onClick={onManageMasterData}><SlidersHorizontal aria-hidden="true" />Kelola</Button>}
                </div>
                <select
                  id="reg-cat"
                  aria-label="Pilih Kategori Aset"
                  className="mt-1 flex h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AssetCategoryDto)}
                >
                  {categories.filter((entry) => entry.is_active || entry.code === category).map((entry) => (
                    <option key={entry.code} value={entry.code} disabled={!entry.is_active}>{entry.name}{entry.is_active ? "" : " (Nonaktif)"}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <Label htmlFor="reg-name">Nama Barang *</Label>
              <Input
                id="reg-name"
                placeholder="Contoh: Laptop Guru Core i5"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="reg-brand">Merk</Label>
                <Input
                  id="reg-brand"
                  placeholder="Contoh: ASUS"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="reg-model">Model / Tipe</Label>
                <Input
                  id="reg-model"
                  placeholder="Contoh: Vivobook 14"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="reg-sn">No. Seri (S/N)</Label>
                <Input
                  id="reg-sn"
                  placeholder="Contoh: SN-923847"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="reg-arkas">Kode Rekening ARKAS</Label>
                <Input
                  id="reg-arkas"
                  placeholder="Contoh: 5.1.02.01.01.0024"
                  value={arkasCode}
                  onChange={(e) => setArkasCode(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="reg-doc">No. Bukti / Kuitansi</Label>
                <Input
                  id="reg-doc"
                  placeholder="Contoh: INV/2026/04/001"
                  value={docRef}
                  onChange={(e) => setDocRef(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="reg-loc">Lokasi / Ruangan</Label>
                <Input
                  id="reg-loc"
                  placeholder="Contoh: Lab Komputer"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="reg-cond">Kondisi Barang</Label>
                <select
                  id="reg-cond"
                  aria-label="Pilih Kondisi Barang"
                  className="mt-1 flex h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as AssetConditionDto)}
                >
                  {CONDITIONS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <div className="flex min-h-6 items-center justify-between gap-1">
                  <Label htmlFor="reg-fund">Sumber Dana</Label>
                  {canManage && <Button type="button" size="sm" variant="ghost" aria-label="Kelola sumber dana" className="h-6 gap-1 px-1.5 text-primary hover:underline" onClick={onManageMasterData}><SlidersHorizontal aria-hidden="true" />Kelola</Button>}
                </div>
                <select
                  id="reg-fund"
                  aria-label="Pilih Sumber Dana"
                  className="mt-1 flex h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                  value={fundingSource}
                  onChange={(e) => setFundingSource(e.target.value as FundingSourceDto)}
                >
                  {fundingSources.filter((entry) => entry.is_active || entry.code === fundingSource).map((entry) => (
                    <option key={entry.code} value={entry.code} disabled={!entry.is_active}>{entry.name}{entry.is_active ? "" : " (Nonaktif)"}</option>
                  ))}
                </select>
              </div>

              <div>
                <Label htmlFor="reg-year" className="flex min-h-6 items-center justify-between">Tahun Anggaran</Label>
                <Input
                  id="reg-year"
                  className="mt-1"
                  type="number"
                  min="2000"
                  max="2100"
                  value={budgetYear}
                  onChange={(e) => setBudgetYear(Number(e.target.value))}
                />
              </div>

              <div>
                <Label htmlFor="reg-price" className="flex min-h-6 items-center justify-between">Harga (Rp)</Label>
                <Input
                  id="reg-price"
                  className="mt-1"
                  type="number"
                  placeholder="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="reg-date">Tanggal Perolehan</Label>
              <Input
                id="reg-date"
                type="date"
                value={acquisitionDate}
                onChange={(e) => setAcquisitionDate(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="reg-notes">Catatan Tambahan</Label>
              <Textarea
                id="reg-notes"
                placeholder="Keterangan spesifikasi, garansi, dsb."
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

          </div>
          <DialogFooter className="mt-0 shrink-0 border-t px-5 py-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" disabled={createMutation.isPending || !schoolUnitsReady || !hasValidSelection}>
              {createMutation.isPending ? "Menyimpan…" : "Simpan Aset"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BatchAssetRegisterModal({
  schoolUnits,
  schoolUnitsLoading,
  schoolUnitsError,
  schoolUnitsReady,
  onRetrySchoolUnits,
  canManageSchoolUnits,
  categories,
  fundingSources,
  canManage,
  onManageMasterData,
  onClose,
  onSuccess,
}: {
  schoolUnits: InventorySchoolUnitDto[];
  schoolUnitsLoading: boolean;
  schoolUnitsError: boolean;
  schoolUnitsReady: boolean;
  onRetrySchoolUnits: () => void;
  canManageSchoolUnits: boolean;
  categories: InventoryMasterEntryDto[];
  fundingSources: InventoryMasterEntryDto[];
  canManage: boolean;
  onManageMasterData: () => void;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { activeUnits, selectedUnitId: unitId, setSelectedUnitId, hasValidSelection } = useActiveSchoolUnitSelection(schoolUnits, schoolUnitsReady);
  const [category, setCategory] = useState<AssetCategoryDto>("");
  const [quantity, setQuantity] = useState<number>(10);
  const [itemName, setItemName] = useState("");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [location, setLocation] = useState("");
  const [fundingSource, setFundingSource] = useState<FundingSourceDto>("");
  const [budgetYear, setBudgetYear] = useState<number>(new Date().getFullYear());
  const [arkasCode, setArkasCode] = useState("");
  const [docRef, setDocRef] = useState("");
  const [pricePerUnit, setPricePerUnit] = useState<string>("");
  const [condition, setCondition] = useState<AssetConditionDto>("BAIK");
  const [notes, setNotes] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!categories.some((entry) => entry.code === category)) {
      setCategory(categories.find((entry) => entry.is_active)?.code ?? "");
    }
  }, [categories, category]);
  useEffect(() => {
    if (!fundingSources.some((entry) => entry.code === fundingSource)) {
      setFundingSource(fundingSources.find((entry) => entry.is_active)?.code ?? "");
    }
  }, [fundingSources, fundingSource]);

  const batchMutation = useMutation({
    mutationFn: batchCreateAssets,
    onSuccess,
    onError: (err) => setErrorMsg(getPageApiError(err, "Gagal mendaftarkan aset massal.")),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!schoolUnitsReady || unitId === "" || !activeUnits.some((unit) => unit.id === unitId)) {
      setErrorMsg("Pilih unit sekolah aktif.");
      return;
    }
    if (!itemName.trim()) {
      setErrorMsg("Nama barang wajib diisi.");
      return;
    }
    if (quantity < 1 || quantity > 100) {
      setErrorMsg("Jumlah barang harus antara 1 dan 100.");
      return;
    }
    if (!categories.some((entry) => entry.code === category && entry.is_active)) {
      setErrorMsg("Pilih kategori aset yang aktif.");
      return;
    }
    if (!fundingSources.some((entry) => entry.code === fundingSource && entry.is_active)) {
      setErrorMsg("Pilih sumber dana yang aktif.");
      return;
    }
    setErrorMsg("");
    batchMutation.mutate({
      school_unit_id: unitId,
      category,
      item_name: itemName.trim(),
      quantity: Number(quantity),
      brand: brand.trim() || undefined,
      model: model.trim() || undefined,
      location: location.trim() || undefined,
      funding_source: fundingSource,
      budget_year: Number(budgetYear),
      arkas_account_code: arkasCode.trim() || undefined,
      purchase_document_reference: docRef.trim() || undefined,
      price_per_unit: pricePerUnit ? Number(pricePerUnit) : undefined,
      condition,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
          <DialogTitle>Pendaftaran Aset Massal (Batch)</DialogTitle>
          <DialogDescription>
            Daftarkan kelompok barang identik (misal: 20 Meja Siswa). Sistem akan mengalokasikan nomor kode berurutan secara otomatis tanpa celah.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div role="region" aria-label="Batch asset registration fields" tabIndex={0} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            {errorMsg && (
              <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{errorMsg}</div>
            )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <SchoolUnitSelector
              id="batch-unit"
              activeUnits={activeUnits}
              selectedUnitId={unitId}
              onChange={(value) => setSelectedUnitId(value === "" ? "" : Number(value))}
              loading={schoolUnitsLoading}
              error={schoolUnitsError}
              ready={schoolUnitsReady}
              onRetry={onRetrySchoolUnits}
              canManageSchoolUnits={canManageSchoolUnits}
            />

            <div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="batch-cat">Kategori</Label>
                {canManage && <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onManageMasterData}>Kelola</Button>}
              </div>
              <select
                id="batch-cat"
                aria-label="Pilih Kategori Aset"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                value={category}
                onChange={(e) => setCategory(e.target.value as AssetCategoryDto)}
              >
                {categories.filter((entry) => entry.is_active || entry.code === category).map((entry) => (
                  <option key={entry.code} value={entry.code} disabled={!entry.is_active}>{entry.name}{entry.is_active ? "" : " (Nonaktif)"}</option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="batch-qty">Jumlah Unit (1-100) *</Label>
              <Input
                id="batch-qty"
                type="number"
                min="1"
                max="100"
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                required
              />
            </div>
          </div>

          <div>
            <Label htmlFor="batch-name">Nama Barang *</Label>
            <Input
              id="batch-name"
              placeholder="Contoh: Kursi Siswa Standar"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="batch-brand">Merk</Label>
              <Input
                id="batch-brand"
                placeholder="Contoh: Chitose"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="batch-model">Model / Tipe</Label>
              <Input
                id="batch-model"
                placeholder="Contoh: Standard School Chair"
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="batch-arkas">Kode Rekening ARKAS</Label>
              <Input
                id="batch-arkas"
                placeholder="Contoh: 5.1.02.01.01.0024"
                value={arkasCode}
                onChange={(e) => setArkasCode(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="batch-doc">No. Bukti / Dokumen</Label>
              <Input
                id="batch-doc"
                placeholder="Contoh: SPK/2026/02/11"
                value={docRef}
                onChange={(e) => setDocRef(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="batch-loc">Lokasi / Ruangan</Label>
              <Input
                id="batch-loc"
                placeholder="Contoh: Kelas 7A"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="batch-cond">Kondisi</Label>
              <select
                id="batch-cond"
                aria-label="Pilih Kondisi"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                value={condition}
                onChange={(e) => setCondition(e.target.value as AssetConditionDto)}
              >
                {CONDITIONS.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="batch-fund">Sumber Dana</Label>
                {canManage && <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onManageMasterData}>Kelola</Button>}
              </div>
              <select
                id="batch-fund"
                aria-label="Pilih Sumber Dana"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                value={fundingSource}
                onChange={(e) => setFundingSource(e.target.value as FundingSourceDto)}
              >
                {fundingSources.filter((entry) => entry.is_active || entry.code === fundingSource).map((entry) => (
                  <option key={entry.code} value={entry.code} disabled={!entry.is_active}>{entry.name}{entry.is_active ? "" : " (Nonaktif)"}</option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="batch-year">Tahun Anggaran</Label>
              <Input
                id="batch-year"
                type="number"
                min="2000"
                max="2100"
                value={budgetYear}
                onChange={(e) => setBudgetYear(Number(e.target.value))}
              />
            </div>

            <div>
              <Label htmlFor="batch-price">Harga per Unit (Rp)</Label>
              <Input
                id="batch-price"
                type="number"
                placeholder="0"
                value={pricePerUnit}
                onChange={(e) => setPricePerUnit(e.target.value)}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="batch-notes">Catatan Tambahan</Label>
            <Textarea
              id="batch-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          </div>
          <DialogFooter className="mt-0 shrink-0 border-t px-5 py-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" disabled={batchMutation.isPending || !schoolUnitsReady || !hasValidSelection}>
              {batchMutation.isPending ? "Menyimpan Massal…" : `Daftarkan ${quantity} Aset`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditAssetModal({
  asset,
  schoolUnits,
  categories,
  fundingSources,
  canManage,
  onManageMasterData,
  onClose,
  onSuccess,
}: {
  asset: AssetDtoType;
  schoolUnits: { id: number; name: string }[];
  categories: InventoryMasterEntryDto[];
  fundingSources: InventoryMasterEntryDto[];
  canManage: boolean;
  onManageMasterData: () => void;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [itemName, setItemName] = useState(asset.item_name);
  const [category, setCategory] = useState<AssetCategoryDto>(asset.category);
  const [currentUnitId, setCurrentUnitId] = useState<number>(asset.current_unit_id ?? asset.school_unit_id);
  const [brand, setBrand] = useState(asset.brand ?? "");
  const [model, setModel] = useState(asset.model ?? "");
  const [serialNumber, setSerialNumber] = useState(asset.serial_number ?? "");
  const [location, setLocation] = useState(asset.location ?? "");
  const [fundingSource, setFundingSource] = useState<FundingSourceDto>(asset.funding_source);
  const [budgetYear, setBudgetYear] = useState<number>(asset.budget_year);
  const [arkasCode, setArkasCode] = useState(asset.arkas_account_code ?? "");
  const [docRef, setDocRef] = useState(asset.purchase_document_reference ?? "");
  const [acquisitionDate, setAcquisitionDate] = useState(asset.acquisition_date ?? "");
  const [price, setPrice] = useState<string>(asset.price != null ? String(asset.price) : "");
  const [condition, setCondition] = useState<AssetConditionDto>(asset.condition);
  const [notes, setNotes] = useState(asset.notes ?? "");
  const [errorMsg, setErrorMsg] = useState("");

  const updateMutation = useMutation({
    mutationFn: (body: UpdateAssetRequestDto) => updateAsset(asset.id, body),
    onSuccess,
    onError: (err) => setErrorMsg(getPageApiError(err, "Gagal memperbarui data aset.")),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) {
      setErrorMsg("Nama barang wajib diisi.");
      return;
    }
    setErrorMsg("");
    updateMutation.mutate({
      item_name: itemName.trim(),
      category,
      current_unit_id: currentUnitId,
      brand: brand.trim() || null,
      model: model.trim() || null,
      serial_number: serialNumber.trim() || null,
      location: location.trim() || null,
      funding_source: fundingSource,
      budget_year: Number(budgetYear),
      arkas_account_code: arkasCode.trim() || null,
      purchase_document_reference: docRef.trim() || null,
      acquisition_date: acquisitionDate || null,
      price: price ? Number(price) : null,
      condition,
      notes: notes.trim() || null,
    });
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit Data Aset</DialogTitle>
          <DialogDescription>
            Kode aset permanen ({asset.asset_code}) dan unit perolehan asal ({asset.school_unit_name}) tetap terlindungi secara permanen.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{errorMsg}</div>
          )}

          <div className="grid grid-cols-2 gap-3 rounded-md bg-muted/40 p-3 text-xs">
            <div>
              <span className="font-semibold text-muted-foreground">Kode Aset Permanen:</span>
              <div className="font-mono font-bold text-primary">{asset.asset_code}</div>
            </div>
            <div>
              <span className="font-semibold text-muted-foreground">Unit Perolehan Asal:</span>
              <div className="font-medium">{asset.school_unit_name}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="edit-unit">Unit Penugasan Saat Ini</Label>
              <select
                id="edit-unit"
                aria-label="Pilih Unit Penugasan"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                value={currentUnitId}
                onChange={(e) => setCurrentUnitId(Number(e.target.value))}
              >
                {schoolUnits.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="edit-cat">Klasifikasi / Kategori</Label>
                {canManage && <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onManageMasterData}>Kelola</Button>}
              </div>
              <select
                id="edit-cat"
                aria-label="Pilih Klasifikasi"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                value={category}
                onChange={(e) => setCategory(e.target.value as AssetCategoryDto)}
              >
                {categories.filter((entry) => entry.is_active || entry.code === category).map((entry) => (
                  <option key={entry.code} value={entry.code} disabled={!entry.is_active}>{entry.name}{entry.is_active ? "" : " (Nonaktif)"}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <Label htmlFor="edit-name">Nama Barang *</Label>
            <Input
              id="edit-name"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label htmlFor="edit-brand">Merk</Label>
              <Input
                id="edit-brand"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-model">Model</Label>
              <Input
                id="edit-model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-sn">No. Seri (S/N)</Label>
              <Input
                id="edit-sn"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="edit-arkas">Kode Rekening ARKAS</Label>
              <Input
                id="edit-arkas"
                value={arkasCode}
                onChange={(e) => setArkasCode(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-doc">No. Bukti / Dokumen</Label>
              <Input
                id="edit-doc"
                value={docRef}
                onChange={(e) => setDocRef(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="edit-loc">Lokasi / Ruangan</Label>
              <Input
                id="edit-loc"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-cond">Kondisi</Label>
              <select
                id="edit-cond"
                aria-label="Pilih Kondisi"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                value={condition}
                onChange={(e) => setCondition(e.target.value as AssetConditionDto)}
              >
                {CONDITIONS.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="edit-fund">Sumber Dana</Label>
                {canManage && <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onManageMasterData}>Kelola</Button>}
              </div>
              <select
                id="edit-fund"
                aria-label="Pilih Sumber Dana"
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                value={fundingSource}
                onChange={(e) => setFundingSource(e.target.value as FundingSourceDto)}
              >
                {fundingSources.filter((entry) => entry.is_active || entry.code === fundingSource).map((entry) => (
                  <option key={entry.code} value={entry.code} disabled={!entry.is_active}>{entry.name}{entry.is_active ? "" : " (Nonaktif)"}</option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="edit-year">Tahun Anggaran</Label>
              <Input
                id="edit-year"
                type="number"
                min="2000"
                max="2100"
                value={budgetYear}
                onChange={(e) => setBudgetYear(Number(e.target.value))}
              />
            </div>

            <div>
              <Label htmlFor="edit-price">Koreksi Harga (Rp)</Label>
              <Input
                id="edit-price"
                type="number"
                placeholder="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="edit-date">Tanggal Perolehan</Label>
            <Input
              id="edit-date"
              type="date"
              value={acquisitionDate}
              onChange={(e) => setAcquisitionDate(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="edit-notes">Catatan</Label>
            <Textarea
              id="edit-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" disabled={updateMutation.isPending}>
              {updateMutation.isPending ? "Menyimpan…" : "Simpan Perubahan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RetireAssetModal({
  asset,
  onClose,
  onSuccess,
}: {
  asset: AssetDtoType;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [reason, setReason] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const retireMutation = useMutation({
    mutationFn: (body: { retired_reason: string }) => retireAsset(asset.id, body),
    onSuccess,
    onError: (err) => setErrorMsg(getPageApiError(err, "Gagal menghapusbukukan aset.")),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setErrorMsg("Alasan penghapusan buku wajib diisi.");
      return;
    }
    setErrorMsg("");
    retireMutation.mutate({ retired_reason: reason.trim() });
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            Hapusbukukan Aset
          </DialogTitle>
          <DialogDescription>
            Aset yang dihapusbukukan (rusak total, hilang, atau dilelang) tidak akan dapat diubah lagi dan akan ditandai pada laporan.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{errorMsg}</div>
          )}

          <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Kode Aset:</span>
              <span className="font-mono font-bold">{asset.asset_code}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Nama Barang:</span>
              <span className="font-semibold">{asset.item_name}</span>
            </div>
          </div>

          <div>
            <Label htmlFor="ret-reason">Alasan Penghapusan Buku *</Label>
            <Textarea
              id="ret-reason"
              placeholder="Contoh: Rusak berat akibat konsleting listrik, tidak ekonomis untuk diperbaiki."
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" variant="danger" disabled={retireMutation.isPending}>
              {retireMutation.isPending ? "Memproses…" : "Hapusbukukan Aset"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const LABEL_PREFS_STORAGE_KEY = "operatoros:label-print-prefs:v1";

interface TemplateCalibrationPrefs {
  offsetX: number;
  offsetY: number;
  monochrome: boolean;
  cuttingGuides?: boolean;
}

interface LabelPrintPrefs {
  lastTemplateId?: string;
  byTemplate: Record<string, TemplateCalibrationPrefs>;
}

function loadLabelPrintPrefs(): LabelPrintPrefs {
  try {
    const raw = window.localStorage.getItem(LABEL_PREFS_STORAGE_KEY);
    if (!raw) return { byTemplate: {} };
    const parsed = JSON.parse(raw) as LabelPrintPrefs;
    return {
      lastTemplateId: typeof parsed.lastTemplateId === "string" ? parsed.lastTemplateId : undefined,
      byTemplate: parsed.byTemplate && typeof parsed.byTemplate === "object" ? parsed.byTemplate : {},
    };
  } catch {
    return { byTemplate: {} };
  }
}

function saveLabelPrintPrefs(prefs: LabelPrintPrefs): void {
  try {
    window.localStorage.setItem(LABEL_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

type LabelPrintScope = "SELECTED" | "CURRENT_PAGE" | "ALL_FILTERED";
type LabelBatchOutcome = {
  status: "GENERATED" | "FAILED" | "UNCERTAIN";
  attemptedAt: string;
  generationId?: string | null;
  fileAvailable?: boolean;
};

function LabelPrintModal({
  open,
  selectedIds,
  currentPageIds,
  filters,
  onClose,
}: {
  open: boolean;
  selectedIds: string[];
  currentPageIds: string[];
  filters: InventoryLabelSelectionFiltersDto;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const templates = useMemo(() => getRegisteredLabelTemplates(), []);
  const manufacturerTemplates = useMemo(
    () => templates.filter((t) => t.family === "manufacturer"),
    [templates],
  );
  const standardPaperTemplates = useMemo(
    () => templates.filter((t) => t.family === "standard_paper"),
    [templates],
  );

  const initialPrefs = useMemo(() => loadLabelPrintPrefs(), []);
  const initialTemplateId = useMemo(() => {
    if (initialPrefs.lastTemplateId && getLabelTemplate(initialPrefs.lastTemplateId)) {
      return initialPrefs.lastTemplateId;
    }
    return DEFAULT_LABEL_TEMPLATE_ID;
  }, [initialPrefs]);

  const [templateId, setTemplateId] = useState<string>(initialTemplateId);
  const activeTemplate: ResolvedLabelTemplate = useMemo(
    () => getLabelTemplate(templateId) ?? templates[0]!,
    [templateId, templates],
  );

  const initialCal = initialPrefs.byTemplate[initialTemplateId];
  const [startingIndex, setStartingIndex] = useState<number>(0);
  const [offsetX, setOffsetX] = useState<number>(initialCal?.offsetX ?? activeTemplate.defaultOffsetXMm);
  const [offsetY, setOffsetY] = useState<number>(initialCal?.offsetY ?? activeTemplate.defaultOffsetYMm);
  const [monochrome, setMonochrome] = useState<boolean>(initialCal?.monochrome ?? false);
  const [cuttingGuides, setCuttingGuides] = useState<boolean>(
    initialCal?.cuttingGuides ?? activeTemplate.defaultCuttingGuides,
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [activeView, setActiveView] = useState<"print" | "history" | "calibration">("print");
  const [selectionScope, setSelectionScope] = useState<LabelPrintScope>(selectedIds.length
    ? "SELECTED"
    : currentPageIds.length ? "CURRENT_PAGE" : "ALL_FILTERED");
  const [selectionRequest, setSelectionRequest] = useState<InventoryLabelSelectionRequestDto>(() => selectedIds.length
    ? { scope: "IDS", asset_ids: selectedIds }
    : currentPageIds.length
      ? { scope: "IDS", asset_ids: currentPageIds }
      : { scope: "FILTERS", filters });
  const [resolvedSelection, setResolvedSelection] = useState<InventoryLabelManifestItem[]>([]);
  const [selectionPending, setSelectionPending] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const [activeBatchIndex, setActiveBatchIndex] = useState(0);
  const [plannedBatches, setPlannedBatches] = useState<InventoryLabelBatch[] | null>(null);
  const [needsBatchReplan, setNeedsBatchReplan] = useState(false);
  const [batchOutcomes, setBatchOutcomes] = useState<Record<number, LabelBatchOutcome>>({});
  const [uncertainRetryAuthorized, setUncertainRetryAuthorized] = useState(false);
  const [historyCheckedWithoutMatch, setHistoryCheckedWithoutMatch] = useState(false);
  const hasCommittedOrUncertainBatch = Object.values(batchOutcomes).some(({ status }) => status === "GENERATED" || status === "UNCERTAIN");
  const [labelVisualPreview, setLabelVisualPreview] = useState<{
    requestKey: string;
    url: string;
    token: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [fitDiagnostics, setFitDiagnostics] = useState<LabelFitDiagnosticDto[]>([]);
  const [missingAssetIds, setMissingAssetIds] = useState<string[]>([]);
  const [replacementTarget, setReplacementTarget] = useState<InventoryLabelHistoryEntryDto | null>(null);
  const [replacementSelection, setReplacementSelection] = useState<number[]>([]);
  const [replacementReason, setReplacementReason] = useState("");
  const queryClient = useQueryClient();
  const labelSettingsQuery = useQuery({
    queryKey: queryKeys.inventory.labelSettings(),
    queryFn: fetchInventoryLabelSettings,
  });
  const [layoutVersion, setLayoutVersion] = useState<InventoryLabelSettingsResponseDto["layout_version"]>("institutional-v1");
  const [headerMode, setHeaderMode] = useState<InventoryLabelSettingsResponseDto["header_mode"]>("LOGO_AND_NAME");
  useEffect(() => {
    if (!labelSettingsQuery.data) return;
    setLayoutVersion(labelSettingsQuery.data.layout_version);
    setHeaderMode(labelSettingsQuery.data.header_mode);
  }, [labelSettingsQuery.data]);
  const settingsMutation = useMutation({
    mutationFn: updateInventoryLabelSettings,
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.inventory.labelSettings(), settings);
      setErrorMsg("");
    },
    onError: (error) => setErrorMsg(getPageApiError(error, "Gagal menyimpan konfigurasi header label.")),
  });
  const settingsSaved = labelSettingsQuery.data;
  const settingsDirty = Boolean(settingsSaved && (
    settingsSaved.layout_version !== layoutVersion || settingsSaved.header_mode !== headerMode
  ));
  const labelHistoryQuery = useInfiniteQuery({
    queryKey: queryKeys.inventory.labelHistory(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchInventoryLabelHistory(pageParam),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
  const confirmPrintMutation = useMutation({
    mutationFn: confirmInventoryLabelPrint,
    onSuccess: () => {
      setErrorMsg("");
      return queryClient.invalidateQueries({ queryKey: queryKeys.inventory.labelHistory() });
    },
    onError: () => setErrorMsg("Konfirmasi cetak fisik tidak dapat disimpan. Coba lagi."),
  });

  const selectionInputsKey = JSON.stringify({ selectedIds, currentPageIds, filters });
  const currentScopeRequest = useMemo<InventoryLabelSelectionRequestDto>(() => {
    if (selectionScope === "SELECTED") return { scope: "IDS", asset_ids: selectedIds };
    if (selectionScope === "CURRENT_PAGE") return { scope: "IDS", asset_ids: currentPageIds };
    return { scope: "FILTERS", filters: { ...filters } };
  // The serialized key avoids re-resolving when callers pass a new array/object with the same contents.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionScope, selectionInputsKey]);
  const selectionRequestIsCurrent = hasCommittedOrUncertainBatch || JSON.stringify(selectionRequest) === JSON.stringify(currentScopeRequest);

  useEffect(() => {
    if (hasCommittedOrUncertainBatch) return;
    setSelectionRequest((current) => JSON.stringify(current) === JSON.stringify(currentScopeRequest) ? current : currentScopeRequest);
  }, [currentScopeRequest, hasCommittedOrUncertainBatch]);

  useEffect(() => {
    let current = true;
    setSelectionPending(true);
    setSelectionError("");
    setResolvedSelection([]);
    setLabelVisualPreview(null);
    setMissingAssetIds([]);
    void resolveInventoryLabelSelection(selectionRequest).then((result) => {
      if (!current) return;
      if (result.missing_asset_ids.length > 0) {
        setMissingAssetIds(result.missing_asset_ids);
        setSelectionError("Beberapa aset tidak lagi tersedia. Perbarui cakupan sebelum mencetak.");
      } else if (result.items.length === 0) {
        setSelectionError("Tidak ada aset dalam cakupan ini.");
      } else {
        setResolvedSelection(result.items);
      }
    }).catch((error) => {
      if (current) setSelectionError(getPageApiError(error, "Cakupan aset tidak dapat diverifikasi."));
    }).finally(() => {
      if (current) setSelectionPending(false);
    });
    return () => { current = false; };
  }, [selectionRequest]);

  const updateSelectionScope = (scope: LabelPrintScope) => {
    if (hasCommittedOrUncertainBatch) return;
    setSelectionScope(scope);
    setErrorMsg("");
    setLabelVisualPreview(null);
  };

  const printManifest = replacementTarget
    ? replacementSelection.map((index) => replacementTarget.asset_manifest[index]!)
    : resolvedSelection;
  const batchPlanResult = useMemo(() => {
    try {
      return {
        plan: createInventoryLabelBatchPlan(printManifest, activeTemplate.slotsPerPage, startingIndex),
        error: "",
      };
    } catch (error) {
      return {
        plan: null,
        error: error instanceof InventoryLabelBatchPlanError
          ? error.message
          : "Rencana label tidak dapat disusun.",
      };
    }
  }, [printManifest, activeTemplate.slotsPerPage, startingIndex]);
  const batchPlan = batchPlanResult.plan;
  const activeBatches = plannedBatches ?? batchPlan?.batches ?? [];
  const plannedPageCount = activeBatches.reduce((total, batch) => total + batch.pageCount, 0);
  const finalBatch = activeBatches.at(-1);
  const plannedRemainingSlots = finalBatch
    ? finalBatch.pageCount * activeTemplate.slotsPerPage - finalBatch.items.length - finalBatch.startingIndex
    : 0;
  const currentBatch = activeBatches[activeBatchIndex] ?? null;
  const printAssetIds = currentBatch?.items.map(({ id }) => id) ?? [];
  const currentBatchOutcome = batchOutcomes[activeBatchIndex];
  const labelRequestBody = {
    asset_ids: printAssetIds,
    template_id: activeTemplate.id,
    starting_index: currentBatch?.startingIndex ?? startingIndex,
    offset_x_mm: offsetX,
    offset_y_mm: offsetY,
    monochrome,
    cutting_guides: activeTemplate.supportsCuttingGuides ? cuttingGuides : false,
    ...(replacementTarget ? {
      replacement: { generation_id: replacementTarget.id, reason: replacementReason.trim() },
    } : {}),
  };
  const labelRequestKey = JSON.stringify({
    request: labelRequestBody,
    layoutVersion: settingsSaved?.layout_version,
    headerMode: settingsSaved?.header_mode,
    settingsUpdatedAt: settingsSaved?.updated_at,
  });
  const workflowPlanKey = JSON.stringify({
    selection: printManifest,
    scope: selectionScope,
    templateId: activeTemplate.id,
    startingIndex,
    offsetX,
    offsetY,
    monochrome,
    cuttingGuides,
    layoutVersion: settingsSaved?.layout_version,
    headerMode: settingsSaved?.header_mode,
    settingsUpdatedAt: settingsSaved?.updated_at,
    replacement: replacementTarget?.id ?? null,
    replacementReason,
  });
  useEffect(() => {
    setActiveBatchIndex(0);
    setPlannedBatches(null);
    setNeedsBatchReplan(false);
    setBatchOutcomes({});
    setUncertainRetryAuthorized(false);
    setHistoryCheckedWithoutMatch(false);
    setLabelVisualPreview(null);
  }, [workflowPlanKey]);
  const currentLabelVisualPreview = labelVisualPreview?.requestKey === labelRequestKey ? labelVisualPreview : null;
  useEffect(() => {
    if (labelVisualPreview && labelVisualPreview.requestKey !== labelRequestKey) setLabelVisualPreview(null);
  }, [labelVisualPreview, labelRequestKey]);
  useEffect(() => {
    const url = labelVisualPreview?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [labelVisualPreview?.url]);
  const labelHistoryItems = labelHistoryQuery.data?.pages.flatMap((page) => page.items) ?? [];

  const handleSelectTemplate = (nextTemplate: ResolvedLabelTemplate) => {
    if (hasCommittedOrUncertainBatch) return;
    setFitDiagnostics([]);
    setTemplateId(nextTemplate.id);
    if (startingIndex >= nextTemplate.slotsPerPage) {
      setStartingIndex(0);
    }
    const saved = loadLabelPrintPrefs().byTemplate[nextTemplate.id];
    setOffsetX(saved?.offsetX ?? nextTemplate.defaultOffsetXMm);
    setOffsetY(saved?.offsetY ?? nextTemplate.defaultOffsetYMm);
    setMonochrome(saved?.monochrome ?? false);
    setCuttingGuides(saved?.cuttingGuides ?? nextTemplate.defaultCuttingGuides);
  };

  useEffect(() => {
    const current = loadLabelPrintPrefs();
    current.lastTemplateId = activeTemplate.id;
    current.byTemplate[activeTemplate.id] = {
      offsetX,
      offsetY,
      monochrome,
      cuttingGuides: activeTemplate.supportsCuttingGuides ? cuttingGuides : undefined,
    };
    saveLabelPrintPrefs(current);
  }, [activeTemplate.id, activeTemplate.supportsCuttingGuides, offsetX, offsetY, monochrome, cuttingGuides]);

  const pages = useMemo(
    () => paginateLabelItems(activeTemplate, printAssetIds, currentBatch?.startingIndex ?? startingIndex),
    [activeTemplate, printAssetIds, currentBatch?.startingIndex, startingIndex],
  );
  const totalPages = pages.length;

  const handleResetCalibration = () => {
    if (hasCommittedOrUncertainBatch) return;
    setOffsetX(activeTemplate.defaultOffsetXMm);
    setOffsetY(activeTemplate.defaultOffsetYMm);
  };

  const handleGeneratePdf = async (mode: "preview" | "download") => {
    if (!selectionRequestIsCurrent) {
      setErrorMsg("Cakupan aset berubah. Verifikasi ulang daftar aset sebelum melanjutkan.");
      return;
    }
    if (selectionPending || selectionError || !currentBatch) {
      setErrorMsg(selectionError || batchPlanResult.error || "Pilih cakupan aset yang valid sebelum membuat PDF.");
      return;
    }
    if (currentBatchOutcome?.status === "UNCERTAIN" && !uncertainRetryAuthorized) {
      setErrorMsg("Hasil batch sebelumnya belum pasti. Periksa riwayat sebelum memutuskan untuk mencoba ulang.");
      return;
    }
    if (!settingsSaved || labelSettingsQuery.isError) {
      setErrorMsg("Konfigurasi header label tidak dapat dimuat. Perbarui dialog sebelum membuat PDF.");
      return;
    }
    if (settingsDirty) {
      setErrorMsg("Simpan konfigurasi header sebelum membuat PDF label.");
      return;
    }
    if (settingsMutation.isPending) {
      setErrorMsg("Tunggu sampai konfigurasi header selesai disimpan sebelum membuat PDF label.");
      return;
    }
    if (replacementTarget && !replacementReason.trim()) {
      setErrorMsg("Isi alasan pembuatan label pengganti.");
      return;
    }
    if (replacementTarget && replacementSelection.length === 0) {
      setErrorMsg("Pilih setidaknya satu aset untuk label pengganti.");
      return;
    }
    if (mode === "download" && !currentLabelVisualPreview) {
      setErrorMsg("Buat pratinjau visual terbaru sebelum mengunduh PDF.");
      return;
    }
    setIsGenerating(true);
    setErrorMsg("");
    setFitDiagnostics([]);
    setMissingAssetIds([]);
    let attemptedAt = "";
    try {
      if (mode === "preview") {
        setLabelVisualPreview(null);
        const preflight = await previewLabels(labelRequestBody);
        const unavailableAssetIds = preflight.missing_asset_ids ?? [];
        setMissingAssetIds(unavailableAssetIds);
        if (unavailableAssetIds.length > 0) {
          setErrorMsg("Sebagian aset yang dipilih sudah tidak tersedia. Muat ulang daftar aset dan pilih kembali sebelum membuat PDF.");
          return;
        }
        if (!preflight.fits) {
          setFitDiagnostics(preflight.diagnostics);
          setErrorMsg("Perbaiki isi label yang belum muat sebelum membuat PDF.");
          return;
        }
        if (!preflight.preview_token) {
          setErrorMsg("Pratinjau tidak dapat diverifikasi. Jalankan pratinjau kembali.");
          return;
        }
        const blob = await previewLabelsPdf({ ...labelRequestBody, preview_token: preflight.preview_token });
        setNeedsBatchReplan(false);
        setLabelVisualPreview({
          requestKey: labelRequestKey,
          url: URL.createObjectURL(blob),
          token: preflight.preview_token,
        });
        return;
      }

      if (!currentLabelVisualPreview) {
        setErrorMsg("Buat pratinjau visual terbaru sebelum mengunduh PDF.");
        return;
      }
      attemptedAt = new Date().toISOString();
      const { blob, generationId } = await generateInventoryLabelPdf({
        ...labelRequestBody,
        preview_token: currentLabelVisualPreview.token,
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.inventory.labelHistory() });

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `label-aset-${activeTemplate.id}-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setBatchOutcomes((current) => ({
        ...current,
        [activeBatchIndex]: { status: "GENERATED", attemptedAt, generationId, fileAvailable: true },
      }));
      setUncertainRetryAuthorized(false);
      setLabelVisualPreview(null);
      setActiveBatchIndex((index) => index + 1);
    } catch (err) {
      const isPdfLimit = isApiError(err) && err.status === 413;
      if (isPdfLimit) setNeedsBatchReplan(true);
      if (mode === "download" && currentBatch) {
        const uncertain = !isApiError(err) || err.status === null || err.status >= 500;
        setBatchOutcomes((current) => ({
          ...current,
          [activeBatchIndex]: {
            status: uncertain ? "UNCERTAIN" : "FAILED",
            attemptedAt: attemptedAt || new Date().toISOString(),
          },
        }));
        setUncertainRetryAuthorized(false);
      }
      const previewCode = isApiError(err) && err.data && typeof err.data === "object" && "code" in err.data
        ? (err.data as { code?: unknown }).code
        : undefined;
      if (previewCode === "LABEL_PREVIEW_STALE" || previewCode === "LABEL_PREVIEW_INVALID" || previewCode === "LABEL_PREVIEW_REQUIRED") {
        setLabelVisualPreview(null);
        setErrorMsg("Data label berubah setelah pratinjau. Tinjau pratinjau visual terbaru sebelum mengunduh PDF.");
        return;
      }
      if (isApiError(err) && err.data && typeof err.data === "object" && "diagnostics" in err.data) {
        const diagnostics = (err.data as { diagnostics?: unknown }).diagnostics;
        if (Array.isArray(diagnostics)) {
          setFitDiagnostics(diagnostics.filter((item): item is LabelFitDiagnosticDto =>
            Boolean(item && typeof item === "object" && typeof (item as { message?: unknown }).message === "string"),
          ));
        }
      }
      if (isApiError(err) && err.data && typeof err.data === "object" && "missing_asset_ids" in err.data) {
        const missingIds = err.data.missing_asset_ids;
        if (Array.isArray(missingIds)) {
          setMissingAssetIds(missingIds.filter((id): id is string => typeof id === "string"));
        }
      }
      setErrorMsg(getPageApiError(err, "Gagal membuat dokumen PDF label."));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleReplanSmallerBatch = () => {
    try {
      const nextBatches = splitInventoryLabelBatch(activeBatches, activeBatchIndex, activeTemplate.slotsPerPage);
      setPlannedBatches(nextBatches);
      setBatchOutcomes((current) => {
        const next = { ...current };
        delete next[activeBatchIndex];
        return next;
      });
      setNeedsBatchReplan(false);
      setLabelVisualPreview(null);
      setErrorMsg("Rencana diperbarui. Pratinjau batch yang lebih kecil sebelum membuatnya.");
    } catch (error) {
      setErrorMsg(getPageApiError(error, "Batch ini tidak dapat dibagi lebih kecil."));
    }
  };

  const reconcileUncertainBatch = async () => {
    if (currentBatchOutcome?.status !== "UNCERTAIN" || !currentBatch) return;
    setIsGenerating(true);
    setErrorMsg("");
    try {
      let cursor: string | undefined;
      let matched: InventoryLabelHistoryEntryDto | undefined;
      let pagesScanned = 0;
      const expectedManifest = currentBatch.items.map(({ id, asset_code }) => `${id}\u0000${asset_code}`).join("\u0001");
      while (pagesScanned < 25) {
        const history = await fetchInventoryLabelHistory(cursor);
        pagesScanned++;
        matched = history.items.find((entry) =>
          entry.actor_id === user?.username &&
          entry.generated_at >= currentBatchOutcome.attemptedAt &&
          entry.template_id === activeTemplate.id &&
          entry.layout_version === settingsSaved?.layout_version &&
          entry.generation_kind === (replacementTarget ? "REPLACEMENT" : "ORIGINAL") &&
          entry.replacement_of_id === (replacementTarget?.id ?? null) &&
          entry.starting_index === currentBatch.startingIndex &&
          entry.offset_x_mm === offsetX && entry.offset_y_mm === offsetY &&
          entry.monochrome === monochrome &&
          entry.cutting_guides === (activeTemplate.supportsCuttingGuides ? cuttingGuides : false) &&
          entry.asset_manifest.map(({ id, asset_code }) => `${id}\u0000${asset_code}`).join("\u0001") === expectedManifest,
        );
        if (matched || !history.next_cursor) break;
        cursor = history.next_cursor;
      }
      if (matched) {
        setBatchOutcomes((current) => ({
          ...current,
          [activeBatchIndex]: { ...currentBatchOutcome, status: "GENERATED", generationId: matched!.id, fileAvailable: false },
        }));
        setActiveBatchIndex((index) => index + 1);
        setErrorMsg("Riwayat mengonfirmasi bahwa batch telah dibuat. PDF dari respons yang hilang tidak tersedia untuk diunduh ulang.");
        await queryClient.invalidateQueries({ queryKey: queryKeys.inventory.labelHistory() });
      } else {
        setHistoryCheckedWithoutMatch(true);
        setErrorMsg("Tidak ada catatan yang cocok pada riwayat yang diperiksa. Ini belum membuktikan bahwa pembuatan gagal; percobaan ulang dapat menghasilkan duplikasi.");
      }
    } catch (error) {
      setErrorMsg(getPageApiError(error, "Riwayat tidak dapat diperiksa. Batch tetap berstatus belum pasti."));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCalibrationPdf = async () => {
    setIsGenerating(true);
    setErrorMsg("");
    try {
      const blob = await downloadCalibrationPdf({
        template_id: activeTemplate.id,
        offset_x_mm: offsetX,
        offset_y_mm: offsetY,
        monochrome,
        cutting_guides: activeTemplate.supportsCuttingGuides ? cuttingGuides : false,
      });
      const url = URL.createObjectURL(blob);
      const opened = window.open(url, "_blank", "noopener");
      if (opened) window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      else {
        URL.revokeObjectURL(url);
        setErrorMsg("Jendela PDF kalibrasi diblokir. Izinkan pop-up lalu coba lagi.");
      }
    } catch (err) {
      setErrorMsg(getPageApiError(err, "Gagal membuat dokumen kalibrasi PDF."));
    } finally {
      setIsGenerating(false);
    }
  };

  const renderTemplateCard = (tpl: ResolvedLabelTemplate) => {
    const isSelected = tpl.id === activeTemplate.id;
    return (
      <button
        key={tpl.id}
        type="button"
        onClick={() => handleSelectTemplate(tpl)}
        disabled={hasCommittedOrUncertainBatch}
        className={`text-left cursor-pointer rounded-lg border p-3 transition-all ${
          isSelected ? "border-primary bg-primary/5 ring-2 ring-primary" : "border-border hover:bg-muted/30"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-sm text-foreground">{tpl.shortLabel}</span>
          <Badge variant="secondary" className="text-[10px]">
            {tpl.slotsPerPage} label
          </Badge>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {tpl.labelWidthMm} × {tpl.labelHeightMm} mm · {tpl.columns} × {tpl.rows}
        </div>
        <div className="mt-1 text-[11px] text-muted-foreground">
          Kertas: {tpl.pageWidthMm.toFixed(1)} × {tpl.pageHeightMm.toFixed(1)} mm ({tpl.orientation === "landscape" ? "Lanskap" : "Potret"})
        </div>
      </button>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) { setLabelVisualPreview(null); onClose(); } }}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Printer className="size-5 text-primary" />
            Cetak Label Stiker Presisi
          </DialogTitle>
          <DialogDescription>
            Pilih standar stiker pabrikan atau kertas A4 standar, tentukan posisi awal cetak, dan hasilkan PDF presisi.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Tugas label inventaris">
          {([
            ["print", "Cetak label"],
            ["history", "Riwayat"],
            ["calibration", "Kalibrasi"],
          ] as const).map(([view, label]) => (
            <Button key={view} type="button" size="sm" variant={activeView === view ? "default" : "outline"}
              aria-pressed={activeView === view} onClick={() => setActiveView(view)}>
              {label}
            </Button>
          ))}
        </div>

        <div className={activeView === "print" && currentLabelVisualPreview
          ? "grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(24rem,0.9fr)]"
          : ""}>
        <div className="min-w-0 space-y-4">
          {errorMsg && (
            <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{errorMsg}</div>
          )}
          {fitDiagnostics.length > 0 && (
            <ul className="max-h-40 list-disc space-y-1 overflow-y-auto rounded-md border border-destructive/30 p-3 pl-8 text-xs text-destructive" aria-label="Label content fit diagnostics">
              {fitDiagnostics.map((diagnostic, index) => (
                <li key={`${diagnostic.asset_id}-${diagnostic.field}-${index}`}>{diagnostic.message}</li>
              ))}
            </ul>
          )}
          {missingAssetIds.length > 0 && (
            <ul className="max-h-32 list-disc space-y-1 overflow-y-auto rounded-md border border-destructive/30 p-3 pl-8 text-xs text-destructive" aria-label="Unavailable selected assets">
              {missingAssetIds.map((assetId) => (
                <li key={assetId}>ID aset {assetId} tidak ditemukan.</li>
              ))}
            </ul>
          )}

          {activeView === "print" && (
            <section className="space-y-2 rounded-md border p-3" aria-label="Cakupan aset label">
              <div>
                <h3 className="text-sm font-semibold">Cakupan aset</h3>
                <p className="text-xs text-muted-foreground">Pilih baris, halaman yang sedang tampil, atau semua hasil filter. Halaman ini tidak berarti semua hasil.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant={selectionScope === "SELECTED" ? "default" : "outline"}
                  disabled={selectedIds.length === 0 || hasCommittedOrUncertainBatch || isGenerating}
                  aria-pressed={selectionScope === "SELECTED"} onClick={() => updateSelectionScope("SELECTED")}>
                  Baris dipilih ({selectedIds.length})
                </Button>
                <Button type="button" size="sm" variant={selectionScope === "CURRENT_PAGE" ? "default" : "outline"}
                  disabled={currentPageIds.length === 0 || hasCommittedOrUncertainBatch || isGenerating}
                  aria-pressed={selectionScope === "CURRENT_PAGE"} onClick={() => updateSelectionScope("CURRENT_PAGE")}>
                  Halaman ini ({currentPageIds.length})
                </Button>
                <Button type="button" size="sm" variant={selectionScope === "ALL_FILTERED" ? "default" : "outline"}
                  disabled={hasCommittedOrUncertainBatch || isGenerating}
                  aria-pressed={selectionScope === "ALL_FILTERED"} onClick={() => updateSelectionScope("ALL_FILTERED")}>
                  Semua hasil filter aktif
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={selectionPending || hasCommittedOrUncertainBatch || isGenerating}
                  onClick={() => updateSelectionScope(selectionScope)}>
                  Perbarui cakupan
                </Button>
              </div>
              {!selectionRequestIsCurrent ? <p role="status" className="text-xs text-muted-foreground">Filter atau pilihan berubah; memverifikasi ulang cakupan…</p> : null}
              {selectionPending ? <p role="status" className="text-xs text-muted-foreground">Memverifikasi daftar aset…</p> : null}
              {selectionError ? <p role="alert" className="text-xs text-destructive">{selectionError}</p> : null}
              <p className="text-xs">{resolvedSelection.length} aset terverifikasi dalam cakupan ini.</p>
            </section>
          )}

          {activeView === "print" && batchPlan && (
            <section className="space-y-2 rounded-md border bg-muted/20 p-3" aria-label="Rencana batch cetak">
              <h3 className="text-sm font-semibold">Rencana cetak</h3>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <span>{printManifest.length} label</span>
                <span>{activeTemplate.shortLabel} · {activeTemplate.slotsPerPage} label/lembar</span>
                <span>Header: {settingsSaved?.header_mode ?? "memuat"}</span>
                <span>Slot awal: #{startingIndex + 1}</span>
                <span>{plannedPageCount} lembar</span>
                <span>{plannedRemainingSlots} slot kosong di lembar terakhir</span>
              </div>
              <p className="text-xs text-muted-foreground">
                Cetak pada 100% (Actual Size) dengan Fit to Page dimatikan. Slot awal berlaku untuk batch pertama; batch berikutnya mulai dari slot #1. Offset X/Y berlaku di setiap batch.
              </p>
              {activeBatches.length > 0 ? (
                <ol className="max-h-32 space-y-1 overflow-y-auto text-xs" aria-label="Daftar batch">
                  {activeBatches.map((batch, index) => {
                    const outcome = batchOutcomes[index];
                    const state = outcome?.status === "GENERATED"
                      ? outcome.fileAvailable === false ? "Tercatat di riwayat; file tidak tersedia" : "Berhasil dibuat"
                      : outcome?.status === "FAILED" ? "Gagal; belum tercatat"
                        : outcome?.status === "UNCERTAIN" ? "Belum pasti; periksa riwayat"
                          : "Belum dicoba";
                    return <li key={`${index}-${batch.items[0]?.id}`} aria-current={index === activeBatchIndex ? "step" : undefined}>
                      Batch {index + 1}: {batch.items.length} label · {batch.pageCount} lembar · mulai slot #{batch.startingIndex + 1} · {state}
                    </li>;
                  })}
                </ol>
              ) : null}
              {batchPlanResult.error ? <p role="alert" className="text-xs text-destructive">{batchPlanResult.error}</p> : null}
              {needsBatchReplan ? (
                <Button type="button" size="sm" variant="outline" disabled={isGenerating || !currentBatch || currentBatch.items.length < 2} onClick={handleReplanSmallerBatch}>
                  Bagi batch lebih kecil
                </Button>
              ) : null}
              {hasCommittedOrUncertainBatch ? (
                <Button type="button" size="sm" variant="destructive" disabled={isGenerating}
                  onClick={() => {
                    if (!window.confirm("Mulai rencana baru? Ini dapat membuat ulang label dari batch yang sudah berhasil atau belum pasti.")) return;
                    setBatchOutcomes({});
                    setActiveBatchIndex(0);
                    setPlannedBatches(null);
                    setUncertainRetryAuthorized(false);
                    setHistoryCheckedWithoutMatch(false);
                    setLabelVisualPreview(null);
                    setErrorMsg("Rencana baru dimulai. Periksa kembali cakupan sebelum membuat PDF.");
                  }}>
                  Mulai rencana baru
                </Button>
              ) : null}
              {currentBatchOutcome?.status === "UNCERTAIN" ? (
                <div className="space-y-2 rounded border border-amber-500/40 p-2 text-xs" role="status">
                  <p>Respons akhir tidak memastikan apakah pembuatan tercatat. Jangan ulangi sebelum memeriksa riwayat.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={isGenerating} onClick={() => void reconcileUncertainBatch()}>
                      Periksa riwayat batch
                    </Button>
                    {historyCheckedWithoutMatch ? (
                      <Button type="button" size="sm" variant="destructive" disabled={isGenerating}
                        onClick={() => {
                          setUncertainRetryAuthorized(true);
                          setHistoryCheckedWithoutMatch(false);
                          setLabelVisualPreview(null);
                          setErrorMsg("Percobaan ulang diizinkan dengan risiko duplikasi. Buat pratinjau visual baru sebelum melanjutkan.");
                        }}>
                        Izinkan percobaan ulang berisiko
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>
          )}

          <p className="text-xs text-muted-foreground">
            Pembuatan PDF dicatat terpisah dari konfirmasi bahwa label telah dicetak secara fisik.
          </p>

          {/* Grouped Template Selection */}
          <div className="space-y-3" hidden={activeView !== "print"}>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                Lembar Stiker Pabrikan — Utama
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {manufacturerTemplates.map(renderTemplateCard)}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                Kertas Standar — Alternatif
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {standardPaperTemplates.map(renderTemplateCard)}
              </div>
            </div>
          </div>

          {/* Active Template Info & Geometry Status */}
          <div className="rounded-md border bg-muted/20 p-2.5 text-xs space-y-1" hidden={activeView !== "print"}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">{activeTemplate.name}</span>
              <Badge variant="secondary" className="text-[10px]">
                {activeTemplate.verificationStatus === "verified_standard_paper"
                  ? "Standar ISO A4"
                  : "PDF Resmi (Kalibrasi Fisik)"}
              </Badge>
            </div>
            <div className="text-[11px] text-muted-foreground">{activeTemplate.verificationNote}</div>
            <div className="flex flex-wrap gap-3 pt-1 text-[11px] font-mono text-foreground">
              <span>Aset: {printAssetIds.length}</span>
              <span>Kapasitas: {activeTemplate.slotsPerPage}/lembar</span>
              <span>Halaman: {totalPages}</span>
            </div>
          </div>

          <section className="space-y-2 rounded-md border p-3" aria-label="Konfigurasi header label" hidden={activeView !== "print"}>
            <div>
              <h3 className="text-sm font-semibold">Header institusi</h3>
              <p className="text-xs text-muted-foreground">Konfigurasi ini berlaku untuk PDF label inventaris berikutnya dan tidak mengubah laporan akademik.</p>
            </div>
            {labelSettingsQuery.isPending ? <p className="text-xs text-muted-foreground">Memuat konfigurasi header…</p> : null}
            {labelSettingsQuery.isError ? <p role="alert" className="text-xs text-destructive">Konfigurasi header tidak dapat dimuat.</p> : null}
            {settingsSaved && !isAdmin ? (
              <p className="text-xs text-muted-foreground">{settingsSaved.layout_version} · {settingsSaved.header_mode}</p>
            ) : null}
            {isAdmin ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="inventory-label-layout-version">Versi layout</Label>
                  <select
                    id="inventory-label-layout-version"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                    value={layoutVersion}
                    disabled={!settingsSaved || settingsMutation.isPending || hasCommittedOrUncertainBatch}
                    onChange={(event) => setLayoutVersion(event.target.value as InventoryLabelSettingsUpdateRequestDto["layout_version"])}
                  >
                    <option value="institutional-v1">Legacy (institutional-v1)</option>
                    <option value="institutional-v2">Institutional V2</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inventory-label-header-mode">Mode header</Label>
                  <select
                    id="inventory-label-header-mode"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                    value={headerMode}
                    disabled={!settingsSaved || layoutVersion !== "institutional-v2" || settingsMutation.isPending || hasCommittedOrUncertainBatch}
                    onChange={(event) => setHeaderMode(event.target.value as InventoryLabelSettingsUpdateRequestDto["header_mode"])}
                  >
                    <option value="LOGO_ONLY">Logo dan unit sekolah</option>
                    <option value="LOGO_AND_NAME">Logo, nama institusi, dan unit</option>
                    <option value="NAME_ONLY">Nama institusi dan unit</option>
                  </select>
                </div>
                {layoutVersion === "institutional-v2" && headerMode === "LOGO_ONLY" ? (
                  <p className="text-xs text-muted-foreground sm:col-span-2">Mode ini memerlukan logo terkelola. Logo default tidak dapat dihapus sampai mode label diganti.</p>
                ) : null}
                <div className="sm:col-span-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!settingsDirty || !settingsSaved || settingsMutation.isPending || hasCommittedOrUncertainBatch}
                    onClick={() => settingsMutation.mutate({ layout_version: layoutVersion, header_mode: headerMode })}
                  >
                    {settingsMutation.isPending ? "Menyimpan…" : "Simpan header label"}
                  </Button>
                </div>
              </div>
            ) : null}
          </section>

          {replacementTarget && (
            <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-50/50 p-3 dark:bg-amber-950/20" hidden={activeView !== "print"}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Label pengganti · {replacementTarget.asset_manifest.map(({ asset_code }) => asset_code).join(", ")}</p>
                <Button type="button" variant="ghost" size="sm" onClick={() => { setReplacementTarget(null); setReplacementSelection([]); setReplacementReason(""); }}>
                  Batal
                </Button>
              </div>
              <Label htmlFor="inventory-label-replacement-reason">Alasan penggantian (wajib)</Label>
              <Textarea
                id="inventory-label-replacement-reason"
                maxLength={240}
                rows={2}
                value={replacementReason}
                disabled={hasCommittedOrUncertainBatch}
                onChange={(event) => setReplacementReason(event.target.value)}
                placeholder="Contoh: label rusak saat pemasangan"
              />
              <fieldset className="space-y-1">
                <legend className="text-xs font-medium">Pilih aset yang perlu dicetak ulang</legend>
                {replacementTarget.asset_manifest.map((entry, index) => (
                  <label key={`${index}-${entry.id}`} className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      id={`inventory-label-replacement-asset-${index}`}
                      checked={replacementSelection.includes(index)}
                      disabled={hasCommittedOrUncertainBatch}
                      onChange={(event) => setReplacementSelection((current) =>
                        event.target.checked
                          ? [...current, index].sort((left, right) => left - right)
                          : current.filter((candidate) => candidate !== index),
                      )}
                    />
                    {entry.asset_code} · label {index + 1}
                  </label>
                ))}
              </fieldset>
              <p className="text-xs text-muted-foreground">PDF pengganti hanya memuat aset dari riwayat sumber ini.</p>
            </div>
          )}

          <section className="space-y-2 rounded-md border p-3" aria-label="Riwayat pembuatan label PDF" hidden={activeView !== "history"}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Riwayat PDF label</h3>
              <Button type="button" variant="ghost" size="sm" onClick={() => void labelHistoryQuery.refetch()} disabled={labelHistoryQuery.isFetching}>
                Perbarui
              </Button>
            </div>
            {labelHistoryQuery.isPending ? <p className="text-xs text-muted-foreground">Memuat riwayat…</p> : null}
            {labelHistoryQuery.isError ? <p role="alert" className="text-xs text-destructive">Riwayat label tidak dapat dimuat.</p> : null}
            {labelHistoryItems.length === 0 && !labelHistoryQuery.isPending ? <p className="text-xs text-muted-foreground">Belum ada PDF label yang dibuat.</p> : null}
            <div className="max-h-56 space-y-2 overflow-y-auto">
              {labelHistoryItems.map((entry) => (
                <div key={entry.id} className="rounded border bg-muted/20 p-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{entry.generation_kind === "REPLACEMENT" ? "PDF label pengganti dibuat" : "PDF label dibuat"} · {entry.template_id} · {entry.asset_manifest.length} label</span>
                    <span className="text-muted-foreground">{new Date(entry.generated_at).toLocaleString("id-ID")} · {entry.actor_id}</span>
                  </div>
                  <details className="mt-1 text-muted-foreground">
                    <summary className="cursor-pointer">Lihat {entry.asset_manifest.length} aset</summary>
                    <ol className="mt-1 max-h-32 list-decimal space-y-0.5 overflow-y-auto pl-5">
                      {entry.asset_manifest.map(({ id, asset_code }, index) => <li key={`${index}-${id}`}>{asset_code}</li>)}
                    </ol>
                  </details>
                  {entry.replacement_reason ? <p className="mt-1">Alasan: {entry.replacement_reason}</p> : null}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <span>{entry.physical_print_confirmed_at ? `Cetak fisik dikonfirmasi oleh ${entry.physical_print_confirmed_by} · ${new Date(entry.physical_print_confirmed_at).toLocaleString("id-ID")}` : "Belum dikonfirmasi sebagai cetak fisik"}</span>
                    <div className="flex flex-wrap gap-1">
                      {!entry.physical_print_confirmed_at && (
                        <Button type="button" size="sm" variant="outline" disabled={confirmPrintMutation.isPending} onClick={() => confirmPrintMutation.mutate(entry.id)}>
                          Konfirmasi cetak fisik
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="ghost" disabled={isGenerating} onClick={() => { setReplacementTarget(entry); setReplacementSelection(entry.asset_manifest.map((_, index) => index)); setReplacementReason(""); setErrorMsg(""); setFitDiagnostics([]); }}>
                        Buat label pengganti
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {labelHistoryQuery.hasNextPage && (
              <Button type="button" size="sm" variant="outline" onClick={() => void labelHistoryQuery.fetchNextPage()} disabled={labelHistoryQuery.isFetchingNextPage}>
                {labelHistoryQuery.isFetchingNextPage ? "Memuat…" : "Muat riwayat lebih lama"}
              </Button>
            )}
          </section>

          {/* Visual Starting Position Picker */}
          <div hidden={activeView !== "print"}>
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold">
                Posisi Awal Stiker (Klik slot untuk mulai cetak dari posisi tersebut):
              </Label>
              <span className="text-xs font-mono text-muted-foreground">
                Slot #{startingIndex + 1}
              </span>
            </div>

            <div
              className="mt-2 grid gap-1.5 rounded-md border bg-muted/20 p-2.5 max-h-56 overflow-y-auto"
              style={{
                gridTemplateColumns: `repeat(${activeTemplate.columns}, minmax(0, 1fr))`,
              }}
            >
              {activeTemplate.slots.map((slot) => {
                const idx = slot.index;
                const isSelectedStart = idx === startingIndex;
                const isUsedBefore = idx < startingIndex;
                const isFilledInThisBatch = idx >= startingIndex && idx < startingIndex + printAssetIds.length;

                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => { if (!hasCommittedOrUncertainBatch) { setFitDiagnostics([]); setStartingIndex(idx); } }}
                    disabled={hasCommittedOrUncertainBatch}
                    className={`flex h-9 flex-col items-center justify-center rounded border text-xs font-mono font-medium transition-all ${
                      isSelectedStart
                        ? "border-primary bg-primary text-primary-foreground shadow-sm ring-2 ring-primary ring-offset-1"
                        : isFilledInThisBatch
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : isUsedBefore
                            ? "border-dashed border-muted-foreground/30 bg-muted/50 text-muted-foreground/50 line-through"
                            : "border-border bg-background hover:border-primary/50"
                    }`}
                  >
                    <span>#{idx + 1}</span>
                    <span className="text-[9px] font-sans">
                      {isSelectedStart ? "Awal" : isFilledInThisBatch ? "Isi" : isUsedBefore ? "Lewat" : "Kosong"}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Slot sebelum posisi awal ditandai sebagai stiker yang sudah terpakai pada lembaran fisik Anda.
            </p>
          </div>

          {/* Calibration & Ink Options */}
          <div className="rounded-lg border bg-muted/10 p-3 space-y-3" aria-label="Kalibrasi Margin Printer (+X kanan, +Y atas)" hidden={activeView !== "calibration"}>
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-foreground">
                Kalibrasi Margin Printer (+X kanan, +Y atas)
              </div>
              <div className="flex gap-1.5">
                <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={handleResetCalibration} disabled={hasCommittedOrUncertainBatch}>
                  Reset Kalibrasi
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={handleCalibrationPdf}
                  disabled={isGenerating}
                >
                  Lembar Kalibrasi PDF
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="cal-x" className="text-xs">Offset Horizontal X (mm)</Label>
                <Input
                  id="cal-x"
                  type="number"
                  step="0.5"
                  min={-25}
                  max={25}
                  value={offsetX}
                  onChange={(e) => { setFitDiagnostics([]); setOffsetX(parseFloat(e.target.value) || 0); }}
                  disabled={hasCommittedOrUncertainBatch}
                  className="h-8 text-xs font-mono"
                  placeholder="0.0"
                />
              </div>
              <div>
                <Label htmlFor="cal-y" className="text-xs">Offset Vertikal Y (mm)</Label>
                <Input
                  id="cal-y"
                  type="number"
                  step="0.5"
                  min={-25}
                  max={25}
                  value={offsetY}
                  onChange={(e) => { setFitDiagnostics([]); setOffsetY(parseFloat(e.target.value) || 0); }}
                  disabled={hasCommittedOrUncertainBatch}
                  className="h-8 text-xs font-mono"
                  placeholder="0.0"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  id="mono-chk"
                  type="checkbox"
                  checked={monochrome}
                  disabled={hasCommittedOrUncertainBatch}
                  onChange={(e) => { setFitDiagnostics([]); setMonochrome(e.target.checked); }}
                  className="rounded border-gray-300"
                />
                Mode Hemat Tinta (Monokrom)
              </label>

              {activeTemplate.supportsCuttingGuides && (
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    id="cut-guides-chk"
                    type="checkbox"
                    checked={cuttingGuides}
                  disabled={hasCommittedOrUncertainBatch}
                    onChange={(e) => { setFitDiagnostics([]); setCuttingGuides(e.target.checked); }}
                    className="rounded border-gray-300"
                  />
                  Tampilkan Garis Bantu Potong
                </label>
              )}
            </div>

            <p className="text-[11px] text-muted-foreground border-t pt-2">
              Penting: Cetak pada skala <strong>100% (Actual Size)</strong>, matikan <em>Fit to Page</em>, dan pastikan ukuran kertas printer sesuai template ({activeTemplate.pageWidthMm.toFixed(1)} × {activeTemplate.pageHeightMm.toFixed(1)} mm).
            </p>
          </div>
        </div>

        {activeView === "print" && currentLabelVisualPreview && (
          <section aria-label="Pratinjau visual label" className="min-w-0 space-y-2 border-t pt-3 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
            <p className="text-xs text-muted-foreground">
              Periksa PDF ini. Unduhan final hanya dapat dibuat selama isi label masih sesuai dengan pratinjau.
            </p>
            <iframe
              title="Pratinjau visual PDF label"
              src={currentLabelVisualPreview.url}
              className="h-[55vh] min-h-72 w-full rounded border bg-white"
            />
          </section>
        )}
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
          <div className="text-xs text-muted-foreground">
            {activeView === "print" && currentBatch
              ? `Batch ${activeBatchIndex + 1}/${activeBatches.length} · ${printAssetIds.length} label · ${totalPages} lembar; total rencana ${printManifest.length} label / ${plannedPageCount} lembar`
              : activeView === "print" && batchPlan && activeBatchIndex >= activeBatches.length
                ? `${printManifest.length} label selesai dibuat dalam ${activeBatches.length} batch.`
                : activeView === "print" ? "Pilih cakupan aset untuk memulai." : ""}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => { setLabelVisualPreview(null); onClose(); }}>
              Tutup
            </Button>
            {activeView === "print" && <Button
              type="button"
              variant="outline"
              onClick={() => handleGeneratePdf("download")}
              disabled={isGenerating || selectionPending || !selectionRequestIsCurrent || Boolean(selectionError) || !currentBatch || Boolean(batchPlanResult.error) || !currentLabelVisualPreview || settingsDirty || settingsMutation.isPending || !settingsSaved || Boolean(replacementTarget && !replacementReason.trim()) || (currentBatchOutcome?.status === "UNCERTAIN" && !uncertainRetryAuthorized)}
            >
              {currentBatch ? `Buat & unduh batch ${activeBatchIndex + 1}` : "Semua batch selesai"}
            </Button>}
            {activeView === "print" && <Button
              type="button"
              onClick={() => handleGeneratePdf("preview")}
              disabled={isGenerating || selectionPending || !selectionRequestIsCurrent || Boolean(selectionError) || !currentBatch || Boolean(batchPlanResult.error) || settingsDirty || settingsMutation.isPending || !settingsSaved || Boolean(replacementTarget && !replacementReason.trim()) || (currentBatchOutcome?.status === "UNCERTAIN" && !uncertainRetryAuthorized)}
              className="gap-1.5"
            >
              <Printer className="size-4" />
              {isGenerating ? "Menyusun PDF…" : `Pratinjau batch ${activeBatchIndex + 1}`}
            </Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
