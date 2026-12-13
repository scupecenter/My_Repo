import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePmoSettings, useSavePmoSettings } from "@/api/pmoFoundation";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/** Settings, PMO, Export (contract 0.15.9643): the export section of the PMO settings document. */
export function PmoExportSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const [draft, setDraft] = useState<{ default_format: "xlsx" | "csv"; notify_on_done: boolean; include_audit: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-export-settings">
        <QueryFallback queries={[q]} testid="pmo-export-settings-loading" />
      </section>
    );
  const s = q.data;
  const row = draft ?? s.export;
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-export-settings">
      <h2 className="font-bold">{t("pmo.export_title")}</h2>
      <label className="block text-sm font-semibold" htmlFor="pmo-export-format">
        {t("pmo.export_format")}
      </label>
      <select
        id="pmo-export-format"
        data-testid="pmo-export-format"
        className="input"
        value={row.default_format}
        onChange={(e) => setDraft({ ...row, default_format: e.target.value as "xlsx" | "csv" })}
      >
        <option value="xlsx">xlsx</option>
        <option value="csv">csv</option>
      </select>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmo-export-notify" checked={row.notify_on_done} onChange={(e) => setDraft({ ...row, notify_on_done: e.target.checked })} />
        {t("pmo.export_notify_on_done")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmo-export-audit" checked={row.include_audit} onChange={(e) => setDraft({ ...row, include_audit: e.target.checked })} />
        {t("pmo.export_include_audit")}
      </label>
      <div>
        <button type="button" className="btn btn-accent" data-testid="pmo-export-save" onClick={() => setOpen(true)}>
          {t("common.save")}
        </button>
      </div>
      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { reason, export: row } }, { onSuccess: () => { toast(t("pmo.export_saved")); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("pmo.export_title")}
        testid="pmo-export-save-dialog"
        busy={save.isPending}
        error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) =>
          save.mutate(
            { version: s.version, body: { reason, export: row } },
            { onSuccess: () => { toast(t("pmo.export_saved")); setOpen(false); setDraft(null); } },
          )
        }
      >
        <p className="text-sm">{t("pmo.save_confirm")}</p>
      </FormDialog>
    </section>
  );
}
