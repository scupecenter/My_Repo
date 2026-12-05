import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDocumentsQcSettings, useSaveDocumentsQcSettings } from "@/api/qc";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { FieldErr } from "./Calendar";

interface Draft { new_version_inherit: boolean; exif_tolerance_hours: number }

/**
 * Settings, Documents, Documents and QC (C3-06, contract 0.12.4 Q229, Q232, Q195): a new version of an approved record keeps the approval of its unchanged document slots (off by
 * default), and the tolerance of the EXIF date of a fix photo. The virus-scan mode is set on the server and shown read-only. Own save, reason, If-Match and audit row.
 */
export function DocumentsQcSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDocumentsQcSettings();
  const save = useSaveDocumentsQcSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="docs-qc-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="docs-qc-loading" />;
  const s = q.data;
  const v: Draft = draft ?? { new_version_inherit: s.new_version_inherit, exif_tolerance_hours: s.exif_tolerance_hours };
  const bad = !Number.isInteger(v.exif_tolerance_hours) || v.exif_tolerance_hours < 0 || v.exif_tolerance_hours > 168;
  const scan = s.scan;
  return (
    <div className="space-y-4" data-testid="page-docs-qc">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("docsQc.title")}</h2><p className="text-sm text-mute">{t("docsQc.note")}</p></div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="docs-qc-inherit" checked={v.new_version_inherit} onChange={(e) => setDraft({ ...v, new_version_inherit: e.target.checked })} />
          <span><span className="font-semibold">{t("docsQc.inherit")}</span><span className="block text-xs text-mute">{t("docsQc.inherit_hint")}</span></span>
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("docsQc.exif")}</span>
          <input type="number" dir="ltr" className="input mt-1 w-28" min={0} max={168} step={1} data-testid="docs-qc-exif" aria-invalid={bad || undefined}
            value={Number.isFinite(v.exif_tolerance_hours) ? v.exif_tolerance_hours : ""} onChange={(e) => setDraft({ ...v, exif_tolerance_hours: e.target.value === "" ? NaN : Number(e.target.value) })} />
          <span className="block text-xs text-mute">{t("docsQc.exif_hint", { zone: s.exif_time_zone ?? "" })}</span>
          <FieldErr errs={errs} path="/exif_tolerance_hours" />
        </label>
        {bad && <p role="alert" className="text-xs text-lateInk" data-testid="docs-qc-invalid">{t("docsQc.invalid")}</p>}
      </section>
      {scan && (
        <section className="card space-y-1 p-4 text-sm" data-testid="docs-qc-scan">
          <h3 className="font-semibold">{t("docsQc.scan_title")}</h3>
          <p className="text-xs text-mute">{t("docsQc.scan_note")}</p>
          <p data-testid="docs-qc-scan-mode">{t("docsQc.scan_mode")}: {t(`docsQc.scan_${scan.mode ?? "off"}`)} · {t("docsQc.scan_failure")}: {t(`docsQc.scan_${scan.on_failure ?? "fail_closed"}`)}</p>
        </section>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="docs-qc-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="docs-qc-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, reason, ...v }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="docs-qc-dialog" title={t("docsQc.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, reason, ...v }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
