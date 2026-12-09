import { useState } from "react";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { useTranslation } from "react-i18next";
import { useWorkloadLimits, useSetWorkloadLimits, type WorkloadLimitsInput } from "@/api/workloadLimits";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

const KEYS = ["open_per_person", "late_per_person"] as const;

/**
 * Settings, Screens, Dashboard, Dashboard thresholds (contract 0.15.4132): the two day counts of the operations cards. Each default is the number used before, so nothing changes until a
 * value is saved. Own save, reason, If-Match and audit row. System administrators only.
 */
export function WorkloadLimitsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWorkloadLimits();
  const save = useSetWorkloadLimits();
  const [draft, setDraft] = useState<WorkloadLimitsInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="workload-limits-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="workload-limits-loading" />;
  const s = q.data;
  const v: WorkloadLimitsInput = draft ?? { open_per_person: s.open_per_person, late_per_person: s.late_per_person };
  const bad = KEYS.some((k) => !Number.isInteger(v[k]) || v[k] < s.ranges[k].min || v[k] > s.ranges[k].max);
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="page-workload-limits">
      <div><h2 className="font-bold">{t("workloadLimits.title")}</h2><p className="text-sm text-mute">{t("workloadLimits.note")}</p></div>
      <div className="flex flex-wrap gap-4">
        {KEYS.map((k) => (
          <label key={k} className="block text-sm" title={t(`workloadLimits.${k}_hint`, { min: s.ranges[k].min, max: s.ranges[k].max, def: s.ranges[k].default })}>
            <span className="font-semibold">{t(`workloadLimits.${k}`)}</span>
            <input type="number" dir="ltr" className="input mt-1 w-32" min={s.ranges[k].min} max={s.ranges[k].max} step={1} aria-invalid={v[k] < s.ranges[k].min || v[k] > s.ranges[k].max || undefined} data-testid={`workload-limits-${k}`}
              value={Number.isFinite(v[k]) ? v[k] : ""} onChange={(e) => setDraft({ ...v, [k]: e.target.value === "" ? NaN : Number(e.target.value) })} />
            <span className="block max-w-xs text-xs text-mute">{t(`workloadLimits.${k}_hint`, { min: s.ranges[k].min, max: s.ranges[k].max, def: s.ranges[k].default })}</span>
            <FieldErr errs={errs} path={`/${k}`} />
          </label>
        ))}
      </div>
      {draft && !bad && <UnsavedGuard scope="settings" dirty needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {bad && <p role="alert" className="text-xs text-lateInk" data-testid="workload-limits-invalid">{t("workloadLimits.invalid")}</p>}
      {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="workload-limits-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="workload-limits-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="workload-limits-dialog" title={t("workloadLimits.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
