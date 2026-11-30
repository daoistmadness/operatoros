import React, { useState, useEffect } from "react";
import { AppLink as Link } from '../components/AppLink';
import { useUrlSearchParams as useSearchParams } from '../lib/router/search';
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  Users,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Save,
  CheckCheck,
  Lock,
  RefreshCw,
  Info,
  FileSpreadsheet,
} from "lucide-react";
import {
  exportAssignedClassAttendanceExcel,
  fetchAssignedClasses,
  fetchClassAttendanceForDate,
  submitClassAttendanceEntries,
  type AssignedClassSummary,
  type AttendanceEntryPayload,
} from "../api/teacherClassAssignments";
import { queryKeys } from "../lib/query/queryKeys";
import type { AttendanceStatus as ApiAttendanceStatus, ClassAttendanceResponse } from "@operatoros/contracts/attendance";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { NativeSelect } from "../components/ui/native-select";
import { FieldLabel } from "../components/ui/field";
import { invalidateAttendanceQueries } from "../lib/query/attendanceInvalidation";
import { useAuth } from "../context/AuthContext";
import { createDownloadUrl, revokeDownloadUrl } from "../lib/api/client";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { schoolLocalDate } from "../lib/school-date";

type AttendanceStatus = "on-time" | "late" | "incomplete" | "sick" | "leave" | "absent" | "alfa";

interface RosterFormState {
  [studentId: number]: {
    status: AttendanceStatus;
    checkIn: string;
    checkOut: string;
    note: string;
    paperBookVerification: boolean;
    entryTouched?: boolean;
    unsupportedStatus?: string;
  };
}

export function toFormStatus(status: string): { status: AttendanceStatus; unsupportedStatus?: string } {
  switch (status) {
    case "on-time": return { status: "on-time" };
    case "late": return { status: "late" };
    case "incomplete": return { status: "incomplete" };
    case "sakit":
    case "sick": return { status: "sick" };
    case "izin":
    case "leave": return { status: "leave" };
    case "absent": return { status: "absent" };
    case "alfa": return { status: "alfa" };
    case "unrecorded": return { status: "on-time" };
    default: return { status: "on-time", unsupportedStatus: status };
  }
}

export function toApiAttendanceStatus(status: AttendanceStatus): ApiAttendanceStatus {
  if (status === "sick") return "sakit";
  if (status === "leave") return "izin";
  if (status === "absent") return "absent";
  return status;
}

export function buildAttendanceEntries(formState: RosterFormState): AttendanceEntryPayload[] {
  return Object.entries(formState).filter(([, state]) => state.entryTouched && !state.unsupportedStatus).map(([studentId, state]) => ({
    student_id: Number(studentId),
    status: toApiAttendanceStatus(state.status),
    check_in: state.paperBookVerification || ["sick", "leave", "alfa"].includes(state.status) ? undefined : state.checkIn || undefined,
    check_out: state.paperBookVerification || ["sick", "leave", "alfa"].includes(state.status) ? undefined : state.checkOut || undefined,
    notes: state.note || undefined,
    ...((state.paperBookVerification || ["sick", "leave", "absent"].includes(state.status)) ? { source: "PAPER_BOOK_VERIFICATION" as const } : {}),
  }));
}

const STATUS_CONFIG: Record<
  AttendanceStatus,
  { label: string; bg: string; text: string; border: string; activeBg: string }
