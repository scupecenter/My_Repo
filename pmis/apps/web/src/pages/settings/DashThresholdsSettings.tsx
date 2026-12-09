import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDashThresholds, useSetDashThresholds, type DashThresholdsInput } from "@/api/dashThresholds";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { FieldErr } from "./Calendar";

const KEYS = ["stale_days", "due_soon_days"] as const;

/**
 * Settings, Screens, Dashboard, Dashboard thresholds (contract 0.15.2780): the two day counts of the operations cards. Each default is the number used before, so nothing changes until a
 * value is saved. Own save, reason, If-Match and audit row. System administrators only.
 */
export function DashThresholdsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDashThresholds();
  const save = useSetDashThresholds();
  const [draft, setDraft] = useState<DashThresholdsInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dash-thresholds-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="dash-thresholds-loading" />;
  const s = q.data;
  const v: DashThresholdsInput = draft ?? { stale_days: s.stale_days, due_soon_days: s.due_soon_days };
  const bad = KEYS.some((k) => !Number.isInteger(v[k]) || v[k] < s.ranges[k].min || v[k] > s.ranges[k].max);
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="page-dash-thresholds">
      <div><h2 className="font-bold">{t("dashThresholds.title")}</h2><p className="text-sm text-mute">{t("dashThresholds.note")}</p></div>
      <div className="flex flex-wrap gap-4">
        {KEYS.map((k) => (
          <label key={k} className="block text-sm" title={t(`dashThresholds.${k}_hint`, { min: s.ranges[k].min, max: s.ranges[k].max, def: s.ranges[k].default })}>
            <span className="font-semibold">{t(`dashThresholds.${k}`)}</span>
            <input type="number" dir="ltr" className="input mt-1 w-32" min={s.ranges[k].min} max={s.ranges[k].max} step={1} aria-invalid={v[k] < s.ranges[k].min || v[k] > s.ranges[k].max || undefined} data-testid={`dash-thresholds-${k}`}
              value={Number.isFinite(v[k]) ? v[k] : ""} onChange={(e) => setDraft({ ...v, [k]: e.target.value === "" ? NaN : Number(e.target.value) })} />
            <span className="block max-w-xs text-xs text-mute">{t(`dashThresholds.${k}_hint`, { min: s.ranges[k].min, max: s.ranges[k].max, def: s.ranges[k].default })}</span>
            <FieldErr errs={errs} path={`/${k}`} />
          </label>
        ))}
      </div>
      {bad && <p role="alert" className="text-xs text-lateInk" data-testid="dash-thresholds-invalid">{t("dashThresholds.invalid")}</p>}
      {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
      <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t("ui.guard_settings")}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="dash-thresholds-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="dash-thresholds-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dash-thresholds-dialog" title={t("dashThresholds.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
