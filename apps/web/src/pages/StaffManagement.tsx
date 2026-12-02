import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppLink as Link } from '../components/AppLink';
import { directoryHref, staffDirectorySearch } from "../lib/router/directory-search";
import { useUrlSearchParams as useSearchParams } from '../lib/router/search';
import { Download, Search } from "lucide-react";
import { createSchoolUnit, downloadStaffExcel, fetchJenjangOptions, fetchSchoolUnits, fetchStaff, fetchStaffAnalytics, fetchStaffPositions, updateSchoolUnit } from "../api/staff";
import { useAuth } from "../context/AuthContext";
import { PageHeader } from "../components/common/page-header";
import { DataTable, DataTableBody, DataTableCell, DataTableContainer, DataTableHead, DataTableHeader, DataTableRow } from "../components/common/data-table";
import { EmptyState, ErrorState, LoadingState } from "../components/common/state-message";
import { Badge } from "../components/ui/badge";
import { Button, buttonVariants } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { NativeSelect } from "../components/ui/native-select";
import { queryKeys } from "../lib/query/queryKeys";
import { getPageApiError } from "../lib/api/errors";
import { isApiError } from "../lib/api/errors";
import { schoolLocalDate } from "../lib/school-date";

const statusLabels = { ACTIVE: "Active", FORMER: "Former", ALL: "All" } as const;
function serviceLabel(member: { service_years: number | null; service_months: number | null }) { return member.service_years === null ? "—" : `${member.service_years}y ${member.service_months || 0}m`; }
function saveBlob(blob: Blob, filename: string) { const href = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = href; anchor.download = filename; anchor.click(); URL.revokeObjectURL(href); }

