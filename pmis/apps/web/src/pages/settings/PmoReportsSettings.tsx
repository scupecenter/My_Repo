import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePmoSettings, useSavePmoSettings } from "@/api/pmoFoundation";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { Select } from '@/components/ui/Select';

/** Settings, PMO, Reports (contract 0.15.9643): the reports section of the PMO settings document. */
export function PmoReportsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const [draft, setDraft] = useState<{ default_scope: string; include_unverified: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-reports-settings">
        <QueryFallback queries={[q]} testid="pmo-reports-settings-loading" />
      </section>
    );
  const s = q.data;
  const row = draft ?? s.reports;
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-reports-settings">
      <h2 className="font-bold">{t("pmo.reports_title")}</h2>
      <label className="block text-sm font-semibold" htmlFor="pmo-reports-scope">
        {t("pmo.reports_default_scope")}
      </label>
      <Select
        id="pmo-reports-scope"
        data-testid="pmo-reports-scope"
        className="input"
        value={row.default_scope}
        onChange={(e) => setDraft({ ...row, default_scope: e.target.value })}
      >
        <option value="all">all</option>
      </Select>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmo-reports-unverified" checked={row.include_unverified} onChange={(e) => setDraft({ ...row, include_unverified: e.target.checked })} />
        {t("pmo.reports_include_unverified")}
      </label>
      <div>
        <button type="button" className="btn btn-accent" data-testid="pmo-reports-save" onClick={() => setOpen(true)}>
          {t("common.save")}
        </button>
      </div>
      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { reason, reports: row } }, { onSuccess: () => { toast(t("pmo.reports_saved")); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("pmo.reports_title")}
        testid="pmo-reports-save-dialog"
        busy={save.isPending}
        error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) =>
          save.mutate(
            { version: s.version, body: { reason, reports: row } },
            { onSuccess: () => { toast(t("pmo.reports_saved")); setOpen(false); setDraft(null); } },
          )
        }
      >
        <p className="text-sm">{t("pmo.save_confirm")}</p>
      </FormDialog>
    </section>
  );
}