> = {
  "on-time": {
    label: "Hadir",
    bg: "bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
    text: "text-emerald-700",
    border: "border-emerald-200",
    activeBg: "bg-emerald-600 text-white border-emerald-600",
  },
  late: {
    label: "Terlambat",
    bg: "bg-orange-50 text-orange-700 hover:bg-orange-100",
    text: "text-orange-700",
    border: "border-orange-200",
    activeBg: "bg-orange-600 text-white border-orange-600",
  },
  incomplete: {
    label: "Tidak lengkap",
    bg: "bg-orange-50 text-orange-700 hover:bg-orange-100",
    text: "text-orange-700",
    border: "border-orange-200",
    activeBg: "bg-orange-600 text-white border-orange-600",
  },
  sick: {
    label: "Sakit",
    bg: "bg-blue-50 text-blue-700 hover:bg-blue-100",
    text: "text-blue-700",
    border: "border-blue-200",
    activeBg: "bg-blue-600 text-white border-blue-600",
  },
  leave: {
    label: "Izin",
    bg: "bg-amber-50 text-amber-700 hover:bg-amber-100",
    text: "text-amber-700",
    border: "border-amber-200",
    activeBg: "bg-amber-600 text-white border-amber-600",
  },
  absent: {
    label: "Absen",
    bg: "bg-rose-50 text-rose-700 hover:bg-rose-100",
    text: "text-rose-700",
    border: "border-rose-200",
    activeBg: "bg-rose-600 text-white border-rose-600",
  },
  alfa: {
    label: "Alfa",
    bg: "bg-rose-50 text-rose-700 hover:bg-rose-100",
    text: "text-rose-700",
    border: "border-rose-200",
    activeBg: "bg-rose-600 text-white border-rose-600",
  },
};

