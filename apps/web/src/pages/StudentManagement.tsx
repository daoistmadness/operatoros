import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, flexRender, rowPaginationFeature, columnVisibilityFeature, tableFeatures, useTable } from "@tanstack/react-table";
import { AppLink as Link } from '../components/AppLink';
import { directoryHref, studentDirectorySearch } from "../lib/router/directory-search";
import { useUrlSearchParams } from "../lib/router/search";
import { Download, Plus, RotateCcw, Search, Upload } from "lucide-react";
import type { ManagedStudent, StudentFilters } from "../api/students";
import { fetchAcademicClasses, fetchAcademicGrades, fetchAcademicPrograms, fetchJenjangs } from "../api/enrollment";
import { fetchAcademicYears } from "../api/grades";
import { useCreateStudent, useStudentQuality, useStudents, useStudentTemplateExport, useStudentsCsvExport } from "../hooks/useStudentQueries";
import { PageHeader } from "../components/common/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Button, buttonVariants } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { NativeSelect } from "../components/ui/native-select";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { DataTable, DataTableBody, DataTableCell, DataTableContainer, DataTableHead, DataTableHeader, DataTableRow } from "../components/common/data-table";
import { EmptyState, ErrorState, LoadingState } from "../components/common/state-message";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { useAuth } from "../context/AuthContext";
import { queryKeys } from "../lib/query/queryKeys";
import { schoolLocalDate } from "../lib/school-date";

const features = tableFeatures({ rowPaginationFeature, columnVisibilityFeature });
const column = createColumnHelper<typeof features, ManagedStudent>();
const today = () => schoolLocalDate();
const qualityLabel = (key: string) => key.replaceAll("_", " ").replace(/^\w/, (character) => character.toUpperCase()).replace(/\b(nisn|nik)\b/gi, (acronym) => acronym.toUpperCase());

function saveBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = href; anchor.download = filename; anchor.click();
  URL.revokeObjectURL(href);
}

function AddStudentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const create = useCreateStudent();
  const [confirming, setConfirming] = useState(false);
  const [values, setValues] = useState({
    full_name: "", preferred_name: "", nipd: "", nisn: "", nik: "", birth_place: "",
    birth_date: "", gender: "", religion: "", address: "", phone: "", email: "",
    guardian_name: "", guardian_phone: "", device_identifier: "", device_source: "attendance_machine",
    device_effective_from: today(), academic_year_id: "", academic_class_id: "", enrollment_effective_from: today(), duplicate_override_reason: "",
  });
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues((current) => ({ ...current, [key]: event.target.value }));

  const submit = async () => {
    const payload = {
      identity: {
        full_name: values.full_name, preferred_name: values.preferred_name || null, nipd: values.nipd || null,
        nisn: values.nisn || null, nik: values.nik || null, birth_place: values.birth_place || null,
        birth_date: values.birth_date || null, gender: values.gender || null, religion: values.religion || null,
        student_status: "active",
      },
      contact: values.address || values.phone || values.email ? { address: values.address || null, student_phone: values.phone || null, student_email: values.email || null } : null,
      guardians: values.guardian_name ? [{ guardian_type: "guardian", name: values.guardian_name, phone: values.guardian_phone || null }] : [],
      device_identity: values.device_identifier ? { device_identifier: values.device_identifier, device_source: values.device_source, effective_from: values.device_effective_from, reason: "Assigned during manual student creation" } : null,
      enrollment: values.academic_year_id && values.academic_class_id ? { academic_year_id: Number(values.academic_year_id), academic_class_id: Number(values.academic_class_id), effective_from: values.enrollment_effective_from } : null,
      duplicate_override_reason: values.duplicate_override_reason || null,
    };
    await create.mutateAsync(payload);
    onOpenChange(false); setConfirming(false);
  };

  return <Dialog open={open} onOpenChange={(next) => { if (!create.isPending) { onOpenChange(next); setConfirming(false); } }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden max-w-3xl">
      <DialogHeader><DialogTitle>Add Student</DialogTitle><DialogDescription>Create the canonical profile first, with optional attendance device and academic enrollment.</DialogDescription></DialogHeader>
      {create.error && <Alert variant="danger"><AlertTitle>Student was not created</AlertTitle><AlertDescription>{create.error.message}</AlertDescription></Alert>}
      {!confirming ? <form id="student-create-form" aria-label="Add student details" className="mt-5 min-h-0 flex-1 space-y-6 overflow-y-auto" onSubmit={(event) => { event.preventDefault(); setConfirming(true); }}>
        <fieldset className="grid gap-4 sm:grid-cols-2"><legend className="mb-3 text-sm font-semibold text-foreground sm:col-span-2">Student identity</legend>
          <div className="sm:col-span-2"><Label htmlFor="student-full-name">Legal name</Label><Input id="student-full-name" value={values.full_name} onChange={set("full_name")} required autoFocus /></div>
          <div><Label htmlFor="student-preferred-name">Preferred name</Label><Input id="student-preferred-name" value={values.preferred_name} onChange={set("preferred_name")} /></div>
          <div><Label htmlFor="student-nipd">NIPD</Label><Input id="student-nipd" value={values.nipd} onChange={set("nipd")} /></div>
          <div><Label htmlFor="student-nisn">NISN</Label><Input id="student-nisn" inputMode="numeric" value={values.nisn} onChange={set("nisn")} /></div>
          <div><Label htmlFor="student-nik">NIK</Label><Input id="student-nik" inputMode="numeric" value={values.nik} onChange={set("nik")} /></div>
          <div><Label htmlFor="student-birth-place">Birth place</Label><Input id="student-birth-place" value={values.birth_place} onChange={set("birth_place")} /></div>
          <div><Label htmlFor="student-birth-date">Birth date</Label><Input id="student-birth-date" type="date" max={today()} value={values.birth_date} onChange={set("birth_date")} /></div>
          <div><Label htmlFor="student-gender">Gender</Label><NativeSelect id="student-gender" value={values.gender} onChange={set("gender")}><option value="">Not provided</option><option value="male">Male</option><option value="female">Female</option></NativeSelect></div>
          <div><Label htmlFor="student-religion">Religion</Label><Input id="student-religion" value={values.religion} onChange={set("religion")} /></div>
          <div className="sm:col-span-2"><Label htmlFor="student-duplicate-reason">Duplicate review reason (only when confirming a separate same-name student)</Label><Input id="student-duplicate-reason" minLength={3} value={values.duplicate_override_reason} onChange={set("duplicate_override_reason")} /></div>
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2"><legend className="mb-3 text-sm font-semibold text-foreground sm:col-span-2">Contact and guardian</legend>
          <div className="sm:col-span-2"><Label htmlFor="student-address">Address</Label><Input id="student-address" value={values.address} onChange={set("address")} /></div>
          <div><Label htmlFor="student-phone">Phone</Label><Input id="student-phone" type="tel" value={values.phone} onChange={set("phone")} /></div>
          <div><Label htmlFor="student-email">Email</Label><Input id="student-email" type="email" value={values.email} onChange={set("email")} /></div>
          <div><Label htmlFor="guardian-name">Guardian name</Label><Input id="guardian-name" value={values.guardian_name} onChange={set("guardian_name")} /></div>
          <div><Label htmlFor="guardian-phone">Guardian phone</Label><Input id="guardian-phone" type="tel" value={values.guardian_phone} onChange={set("guardian_phone")} /></div>
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2"><legend className="mb-3 text-sm font-semibold text-foreground sm:col-span-2">Attendance device (optional)</legend>
          <div><Label htmlFor="device-id">Attendance Device ID</Label><Input id="device-id" inputMode="numeric" value={values.device_identifier} onChange={set("device_identifier")} /></div>
          <div><Label htmlFor="device-effective">Effective from</Label><Input id="device-effective" type="date" value={values.device_effective_from} onChange={set("device_effective_from")} /></div>
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-3"><legend className="mb-3 text-sm font-semibold text-foreground sm:col-span-3">Academic enrollment (optional)</legend>
          <div><Label htmlFor="academic-year-id">Academic year ID</Label><Input id="academic-year-id" type="number" min="1" value={values.academic_year_id} onChange={set("academic_year_id")} /></div>
          <div><Label htmlFor="academic-class-id">Academic class ID</Label><Input id="academic-class-id" type="number" min="1" value={values.academic_class_id} onChange={set("academic_class_id")} /></div>
          <div><Label htmlFor="enrollment-effective">Effective from</Label><Input id="enrollment-effective" type="date" value={values.enrollment_effective_from} onChange={set("enrollment_effective_from")} /></div>
        </fieldset>
      </form> : <div className="mt-5 min-h-0 flex-1 space-y-4 overflow-y-auto" role="status">
        <Alert variant="information"><AlertTitle>Confirm student creation</AlertTitle><AlertDescription>Review the identity layers before saving. This operation is transactional.</AlertDescription></Alert>
        <dl className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2">
          <div><dt className="text-xs font-bold text-muted-foreground">Legal name</dt><dd className="font-bold">{values.full_name}</dd></div>
          <div><dt className="text-xs font-bold text-muted-foreground">NISN</dt><dd>{values.nisn || "Not provided"}</dd></div>
          <div><dt className="text-xs font-bold text-muted-foreground">Attendance Device ID</dt><dd>{values.device_identifier || "Not assigned"}</dd></div>
          <div><dt className="text-xs font-bold text-muted-foreground">Academic class ID</dt><dd>{values.academic_class_id || "Not enrolled"}</dd></div>
        </dl>
      </div>}
      <DialogFooter className="shrink-0 border-t border-border bg-surface pt-4">
        {confirming && <Button variant="outline" onClick={() => setConfirming(false)} disabled={create.isPending}>Back</Button>}
        <Button type={confirming ? "button" : "submit"} form={confirming ? undefined : "student-create-form"} onClick={confirming ? submit : undefined} disabled={create.isPending || !values.full_name.trim()}>{create.isPending ? "Creating student…" : confirming ? "Confirm and create" : "Review student"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export default function StudentManagement() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [params, setParams] = useUrlSearchParams();
  const context = useMemo(() => studentDirectorySearch(params), [params]);
  const status = context.get("status") ?? "";
  const nisn = context.get("nisn_status");
  const nisnStatus = nisn === "inputted" || nisn === "not_inputted" ? nisn : "";
  const nikStatus = context.get("nik_verification_status") ?? "";
  const kkStatus = context.get("kk_verification_status") ?? "";
  const dapodikStatus = context.get("dapodik_status") ?? "";
  const device = context.get("device_linked") ?? "";
  const jenjangId = context.get("jenjang_id") ?? "";
  const programId = context.get("program_id") ?? "";
  const gradeId = context.get("grade_id") ?? "";
  const academicYearId = context.get("academic_year_id") ?? "";
  const classId = context.get("class_id") ?? "";
  const page = Number(context.get("page") ?? "1");
  const hasFilters = Boolean(search.trim()) || Array.from(context.keys()).some((key) => key !== "page");

  const setFilter = (key: string, value: string, reset: string[] = []) => {
    const next = new URLSearchParams(context);
    reset.forEach((dependent) => next.delete(dependent));
    if (key !== "page") next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };
  const clearFilters = () => {
    setSearch("");
    const next = new URLSearchParams(params);
    for (const key of context.keys()) next.delete(key);
    setParams(next);
  };
  const [addOpen, setAddOpen] = useState(false);
  const filters: StudentFilters = { nisn_status: nisnStatus || undefined, nik_verification_status: nikStatus || undefined, kk_verification_status: kkStatus || undefined, dapodik_status: dapodikStatus || undefined, search: search || undefined, status: status || undefined, academic_year_id: Number(academicYearId) || undefined, jenjang_id: Number(jenjangId) || undefined, program_id: Number(programId) || undefined, grade_id: Number(gradeId) || undefined, class_id: Number(classId) || undefined, device_linked: device === "linked" ? true : device === "unlinked" ? false : undefined, page, page_size: 25 };
  const students = useStudents(filters);
  const quality = useStudentQuality();
  const exporter = useStudentTemplateExport();
  const csvExporter = useStudentsCsvExport();
  const jenjangs = useQuery({ queryKey: queryKeys.academicMasters.jenjangs, queryFn: fetchJenjangs });
  const programs = useQuery({ queryKey: queryKeys.academicMasters.programs, queryFn: fetchAcademicPrograms });
  const grades = useQuery({ queryKey: queryKeys.academicMasters.grades, queryFn: fetchAcademicGrades });
  const years = useQuery({ queryKey: queryKeys.academicMasters.years, queryFn: fetchAcademicYears });
  const classes = useQuery({ queryKey: queryKeys.academicMasters.classes, queryFn: fetchAcademicClasses });
  const visiblePrograms = (programs.data || []).filter((item) => item.active && (!jenjangId || item.jenjang_id === Number(jenjangId)));
  const visibleGrades = (grades.data || []).filter((item) => item.active && (!jenjangId || item.jenjang_id === Number(jenjangId)) && (!programId || item.program_id === Number(programId)));
  const visibleClasses = (classes.data || []).filter((item) => item.active && (!academicYearId || item.academic_year_id === Number(academicYearId)) && (!gradeId || item.grade_id === Number(gradeId)));
  const columns = useMemo(() => column.columns([
    column.accessor("full_name", { header: "Student", cell: ({ row }) => <div className="min-w-40 max-w-56 break-words"><Link className="font-semibold text-brand hover:underline" to={directoryHref(`/students/${row.original.id}`, context)}>{row.original.full_name}</Link>{row.original.preferred_name && <p className="text-xs text-muted-foreground">{row.original.preferred_name}</p>}</div> }),
    column.accessor("nipd_masked", { header: "NIPD", cell: (info) => <span className="whitespace-nowrap font-mono tabular-nums">{info.getValue() || "—"}</span> }),
    column.accessor("nisn_masked", { header: "NISN", cell: (info) => <span className="whitespace-nowrap font-mono tabular-nums">{info.getValue() || "—"}</span> }),
    column.accessor("current_jenjang", { header: "Jenjang", cell: (info) => info.getValue() || "—" }),
    column.accessor("current_programme", { header: "Programme", cell: (info) => info.getValue() || "—" }),
    column.accessor("current_grade", { header: "Grade", cell: (info) => info.getValue() || "—" }),
    column.accessor("current_class", { header: "Class", cell: ({ row }) => <div>{row.original.current_class || "—"}<p className="text-xs text-muted-foreground">{row.original.academic_year || "No enrollment"}</p></div> }),
    column.accessor("device_identifier_masked", { header: "Device ID", cell: (info) => info.getValue() || <Badge variant="warning">Unlinked</Badge> }),
    column.accessor("profile_completeness", { header: "Profile", cell: (info) => <span className="whitespace-nowrap tabular-nums">{info.getValue()}%</span> }),
    column.accessor("student_status", { header: "Status", cell: (info) => <Badge variant={info.getValue() === "active" ? "success" : "secondary"}>{info.getValue().replaceAll("_", " ")}</Badge> }),
    column.accessor("nik_verification_status", { header: "NIK Verif", cell: (info) => { const v = info.getValue() || "UNVERIFIED"; return <Badge variant={v === "VERIFIED" ? "success" : v === "NEEDS_CORRECTION" ? "danger" : "secondary"}>{v.replaceAll("_", " ")}</Badge>; } }),
    column.accessor("kk_verification_status", { header: "KK Verif", cell: (info) => { const v = info.getValue() || "UNVERIFIED"; return <Badge variant={v === "VERIFIED" ? "success" : v === "NEEDS_CORRECTION" ? "danger" : "secondary"}>{v.replaceAll("_", " ")}</Badge>; } }),
    column.accessor("dapodik_status", { header: "DAPODIK", cell: (info) => { const v = info.getValue() || "NOT_STARTED"; return <Badge variant={v === "SYNCHRONIZED" ? "success" : v === "NEEDS_CORRECTION" ? "danger" : v === "ENTERED" ? "information" : "secondary"}>{v.replaceAll("_", " ")}</Badge>; } }),
    column.accessor("quality_flags", { header: "Data quality", cell: (info) => info.getValue().length ? <Badge variant="warning">{info.getValue().length} item(s)</Badge> : <Badge variant="success">Complete</Badge> }),
    column.display({ id: "actions", header: "Actions", cell: ({ row }) => <Link className={buttonVariants({ variant: "outline", size: "sm" })} to={directoryHref(`/students/${row.original.id}`, context)}>Open profile</Link> }),
  ]), [context]);
  const table = useTable({ features, data: students.data?.items || [], columns, manualPagination: true, pageCount: students.data?.total_pages || 0 });
  const exportTemplate = async () => { const blob = await exporter.mutateAsync(); saveBlob(blob, "operatoros-student-update.xlsx"); };
  const exportCsv = async () => { const blob = await csvExporter.mutateAsync(filters); saveBlob(blob, "operatoros-students.csv"); };

  return <div className="space-y-6">
    <PageHeader className="lg:flex-col 2xl:flex-col" title="Student Management" description="Manage student profiles, current placement, and enrollment history." actions={can("create_student") ? <><Button variant="outline" onClick={exportCsv} disabled={csvExporter.isPending}><Download className="size-4" />Export CSV</Button><Button variant="outline" onClick={exportTemplate} disabled={exporter.isPending}><Download className="size-4" />Export update template</Button>{can("import_student_roster") && <Button variant="outline" onClick={() => { window.location.href = "/upload"; }}><Upload className="size-4" />Import students</Button>}<Button onClick={() => setAddOpen(true)}><Plus className="size-4" />Add student</Button></> : undefined} />
    <Tabs defaultValue="all">
      <TabsList className="max-w-full overflow-x-auto"><TabsTrigger value="all">All Students</TabsTrigger><TabsTrigger value="quality">Data Quality</TabsTrigger><TabsTrigger value="history">Import / Update History</TabsTrigger></TabsList>
      <TabsContent value="all" className="space-y-4">
        <Card>{hasFilters && <CardHeader className="flex-row items-center justify-end gap-3 px-3 pb-0 pt-3"><h2 className="sr-only">Student filters</h2><Button variant="ghost" size="sm" className="min-h-8 px-2 text-muted-foreground" onClick={clearFilters}><RotateCcw aria-hidden="true" className="size-4" />Clear filters</Button></CardHeader>}<CardContent className="grid min-w-0 grid-cols-2 items-end gap-2 p-3 sm:grid-cols-3 lg:grid-cols-4 [&_input]:h-10 [&_select]:h-10">
          <div className="relative col-span-2 min-w-0 sm:col-span-1"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-search">Search students</Label><Search aria-hidden="true" className="absolute left-3 top-9 size-4 text-muted-foreground" /><Input id="student-search" className="pl-9" placeholder="Name, NIPD, NISN, Device ID" value={search} onChange={(event) => { setSearch(event.target.value); if (context.has("page")) setParams((current) => { current.delete("page"); return current; }, { replace: true }); }} /></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-status-filter">Student status</Label><NativeSelect id="student-status-filter" value={status} onChange={(event) => { setFilter("status", event.target.value); }}><option value="">All statuses</option><option value="active">Active</option><option value="pending_review">Pending review</option><option value="inactive">Inactive</option><option value="graduated">Graduated</option></NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-nisn-status-filter">NISN input status</Label><NativeSelect id="student-nisn-status-filter" aria-label="NISN input status" value={nisnStatus} onChange={(event) => { setFilter("nisn_status", event.target.value); }}><option value="">All</option><option value="inputted">Inputted</option><option value="not_inputted">Not Inputted</option></NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-nik-filter">NIK verification</Label><NativeSelect id="student-nik-filter" aria-label="NIK verification status" value={nikStatus} onChange={(event) => { setFilter("nik_verification_status", event.target.value); }}><option value="">All NIK</option><option value="VERIFIED">Verified</option><option value="NEEDS_CORRECTION">Needs Correction</option><option value="UNVERIFIED">Unverified</option></NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-kk-filter">KK verification</Label><NativeSelect id="student-kk-filter" aria-label="KK verification status" value={kkStatus} onChange={(event) => { setFilter("kk_verification_status", event.target.value); }}><option value="">All KK</option><option value="VERIFIED">Verified</option><option value="NEEDS_CORRECTION">Needs Correction</option><option value="UNVERIFIED">Unverified</option></NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-dapodik-filter">DAPODIK status</Label><NativeSelect id="student-dapodik-filter" aria-label="DAPODIK status" value={dapodikStatus} onChange={(event) => { setFilter("dapodik_status", event.target.value); }}><option value="">All DAPODIK</option><option value="SYNCHRONIZED">Synchronized</option><option value="ENTERED">Entered</option><option value="PENDING_EXTERNAL_PROCESSING">Pending Processing</option><option value="NEEDS_CORRECTION">Needs Correction</option><option value="NOT_STARTED">Not Started</option></NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-device-filter">Device link status</Label><NativeSelect id="student-device-filter" value={device} onChange={(event) => { setFilter("device_linked", event.target.value); }}><option value="">All device links</option><option value="linked">Device linked</option><option value="unlinked">Device unlinked</option></NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-year-filter">Academic year</Label><NativeSelect id="student-year-filter" value={academicYearId} onChange={(event) => { setFilter("academic_year_id", event.target.value, ["class_id"]); }}><option value="">All academic years</option>{(years.data || []).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-jenjang-filter">Jenjang</Label><NativeSelect id="student-jenjang-filter" value={jenjangId} onChange={(event) => { setFilter("jenjang_id", event.target.value, ["program_id", "grade_id"]); }}><option value="">All Jenjang</option>{(jenjangs.data || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-program-filter">Programme</Label><NativeSelect id="student-program-filter" value={programId} onChange={(event) => { setFilter("program_id", event.target.value, ["grade_id"]); }}><option value="">All programmes</option>{visiblePrograms.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-grade-filter">Grade</Label><NativeSelect id="student-grade-filter" value={gradeId} onChange={(event) => { setFilter("grade_id", event.target.value); }}><option value="">All grades</option>{visibleGrades.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</NativeSelect></div>
          <div className="min-w-0"><Label className="mb-1 block text-sm font-semibold text-muted-foreground" htmlFor="student-class-filter">Class</Label><NativeSelect id="student-class-filter" value={classId} onChange={(event) => { setFilter("class_id", event.target.value); }}><option value="">All classes</option>{visibleClasses.map((item) => <option key={item.id} value={item.id}>{item.class_name}</option>)}</NativeSelect></div>
        </CardContent></Card>
        {students.isPending ? <LoadingState title="Loading students" /> : students.isError ? <ErrorState title="Students could not be loaded" description={students.error.message} /> : !students.data?.items.length ? <EmptyState title={hasFilters ? "No matching students" : "No students found"} description={hasFilters ? "Try a different search or adjust the filters." : can("create_student") ? "Adjust the filters or add a student." : "Adjust the filters, or ask an administrator to add or import students."} /> : <>
          <DataTableContainer role="region" aria-label="Student directory results" tabIndex={0} className="min-w-0 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"><DataTable><DataTableHeader>{table.getHeaderGroups().map((group) => <DataTableRow key={group.id}>{group.headers.map((header) => <DataTableHead className="whitespace-nowrap" key={header.id}>{header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}</DataTableHead>)}</DataTableRow>)}</DataTableHeader><DataTableBody>{table.getRowModel().rows.map((row) => <DataTableRow className="h-11" key={row.id}>{row.getVisibleCells().map((cell) => <DataTableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</DataTableCell>)}</DataTableRow>)}</DataTableBody></DataTable></DataTableContainer>
          <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">Page {students.data.page} of {Math.max(1, students.data.total_pages)} · {students.data.total} students</p><div className="flex gap-2"><Button variant="outline" disabled={page <= 1 || students.isFetching} onClick={() => setFilter("page", String(page - 1))}>Previous</Button><Button variant="outline" disabled={page >= students.data.total_pages || students.isFetching} onClick={() => setFilter("page", String(page + 1))}>Next</Button></div></div>
        </>}
      </TabsContent>
      <TabsContent value="quality">{quality.isPending ? <LoadingState title="Calculating data quality" /> : quality.isError ? <ErrorState title="Data quality could not be loaded" /> : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{Object.entries(quality.data || {}).map(([key, value]) => <Card className="rounded-lg" key={key}><CardHeader className="gap-1 px-4 pb-2 pt-4"><CardTitle className="text-sm font-semibold">{qualityLabel(key)}</CardTitle></CardHeader><CardContent className="px-4 pb-4 pt-0"><p className="text-3xl font-semibold leading-none tracking-tight tabular-nums">{value}</p></CardContent></Card>)}</div>}</TabsContent>
      <TabsContent value="history"><Card><CardHeader><CardTitle>Student import and update history</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm text-muted-foreground">Roster previews and student update workbooks are available in Data Import &amp; Export. Every commit is retained with its checksum and operator.</p>{can("import_student_roster") ? <Button onClick={() => { window.location.href = "/upload?section=roster"; }}>Open Data Import &amp; Export</Button> : <p className="text-sm font-semibold text-slate-600">An administrator manages student imports and update workbooks.</p>}</CardContent></Card></TabsContent>
    </Tabs>
    {can("create_student") && <AddStudentDialog open={addOpen} onOpenChange={setAddOpen} />}
  </div>;
}
