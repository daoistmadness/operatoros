import { useEffect, useRef, useState } from "react";
import { ImageUp, Trash2 } from "lucide-react";
import { createReportBranding, fetchReportBranding, fetchReportBrandingLogo, removeReportBrandingLogo, uploadReportBrandingLogo, type ReportBranding } from "../../api/reportBuilder";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

function resolvedBranding(items: ReportBranding[], resolvedDefault: ReportBranding | null): ReportBranding | null {
  return resolvedDefault ?? items[0] ?? null;
}

export default function InstitutionLogoSettingsCard() {
  const fileInput = useRef<HTMLInputElement>(null);
  const previewObjectUrl = useRef<string | null>(null);
  const [items, setItems] = useState<ReportBranding[]>([]);
  const [branding, setBranding] = useState<ReportBranding | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const replacePreview = (blob: Blob | null) => {
    const nextUrl = blob ? URL.createObjectURL(blob) : "";
    if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
    previewObjectUrl.current = nextUrl || null;
    setPreviewUrl(nextUrl);
  };

  const loadPreview = async (value: ReportBranding | null, isActive: () => boolean = () => true) => {
    if (!value?.logo_preview_url) {
      if (isActive()) replacePreview(null);
      return;
    }
    try {
      const logo = await fetchReportBrandingLogo(value.id);
      if (isActive()) replacePreview(logo);
    } catch {
      if (isActive()) replacePreview(null);
      throw new Error("A managed logo is configured, but its image could not be retrieved. Check logo storage or upload a replacement.");
    }
  };

  const refresh = async () => {
    const response = await fetchReportBranding();
    setItems(response.items);
    const nextBranding = resolvedBranding(response.items, response.resolved_default);
    setBranding(nextBranding);
    await loadPreview(nextBranding);
    return nextBranding;
  };

  useEffect(() => () => {
    if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
  }, []);

  useEffect(() => {
    let active = true;
    fetchReportBranding().then(async (response) => {
      if (!active) return;
      setItems(response.items);
      const nextBranding = resolvedBranding(response.items, response.resolved_default);
      setBranding(nextBranding);
      await loadPreview(nextBranding, () => active);
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : "Institution branding could not be loaded.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const handleCreateBranding = async () => {
    const name = schoolName.trim();
    if (!name) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      const created = await createReportBranding({
        school_name: name,
        foundation_name: null,
        report_header_title: name,
        report_subtitle: "Institutional reports",
        primary_color: "#1E3A8A",
        secondary_color: "#0F172A",
        accent_color: "#F97316",
        logo_path: null,
        logo_label: "Official school logo",
        footer_text: "Prepared for school leadership review",
        prepared_by: "OperatorOS",
        is_default: true,
      });
      setBranding(created);
      setItems((current) => [...current, created]);
      try {
        await refresh();
        setStatus("Institution branding is ready. Upload the school logo below.");
      } catch {
        setStatus("Institution branding was created. Reload Settings to refresh its current state.");
      }
    } catch (createError: unknown) {
      setError(createError instanceof Error ? createError.message : "Institution branding could not be created.");
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async () => {
    if (!branding || !file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("Choose a PNG or JPEG image no larger than 2 MiB.");
      return;
    }
    setSaving(true);
    setError("");
    setStatus("");
    let uploaded = false;
    try {
      const result = await uploadReportBrandingLogo(branding.id, file);
      uploaded = true;
      const persisted = await refresh();
      if (!persisted || persisted.id !== result.branding_id || persisted.id !== branding.id || persisted.logo_preview_url !== result.logo_preview_url) {
        setError("The upload succeeded, but a newer branding change superseded it. Reload Settings and verify the current logo before continuing.");
        return;
      }
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setStatus(result.cleanup_pending
        ? "School logo saved and retrieved. An unreferenced older image remains and needs storage cleanup."
        : "School logo saved, retrieved, and previewed.");
    } catch (uploadError: unknown) {
      const detail = uploadError instanceof Error ? uploadError.message : "Check storage or reload Settings.";
      setError(uploaded
        ? `The upload was accepted, but its saved image could not be verified. ${detail}`
        : `School logo could not be saved. The current logo remains in place. ${detail}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!branding || !branding.logo_preview_url) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      const result = await removeReportBrandingLogo(branding.id);
      const resolved = await refresh();
      if (resolved?.id !== branding.id) {
        setStatus("The logo was removed from the selected branding, but the resolved default changed. Review the current logo.");
      } else if (resolved.logo_preview_url) {
        setError("The removal was accepted, but Settings still resolves a managed logo for this branding. Reload and verify the current state.");
      } else {
        setStatus(result.cleanup_pending
          ? "School logo removed. An unreferenced image remains and needs storage cleanup."
          : "School logo removed.");
      }
    } catch (removeError: unknown) {
      setError(removeError instanceof Error ? removeError.message : "School logo could not be removed or verified.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="min-w-0 p-4">
      <div className="mb-4 border-b border-border pb-3">
        <h2 className="text-base font-semibold">Institution logo</h2>
        <p className="mt-1 text-sm text-muted-foreground">Set the logo used by inventory labels. Upload a PNG or JPEG up to 2 MiB; dimensions are limited to 4096 px per side and 8 megapixels.</p>
      </div>

      {loading ? <p role="status" className="text-sm text-muted-foreground">Loading institution branding…</p> : null}
      {!loading && !branding ? (
        <div className="max-w-xl space-y-3">
          <p className="text-sm text-muted-foreground">No report branding exists yet. Enter the institution name to create the shared branding record used by reports and inventory labels.</p>
          <div className="space-y-2">
            <Label htmlFor="institution-branding-name">Institution name</Label>
            <Input id="institution-branding-name" value={schoolName} maxLength={160} onChange={(event) => setSchoolName(event.target.value)} />
          </div>
          <Button type="button" disabled={saving || !schoolName.trim()} onClick={handleCreateBranding}>Create institution branding</Button>
        </div>
      ) : null}

      {!loading && branding ? (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Logo configuration: <span className="font-medium text-foreground">{branding.school_name}</span></p>
          {previewUrl ? (
            <div className="rounded-md border border-border bg-white p-3">
              <img src={previewUrl} alt={`Preview of ${branding.school_name} logo`} className="max-h-24 max-w-64 object-contain" onError={() => {
                setStatus("");
                setError("A managed logo is configured, but the preview could not be displayed. Upload a replacement or reload Settings.");
              }} />
            </div>
          ) : branding.logo_preview_url ? <p role="status" className="text-sm text-muted-foreground">Checking the configured logo…</p> : <p className="text-sm text-muted-foreground">No managed logo is configured.</p>}
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="institution-logo-file">PNG or JPEG logo</Label>
              <Input ref={fileInput} id="institution-logo-file" type="file" accept="image/png,image/jpeg" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            </div>
            <Button type="button" disabled={saving || !file} onClick={handleUpload}><ImageUp aria-hidden="true" className="size-4" />Upload or replace</Button>
            {branding.logo_preview_url ? <Button type="button" variant="outline" disabled={saving} onClick={handleRemove}><Trash2 aria-hidden="true" className="size-4" />Remove logo</Button> : null}
          </div>
          {file ? <p className="text-xs text-muted-foreground">Selected: {file.name} ({Math.ceil(file.size / 1024)} KiB). Preview appears after the image is validated and saved.</p> : null}
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      {status ? <p role="status" aria-live="polite" className="mt-3 text-sm text-muted-foreground">{status}</p> : null}
      {!loading && items.length > 1 ? <p className="mt-3 text-xs text-muted-foreground">The resolved default branding is used for inventory labels.</p> : null}
    </Card>
  );
}