export default function ClassAttendanceEntry() {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const [searchParams] = useSearchParams();

  const todayStr = schoolLocalDate();
  const [selectedClassId, setSelectedClassId] = useState<string>(() => searchParams.get("class_id") ?? "");
  const [selectedDate, setSelectedDate] = useState<string>(() => searchParams.get("date") ?? todayStr);
  const [exportMonth, setExportMonth] = useState<string>(todayStr.slice(0, 7));
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const [formState, setFormState] = useState<RosterFormState>({});
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Assigned classes query
  const { data: assignedClasses = [], isLoading: loadingClasses } = useQuery<AssignedClassSummary[]>({
    queryKey: queryKeys.attendance.assignedClasses,
    queryFn: ({ signal }) => fetchAssignedClasses(signal),
  });

  // Auto-select first class when loaded
  useEffect(() => {
    if (assignedClasses.length > 0 && !selectedClassId) {
      setSelectedClassId(String(assignedClasses[0].id));
    }
  }, [assignedClasses, selectedClassId]);

  // Roster query for selected class and date
  const classIdNum = selectedClassId ? Number(selectedClassId) : null;
  const {
    data: rosterData,
    isLoading: loadingRoster,
    error: rosterError,
    refetch: refetchRoster,
  } = useQuery<ClassAttendanceResponse>({
    queryKey: queryKeys.attendance.classRoster(classIdNum ?? 0, selectedDate),
    queryFn: ({ signal }) => fetchClassAttendanceForDate(classIdNum!, selectedDate, signal),
    enabled: !!classIdNum && !!selectedDate,
  });

  // Initialize form state when roster loaded
  useEffect(() => {
    if (rosterData?.items) {
      const initial: RosterFormState = {};
      rosterData.items.forEach((st) => {
        const mapped = toFormStatus(st.effective_status);
        initial[st.student_id] = {
          ...mapped,
          checkIn: st.scan_in || "",
          checkOut: st.scan_out || "",
          note: "",
          paperBookVerification: false,
          entryTouched: false,
        };
      });
      setFormState(initial);
      setIsDirty(false);
    }
  }, [rosterData]);

  // Submit mutation
  const submitMutation = useMutation({
    mutationFn: (entries: AttendanceEntryPayload[]) =>
      submitClassAttendanceEntries(classIdNum!, selectedDate, entries),
    onSuccess: async (res) => {
      setSaveSuccess(`Berhasil menyimpan ${res.total_submitted} data absensi.`);
      setSaveError(null);
      setIsDirty(false);
      refetchRoster();
      await invalidateAttendanceQueries(queryClient);
      setTimeout(() => setSaveSuccess(null), 4000);
    },
    onError: (err: any) => {
      const msg = err?.detail?.message || err?.message || "Gagal menyimpan absensi kelas.";
      setSaveError(msg);
      setSaveSuccess(null);
    },
  });

  const handleStatusChange = (studentId: number, status: AttendanceStatus) => {
    if (rosterData?.is_finalized) return;
    setFormState((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || { checkIn: "", checkOut: "", note: "" }),
        status,
        unsupportedStatus: undefined,
        entryTouched: true,
        paperBookVerification: prev[studentId]?.paperBookVerification || ["sick", "leave", "alfa"].includes(status),
      },
    }));
    setIsDirty(true);
  };

  const handlePaperBookVerificationChange = (studentId: number, verified: boolean) => {
    if (rosterData?.is_finalized) return;
    setFormState((prev) => ({ ...prev, [studentId]: { ...(prev[studentId] || { status: "on-time", checkIn: "", checkOut: "", note: "" }), paperBookVerification: verified, entryTouched: true } }));
    setIsDirty(true);
  };

  const handleInputChange = (studentId: number, field: "checkIn" | "checkOut" | "note", val: string) => {
    if (rosterData?.is_finalized) return;
    setFormState((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || { status: "on-time" }),
        [field]: val,
        entryTouched: prev[studentId]?.entryTouched || field !== "note",
      },
    }));
    setIsDirty(true);
  };

  const handleMarkAllOnTime = () => {
    if (rosterData?.is_finalized || !rosterData?.items) return;
    const updated: RosterFormState = { ...formState };
    rosterData.items.forEach((st) => {
      updated[st.student_id] = {
        ...(updated[st.student_id] || { checkIn: "", checkOut: "", note: "" }),
        status: "on-time",
        unsupportedStatus: undefined,
        entryTouched: true,
      };
    });
    setFormState(updated);
    setIsDirty(true);
  };

  const handleSave = () => {
    if (!classIdNum || !selectedDate || !rosterData) return;
    const entries = buildAttendanceEntries(formState);

    if (!entries.length) {
      setSaveError("Make an explicit attendance change before saving.");
      return;
    }
    submitMutation.mutate(entries);
  };
  const handleExportExcel = async () => {
    if (!classIdNum) return;
    setExportingExcel(true); setExportError(null);
    try {
      const [year, month] = exportMonth.split("-").map(Number);
      const blob = await exportAssignedClassAttendanceExcel({ classId: classIdNum, month, year });
      const url = createDownloadUrl(blob);
      const link = document.createElement("a"); link.href = url;
      link.download = `absensi_kelas_${exportMonth}.xlsx`;
      link.click(); revokeDownloadUrl(url);
    } catch (error) {
      setExportError((error as { message?: string })?.message || "Export absensi kelas gagal.");
    } finally {
      setExportingExcel(false);
    }
  };

  const isFinalized = rosterData?.is_finalized ?? false;

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-slate-900">
            <CalendarDays className="h-7 w-7 text-indigo-600" />
            Input Absensi Kelas
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Pencatatan absensi harian siswa untuk kelas terdaftar dalam wewenang penugasan guru.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetchRoster()}
            className="gap-2"
            disabled={loadingRoster}
          >
            <RefreshCw className={`h-4 w-4 ${loadingRoster ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {can("export_assigned_class_attendance") && classIdNum && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportExcel}
              disabled={exportingExcel}
              aria-busy={exportingExcel}
              className="gap-2"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {exportingExcel ? "Menyiapkan…" : "Export Excel"}
            </Button>
          )}
          {classIdNum && <Link className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50" to={`/classes/${classIdNum}`}>Class overview</Link>}
          <Button
            size="sm"
            onClick={handleSave}
            disabled={!isDirty || isFinalized || submitMutation.isPending || !classIdNum}
            className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-sm"
          >
            <Save className="h-4 w-4" />
            {submitMutation.isPending ? "Menyimpan..." : "Simpan Absensi"}
          </Button>
        </div>
      </div>

      {can("export_assigned_class_attendance") && classIdNum && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3" data-testid="class-attendance-export">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <FieldLabel htmlFor="export-month">Bulan export</FieldLabel>
              <Input id="export-month" type="month" value={exportMonth} onChange={(event) => setExportMonth(event.target.value)} className="w-44" />
            </div>
            <Button variant="outline" size="sm" onClick={handleExportExcel} disabled={exportingExcel} aria-busy={exportingExcel} className="gap-2">
              <FileSpreadsheet className="h-4 w-4" />
              {exportingExcel ? "Menyiapkan…" : "Export Excel Bulanan"}
            </Button>
          </div>
          {exportError && <Alert variant="danger"><AlertTitle>Export gagal</AlertTitle><AlertDescription>{exportError}</AlertDescription></Alert>}
        </div>
      )}

      {/* Class & Date Selector Header Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 md:p-5 shadow-sm space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <FieldLabel className="text-xs font-semibold text-slate-700 mb-1">Kelas Terdaftar</FieldLabel>
            {loadingClasses ? (
              <div className="text-xs text-slate-400">Memuat kelas terdaftar...</div>
            ) : assignedClasses.length === 0 ? (
              <div className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-700 border border-amber-200 flex items-center gap-2">
                <Info className="h-4 w-4 shrink-0" />
                Anda belum ditugaskan ke kelas manapun. Hubungi administrator.
              </div>
            ) : (
              <NativeSelect
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="text-sm font-semibold text-slate-800"
              >
                {assignedClasses.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.class_name} ({cls.class_role === "HOMEROOM_TEACHER" ? "Wali Kelas" : `Guru Mapel: ${cls.subject_name || '-'}`})
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>

          <div>
            <FieldLabel className="text-xs font-semibold text-slate-700 mb-1">Tanggal Absensi</FieldLabel>
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-sm font-semibold text-slate-800"
            />
          </div>
        </div>

        {/* Finalized Banner */}
        {isFinalized && (
          <div className="rounded-lg bg-amber-50 p-3 border border-amber-200 text-amber-800 flex items-center gap-2 text-xs font-medium">
            <Lock className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              Tanggal ini telah <strong>DIFINALISASI</strong> oleh administrator. Data absensi dikunci untuk perubahan langsung. Silakan ajukan koreksi jika terdapat kekeliruan.
            </span>
          </div>
        )}

        {/* Success/Error Alerts */}
        {saveSuccess && (
          <div className="rounded-lg bg-emerald-50 p-3 border border-emerald-200 text-emerald-800 flex items-center gap-2 text-xs font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{saveSuccess}</span>
          </div>
        )}
        {saveError && (
          <div className="rounded-lg bg-rose-50 p-3 border border-rose-200 text-rose-800 flex items-center gap-2 text-xs font-medium">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>{saveError}</span>
          </div>
        )}
      </div>

      {/* Roster Section */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-600" />
            <span className="text-sm font-semibold text-slate-800">
              Daftar Siswa ({rosterData?.items?.length || 0})
            </span>
          </div>
          {!isFinalized && rosterData?.items && rosterData.items.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleMarkAllOnTime}
              className="text-xs gap-1.5 text-emerald-700 hover:bg-emerald-50 hover:border-emerald-300"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Tandai Semua Hadir
            </Button>
          )}
        </div>

        {loadingRoster ? (
          <div className="p-8 text-center text-slate-500 text-sm">Memuat daftar siswa kelas...</div>
        ) : rosterError ? (
          <div className="p-8 text-center text-rose-600 text-sm">
            Gagal memuat data absensi. Pastikan Anda memiliki penugasan aktif untuk kelas ini.
          </div>
        ) : !rosterData?.items || rosterData.items.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-sm">
            Tidak ada siswa aktif terdaftar pada kelas dan tanggal ini.
          </div>
        ) : (
          <div>
            {/* Desktop Table View (>= 768px) */}
            <div className="hidden md:block overflow-x-auto" data-testid="class-attendance-roster-scroll">
              <table className="w-full text-left text-sm text-slate-700">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <tr>
                    <th data-testid="attendance-student-identity-header" className="sticky left-0 z-20 w-[220px] min-w-[220px] max-w-[220px] bg-slate-50 px-4 py-3">Nama Siswa</th>
                    <th data-testid="attendance-status-header" className="sticky left-[220px] z-20 w-[320px] min-w-[320px] max-w-[320px] bg-slate-50 px-4 py-3">Status Absensi</th>
                    <th className="px-4 py-3 w-28">Scan Masuk</th>
                    <th className="px-4 py-3 w-28">Scan Pulang</th>
                    <th className="px-4 py-3 min-w-[150px]">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rosterData.items.map((st, idx) => {
                    const currentState = formState[st.student_id] || {
                      status: "on-time",
                      checkIn: "",
                      checkOut: "",
                      note: "",
                      paperBookVerification: false,
                    };
                    const paperBookStatus = ["sick", "leave", "alfa"].includes(currentState.status);
                    const paperBookVerified = paperBookStatus || currentState.paperBookVerification;

                    return (
                      <tr key={st.student_id} className="group hover:bg-slate-50 transition-colors">
                        <td data-testid="attendance-student-identity" className="sticky left-0 z-20 w-[220px] min-w-[220px] max-w-[220px] bg-white px-4 py-3 font-semibold text-slate-900 group-hover:bg-slate-50">
                          <div className="break-words [overflow-wrap:anywhere]">{st.student_name}</div>
                          <div className="mt-1 text-[11px] font-normal font-mono text-slate-500">#{idx + 1} · ID {st.student_id}</div>
                        </td>
                        <td className="sticky left-[220px] z-10 w-[320px] min-w-[320px] max-w-[320px] bg-white px-4 py-3 group-hover:bg-slate-50">
                          {currentState.unsupportedStatus && <p role="alert" className="mb-1 text-xs text-rose-700">Stored status “{currentState.unsupportedStatus}” is unsupported. Choose a replacement explicitly.</p>}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(["on-time", "late", "incomplete", "sick", "leave", "absent", "alfa"] as AttendanceStatus[]).map((stKey) => {
                              const cfg = STATUS_CONFIG[stKey];
                              const isSelected = !currentState.unsupportedStatus && currentState.status === stKey;

                              return (
                                <button
                                  key={stKey}
                                  type="button"
                                  disabled={isFinalized}
                                  onClick={() => handleStatusChange(st.student_id, stKey)}
                                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-all ${
                                    isSelected ? cfg.activeBg : `${cfg.bg} ${cfg.border}`
                                  } ${isFinalized ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
                                >
                                  {cfg.label}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Input
                            type="time"
                            disabled={isFinalized || paperBookVerified}
                            value={currentState.checkIn}
                            onChange={(e) => handleInputChange(st.student_id, "checkIn", e.target.value)}
                            className="text-xs h-8"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <Input
                            type="time"
                            disabled={isFinalized || paperBookVerified}
                            value={currentState.checkOut}
                            onChange={(e) => handleInputChange(st.student_id, "checkOut", e.target.value)}
                            className="text-xs h-8"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <label className="mb-1 flex items-center gap-1.5 text-[11px] text-slate-600">
                            <input type="checkbox" checked={paperBookStatus || currentState.paperBookVerification} disabled={isFinalized || paperBookStatus} onChange={(e) => handlePaperBookVerificationChange(st.student_id, e.target.checked)} />
                            PAPER_BOOK_VERIFICATION
                          </label>
                          <Input type="text" placeholder={paperBookStatus || currentState.paperBookVerification ? "Book, month, page (required)" : "Catatan..."} disabled={isFinalized} value={currentState.note} onChange={(e) => handleInputChange(st.student_id, "note", e.target.value)} className="text-xs h-8" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List View (< 768px / 390px) */}
            <div className="block md:hidden divide-y divide-slate-100">
              {rosterData.items.map((st, idx) => {
                const currentState = formState[st.student_id] || {
                  status: "on-time",
                  checkIn: "",
                  checkOut: "",
                  note: "",
                  paperBookVerification: false,
                };
                const paperBookStatus = ["sick", "leave", "alfa"].includes(currentState.status);
                const paperBookVerified = paperBookStatus || currentState.paperBookVerification;

                return (
                  <div key={st.student_id} className="p-4 space-y-3 bg-white">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-400">#{idx + 1}</span>
                    </div>

                    <div>
                      <div className="font-semibold text-slate-900 text-sm break-words [overflow-wrap:anywhere]">{st.student_name}</div>
                      <div className="mt-1 text-[11px] font-normal font-mono text-slate-500">#{idx + 1} · ID {st.student_id}</div>
                    </div>

                    {/* Status Button Grid */}
                    {currentState.unsupportedStatus && <p role="alert" className="text-xs text-rose-700">Stored status “{currentState.unsupportedStatus}” is unsupported. Choose a replacement explicitly.</p>}
                    <div className="grid grid-cols-3 gap-1">
                      {(["on-time", "late", "incomplete", "sick", "leave", "absent", "alfa"] as AttendanceStatus[]).map((stKey) => {
                        const cfg = STATUS_CONFIG[stKey];
                        const isSelected = !currentState.unsupportedStatus && currentState.status === stKey;

                        return (
                          <button
                            key={stKey}
                            type="button"
                            disabled={isFinalized}
                            onClick={() => handleStatusChange(st.student_id, stKey)}
                            className={`py-1.5 text-center text-xs font-bold rounded-md border transition-all ${
                              isSelected ? cfg.activeBg : `${cfg.bg} ${cfg.border}`
                            } ${isFinalized ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            {cfg.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Time & Note Inputs */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <FieldLabel className="text-[10px] text-slate-500 mb-0.5">Masuk</FieldLabel>
                        <Input
                          type="time"
                          disabled={isFinalized || paperBookVerified}
                          value={currentState.checkIn}
                          onChange={(e) => handleInputChange(st.student_id, "checkIn", e.target.value)}
                          className="text-xs h-8"
                        />
                      </div>
                      <div>
                        <FieldLabel className="text-[10px] text-slate-500 mb-0.5">Pulang</FieldLabel>
                        <Input
                          type="time"
                          disabled={isFinalized || paperBookVerified}
                          value={currentState.checkOut}
                          onChange={(e) => handleInputChange(st.student_id, "checkOut", e.target.value)}
                          className="text-xs h-8"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                      <input type="checkbox" checked={paperBookStatus || currentState.paperBookVerification} disabled={isFinalized || paperBookStatus} onChange={(e) => handlePaperBookVerificationChange(st.student_id, e.target.checked)} />
                      PAPER_BOOK_VERIFICATION
                    </label>
                    <Input type="text" placeholder={paperBookStatus || currentState.paperBookVerification ? "Book, month, page (required)" : "Catatan..."} disabled={isFinalized} value={currentState.note} onChange={(e) => handleInputChange(st.student_id, "note", e.target.value)} className="text-xs h-8" />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Floating Mobile Save Bar */}
      {isDirty && !isFinalized && (
        <div className="fixed bottom-4 left-4 right-4 z-40 md:hidden bg-slate-900/90 backdrop-blur-md text-white p-3 rounded-xl shadow-2xl flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200">Perubahan belum disimpan</span>
          <Button
            size="sm"
            onClick={handleSave}
            disabled={submitMutation.isPending}
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
          >
            {submitMutation.isPending ? "Menyimpan..." : "Simpan"}
          </Button>
        </div>
      )}
    </div>
  );
}