export default function StaffManagement() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [url, setUrl] = useSearchParams();
  const context = staffDirectorySearch(url);
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  const [includeSensitive, setIncludeSensitive] = useState(false);
  const [newUnitName, setNewUnitName] = useState("");
  const [newUnitReason, setNewUnitReason] = useState("");
  const [unitDrafts, setUnitDrafts] = useState<Record<number, { name: string; status: "ACTIVE" | "INACTIVE"; expected_version: number; reason: string }>>({});
  const [unitVersionConflicts, setUnitVersionConflicts] = useState<Record<number, true>>({});
  const status = context.get("employment_status") || "ACTIVE";
  const [jobTitle, setJobTitle] = useState(() => url.get("job_title") ?? "");
  const dapodik = context.get("dapodik_status") || "";
  const jenjangId = context.get("jenjang_id") || "";
  const schoolUnitId = context.get("school_unit_id") || "";
  const nuptk = context.get("has_nuptk") || "";
  const positionId = context.get("position_id") || "";
  const joinedFrom = context.get("joined_from") || "";
  const joinedTo = context.get("joined_to") || "";
  const page = Math.max(1, Number(context.get("page") || "1"));
  const sortBy = context.get("sort_by") || "name";
  const sortDirection = context.get("sort_direction") || "asc";
  const filters = { search: search || undefined, status, job_title: jobTitle || undefined, position_id: positionId ? Number(positionId) : undefined, joined_from: joinedFrom || undefined, joined_to: joinedTo || undefined, dapodik_status: dapodik || undefined, jenjang_id: jenjangId ? Number(jenjangId) : undefined, school_unit_id: schoolUnitId ? Number(schoolUnitId) : undefined, has_nuptk: nuptk ? nuptk === "true" : undefined, page, page_size: 50, sort_by: sortBy, sort_direction: sortDirection as "asc" | "desc" };
  const staff = useQuery({ queryKey: queryKeys.staff.list(filters), queryFn: () => fetchStaff(filters) });
  const jenjangs = useQuery({ queryKey: queryKeys.academicMasters.jenjangs, queryFn: fetchJenjangOptions });
  const schoolUnits = useQuery({ queryKey: queryKeys.staff.schoolUnits, queryFn: fetchSchoolUnits });
  const positions = useQuery({ queryKey: queryKeys.staff.positions("ALL"), queryFn: () => fetchStaffPositions("ALL") });
  const analytics = useQuery({ queryKey: queryKeys.staff.analytics(), queryFn: () => fetchStaffAnalytics(), enabled: can("view_staff_analytics") });
  const counts = staff.data?.counts || { ACTIVE: 0, FORMER: 0, ALL: 0 };
  const setFilter = (key: string, value: string) => { const next = new URLSearchParams(context); if (value) next.set(key, value); else next.delete(key); if (key !== "page") next.delete("page"); setUrl(next); };
  const resetSearchPage = () => {
    if (!context.has("page") && !url.has("job_title")) return;
    const next = new URLSearchParams(context);
    next.delete("page");
    setUrl(next, { replace: true });
  };
  const hasFilters = Boolean(search.trim() || jobTitle.trim() || dapodik || jenjangId || schoolUnitId || nuptk || positionId || joinedFrom || joinedTo);
  const refreshUnits = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.staff.schoolUnits }),
    queryClient.invalidateQueries({ queryKey: queryKeys.inventory.schoolUnits() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.staff.lists }),
    queryClient.invalidateQueries({ queryKey: queryKeys.staff.details }),
    queryClient.invalidateQueries({ queryKey: queryKeys.staff.histories }),
  ]);
  const createUnitMutation = useMutation({ mutationFn: () => createSchoolUnit({ name: newUnitName, reason: newUnitReason }), onSuccess: () => { setNewUnitName(""); setNewUnitReason(""); return refreshUnits(); } });
  const updateUnitMutation = useMutation({ mutationFn: ({ id, body }: { id: number; body: { name: string; status: "ACTIVE" | "INACTIVE"; expected_version: number; reason: string } }) => updateSchoolUnit(id, body), onSuccess: (_result, { id }) => { setUnitDrafts((current) => { const next = { ...current }; delete next[id]; return next; }); setUnitVersionConflicts((current) => { const next = { ...current }; delete next[id]; return next; }); return refreshUnits(); }, onError: (error, { id }) => { if (isApiError(error) && error.status === 409 && error.message.startsWith("School unit changed since it was opened")) { setUnitVersionConflicts((current) => ({ ...current, [id]: true })); return Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.staff.schoolUnits }), queryClient.invalidateQueries({ queryKey: queryKeys.inventory.schoolUnits() })]); } } });
  const unitDraft = (unit: { id: number; name: string; status: "ACTIVE" | "INACTIVE"; version: number }) => unitDrafts[unit.id] ?? { name: unit.name, status: unit.status, expected_version: unit.version, reason: "" };
  const updateUnitDraft = (unit: { id: number; name: string; status: "ACTIVE" | "INACTIVE"; version: number }, changes: Partial<{ name: string; status: "ACTIVE" | "INACTIVE"; reason: string }>) => setUnitDrafts((current) => ({ ...current, [unit.id]: { ...(current[unit.id] ?? unitDraft(unit)), ...changes } }));
  const unitMutationError = createUnitMutation.error || updateUnitMutation.error;
  const exportWorkbook = async () => { setExporting(true); try { saveBlob(await downloadStaffExcel({ ...filters, status, include_sensitive: includeSensitive }), `employee-directory-${schoolLocalDate()}.xlsx`); } catch (error) { window.alert(getPageApiError(error, "Employee export could not be downloaded.")); } finally { setExporting(false); } };
  return <div className="space-y-4">
    <PageHeader title="Employees" description="Browse staff profiles, review employment history, and manage the employee source workbook." actions={<div className="flex flex-wrap items-center gap-2">{can("manage_staff") && <Link className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 py-2 text-sm font-bold text-primary-foreground" to={directoryHref("/staff/new", context)}>Add employee</Link>}{can("import_staff") && <Link className="inline-flex min-h-10 items-center rounded-md border border-border px-4 py-2 text-sm font-bold" to="/staff/import">Import workbook</Link>}{can("view_staff_analytics") && <Link className="inline-flex min-h-10 items-center rounded-md border border-border px-4 py-2 text-sm font-bold" to="/staff/analytics">Analytics</Link>}{can("export_sensitive_staff_fields") && <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={includeSensitive} onChange={(event) => setIncludeSensitive(event.target.checked)} />Include sensitive fields</label>}{can("export_staff") && <Button variant="outline" onClick={() => void exportWorkbook()} disabled={exporting}><Download className="size-4" />{exporting ? "Exporting…" : "Export XLSX"}</Button>}</div>} />
    <div role="group" className="grid grid-cols-3 gap-2" aria-label="Employment status filters">{(Object.keys(statusLabels) as Array<keyof typeof statusLabels>).map((key) => <button key={key} type="button" aria-pressed={status === key} onClick={() => setFilter("employment_status", key === "ACTIVE" ? "" : key)} className={`rounded-sm border px-3 py-2 text-left text-sm transition-colors ${status === key ? "border-brand bg-brand/10 ring-2 ring-brand/20" : "border-border bg-surface hover:bg-surface-muted"}`}><span className="block font-semibold">{statusLabels[key]}</span><span className="text-xs tabular-nums text-muted-foreground">{staff.data ? counts[key] : staff.isPending ? "…" : "Unavailable"}</span></button>)}</div>
    <Card><CardContent className="grid grid-cols-2 items-end gap-3 p-3 sm:grid-cols-3 lg:grid-cols-5 [&_input]:h-10 [&_select]:h-10">
      <div className="col-span-2 sm:col-span-1"><Label htmlFor="staff-search">Search employees</Label><div className="relative mt-1"><Search aria-hidden="true" className="absolute left-3 top-3 size-4 text-muted-foreground" /><Input id="staff-search" className="pl-9" placeholder="Name, ID or NIP" value={search} onChange={(event) => { setSearch(event.target.value); resetSearchPage(); }} /></div></div>
      <div><Label htmlFor="staff-jenjang">Jenjang</Label><NativeSelect className="mt-1" id="staff-jenjang" value={jenjangId} onChange={(event) => setFilter("jenjang_id", event.target.value)}><option value="">All jenjang</option>{(jenjangs.data || []).filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</NativeSelect></div>
      <div><Label htmlFor="staff-school-unit">Current school unit</Label><NativeSelect className="mt-1" id="staff-school-unit" value={schoolUnitId} onChange={(event) => setFilter("school_unit_id", event.target.value)}><option value="">All school units</option>{(schoolUnits.data || []).map((item) => <option key={item.id} value={item.id}>{item.name}{item.status === "INACTIVE" ? " (inactive)" : ""}</option>)}</NativeSelect></div>
      <div><Label htmlFor="staff-dapodik">DAPODIK status</Label><NativeSelect className="mt-1" id="staff-dapodik" value={dapodik} onChange={(event) => setFilter("dapodik_status", event.target.value)}><option value="">All DAPODIK</option><option value="ACTIVE">Active</option><option value="NOT_REGISTERED">Not registered</option><option value="SUBMITTED_OR_COMPLETED">Submitted / completed</option><option value="UNKNOWN">Unknown</option></NativeSelect></div>
      <div><Label htmlFor="staff-nuptk">NUPTK availability</Label><NativeSelect className="mt-1" id="staff-nuptk" value={nuptk} onChange={(event) => setFilter("has_nuptk", event.target.value)}><option value="">Any NUPTK state</option><option value="true">Has NUPTK</option><option value="false">Missing NUPTK</option></NativeSelect></div>
      <div className="lg:col-span-2"><Label htmlFor="staff-job-title">Position title</Label><Input className="mt-1" id="staff-job-title" placeholder="Filter by position title" value={jobTitle} onChange={(event) => { setJobTitle(event.target.value); resetSearchPage(); }} /></div>
      <div><Label htmlFor="staff-position">Mapped position</Label><NativeSelect className="mt-1" id="staff-position" value={positionId} onChange={(event) => setFilter("position_id", event.target.value)}><option value="">Any mapped position</option>{(positions.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.normalized_title}</option>)}</NativeSelect></div>
      <div><Label htmlFor="staff-joined-from">Joined from</Label><Input className="mt-1" id="staff-joined-from" type="date" value={joinedFrom} onChange={(event) => setFilter("joined_from", event.target.value)} /></div>
      <div><Label htmlFor="staff-joined-to">Joined through</Label><Input className="mt-1" id="staff-joined-to" type="date" value={joinedTo} onChange={(event) => setFilter("joined_to", event.target.value)} /></div>
      <div><Label htmlFor="staff-sort">Sort by</Label><NativeSelect className="mt-1" id="staff-sort" value={sortBy} onChange={(event) => setFilter("sort_by", event.target.value)}><option value="name">Name</option><option value="employee_code">Employee code</option><option value="start_date">Start date</option><option value="position">Position</option><option value="status">Status</option></NativeSelect></div>
      <div><Label htmlFor="staff-sort-direction">Sort direction</Label><NativeSelect className="mt-1" id="staff-sort-direction" value={sortDirection} onChange={(event) => setFilter("sort_direction", event.target.value)}><option value="asc">Ascending</option><option value="desc">Descending</option></NativeSelect></div>
    </CardContent></Card>
    {staff.isPending ? <LoadingState title="Loading employee directory" /> : staff.isError ? <ErrorState title="Employee directory unavailable" description={staff.error.message} /> : !staff.data?.items.length ? <EmptyState title={hasFilters ? "No employees match these filters" : status !== "ALL" ? `No ${status === "ACTIVE" ? "active" : "former"} employees` : "No employee records found"} description={hasFilters ? "Adjust the search or filters to see more records." : undefined} /> : <>
      <DataTableContainer role="region" aria-label="Employee directory results" tabIndex={0} className="focus-visible:outline-offset-2"><DataTable><DataTableHeader><DataTableRow><DataTableHead>Name</DataTableHead><DataTableHead>Employee code</DataTableHead><DataTableHead>Status</DataTableHead><DataTableHead>Jenjang</DataTableHead><DataTableHead>Position</DataTableHead><DataTableHead>NIP</DataTableHead><DataTableHead>NUPTK</DataTableHead><DataTableHead>DAPODIK</DataTableHead><DataTableHead>Start date</DataTableHead><DataTableHead className="text-right">Tenure</DataTableHead><DataTableHead>Actions</DataTableHead></DataTableRow></DataTableHeader><DataTableBody>{staff.data.items.map((member) => <DataTableRow key={member.id}><DataTableCell className="min-w-36 max-w-64 break-words"><Link className="font-semibold text-brand hover:underline" to={directoryHref(`/staff/${member.id}`, context)}>{member.full_name}</Link></DataTableCell><DataTableCell className="min-w-28 max-w-48 break-words">{member.source_staff_id || "—"}</DataTableCell><DataTableCell><Badge variant={member.employment_status === "ACTIVE" ? "success" : member.employment_status === "FORMER" ? "secondary" : "warning"}>{member.employment_status.replaceAll("_", " ")}</Badge></DataTableCell><DataTableCell><div className="flex flex-wrap gap-1">{member.jenjangs.length ? member.jenjangs.map((item) => <Badge key={item.id} variant="information">{item.name}</Badge>) : <span>—</span>}</div></DataTableCell><DataTableCell>{member.job_title || "—"}</DataTableCell><DataTableCell className="font-mono tabular-nums">{member.nip || "—"}</DataTableCell><DataTableCell>{member.has_nuptk ? "Available" : "Missing"}</DataTableCell><DataTableCell>{member.dapodik_status.replaceAll("_", " ")}</DataTableCell><DataTableCell className="whitespace-nowrap tabular-nums">{member.employment_start_date || "—"}</DataTableCell><DataTableCell className="whitespace-nowrap text-right tabular-nums">{serviceLabel(member)}</DataTableCell><DataTableCell className="whitespace-nowrap">{can("manage_staff") && <Link className={buttonVariants({ variant: "outline", size: "sm" })} to={directoryHref(`/staff/${member.id}/edit`, context)}>Edit</Link>}</DataTableCell></DataTableRow>)}</DataTableBody></DataTable></DataTableContainer>
      <nav className="flex flex-wrap items-center justify-between gap-3" aria-label="Employee list pages"><p className="text-sm text-muted-foreground">{staff.data.total} employees · Page {staff.data.page} of {Math.max(1, staff.data.total_pages)}</p><div className="flex gap-2"><Button variant="outline" disabled={page <= 1} onClick={() => setFilter("page", String(page - 1))}>Previous</Button><Button variant="outline" disabled={page >= staff.data.total_pages} onClick={() => setFilter("page", String(page + 1))}>Next</Button></div></nav>
    </>}
    {can("view_staff_analytics") && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Employee workforce indicators">
      {[...[ ["Employees", analytics.data?.workforce.total], ["Active", analytics.data?.workforce.active], ["Former", analytics.data?.workforce.former], ["Teaching", analytics.data?.workforce.teaching], ["Non-teaching", analytics.data?.workforce.non_teaching] ]].map(([label, value]) => <Card key={String(label)}><CardContent className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{analytics.isPending ? "…" : value ?? "Unavailable"}</p></CardContent></Card>)}
    </div>}
    {can("manage_staff") && <Card><CardHeader><CardTitle>School units</CardTitle><p className="text-sm text-muted-foreground">Manage stable unit names and status separately from academic jenjang.</p></CardHeader><CardContent className="space-y-4">
      {unitMutationError && <p role="alert" className="text-sm text-rose-700">{getPageApiError(unitMutationError, "School units could not be saved.")}</p>}
      {schoolUnits.isPending ? <LoadingState title="Loading school units" /> : schoolUnits.isError ? <ErrorState title="School units could not be loaded" description={schoolUnits.error.message} /> : <>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]"><div><Label htmlFor="new-school-unit">School unit name</Label><Input id="new-school-unit" value={newUnitName} onChange={(event) => setNewUnitName(event.target.value)} disabled={createUnitMutation.isPending} /></div><div><Label htmlFor="new-school-unit-reason">Reason</Label><Input id="new-school-unit-reason" value={newUnitReason} onChange={(event) => setNewUnitReason(event.target.value)} disabled={createUnitMutation.isPending} /></div><Button className="self-end" onClick={() => createUnitMutation.mutate()} disabled={createUnitMutation.isPending || !newUnitName.trim() || !newUnitReason.trim()}>{createUnitMutation.isPending ? "Saving…" : "Add unit"}</Button></div>
        {schoolUnits.data?.length ? <div className="space-y-3">{schoolUnits.data.map((unit) => { const draft = unitDraft(unit); const saving = updateUnitMutation.isPending && updateUnitMutation.variables?.id === unit.id; return <div key={unit.id} className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[1fr_1fr_1fr_auto]"><div><Label htmlFor={`school-unit-name-${unit.id}`}>Name</Label><Input id={`school-unit-name-${unit.id}`} value={draft.name} onChange={(event) => updateUnitDraft(unit, { name: event.target.value })} disabled={saving} /></div><div><Label htmlFor={`school-unit-status-${unit.id}`}>Status</Label><NativeSelect id={`school-unit-status-${unit.id}`} value={draft.status} onChange={(event) => updateUnitDraft(unit, { status: event.target.value as "ACTIVE" | "INACTIVE" })} disabled={saving}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></NativeSelect></div><div><Label htmlFor={`school-unit-reason-${unit.id}`}>Reason</Label><Input id={`school-unit-reason-${unit.id}`} value={draft.reason} onChange={(event) => updateUnitDraft(unit, { reason: event.target.value })} disabled={saving} /></div><Button className="self-end" variant="outline" onClick={() => updateUnitMutation.mutate({ id: unit.id, body: draft })} disabled={updateUnitMutation.isPending || !draft.name.trim() || !draft.reason.trim()}>{saving ? "Saving…" : "Save unit"}</Button>{unitVersionConflicts[unit.id] && <div className="sm:col-span-4 rounded-md bg-amber-50 p-3 text-sm" role="status"><p>School unit changed in another edit. Your draft is preserved. Current saved values: {unit.name} · {unit.status}. Review them before saving again.</p>{draft.expected_version !== unit.version && <Button className="mt-2" variant="outline" size="sm" onClick={() => { setUnitDrafts((current) => ({ ...current, [unit.id]: { ...(current[unit.id] ?? draft), expected_version: unit.version } })); setUnitVersionConflicts((current) => { const next = { ...current }; delete next[unit.id]; return next; }); }}>Keep draft and use current version</Button>}</div>}</div>; })}</div> : <p className="text-sm text-muted-foreground">No school units yet.</p>}
      </>}
    </CardContent></Card>}
  </div>;
}
