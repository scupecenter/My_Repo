import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePmoSettings, useSavePmoSettings } from "@/api/pmoFoundation";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/** Settings, PMO, Allocation (contract 0.15.9643): the allocation section of the PMO settings document. */
export function PmoAllocationSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const [draft, setDraft] = useState<{ default_weekly_hours: number; allow_overload: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-allocation-settings">
        <QueryFallback queries={[q]} testid="pmo-allocation-settings-loading" />
      </section>
    );
  const s = q.data;
  const row = draft ?? s.allocation;
  const invalid = !Number.isInteger(row.default_weekly_hours) || row.default_weekly_hours < 1 || row.default_weekly_hours > 168;
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-allocation-settings">
      <h2 className="font-bold">{t("pmo.allocation_title")}</h2>
      <label className="block text-sm font-semibold" htmlFor="pmo-allocation-hours">
        {t("pmo.allocation_weekly_hours")}
      </label>
      <input
        id="pmo-allocation-hours"
        data-testid="pmo-allocation-hours"
        className="input"
        type="number"
        min={1}
        max={168}
        value={row.default_weekly_hours}
        onChange={(e) => setDraft({ ...row, default_weekly_hours: Number(e.target.value) })}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmo-allocation-overload" checked={row.allow_overload} onChange={(e) => setDraft({ ...row, allow_overload: e.target.checked })} />
        {t("pmo.allocation_allow_overload")}
      </label>
      <div>
        <button type="button" className="btn btn-accent" data-testid="pmo-allocation-save" disabled={invalid} onClick={() => setOpen(true)}>
          {t("common.save")}
        </button>
      </div>
      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { reason, allocation: row } }, { onSuccess: () => { toast(t("pmo.allocation_saved")); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("pmo.allocation_title")}
        testid="pmo-allocation-save-dialog"
        busy={save.isPending}
        error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) =>
          save.mutate(
            { version: s.version, body: { reason, allocation: row } },
            { onSuccess: () => { toast(t("pmo.allocation_saved")); setOpen(false); setDraft(null); } },
          )
        }
      >
        <p className="text-sm">{t("pmo.save_confirm")}</p>
      </FormDialog>
    </section>
  );
}
