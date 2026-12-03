import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSetWarehouseLimits, useWarehouseLimits, type WarehouseLimitsInput } from "@/api/warehouseLimits";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

const KEYS = ["list_cap", "flow_cap"] as const;

/**
 * Settings, Data, Warehouse limits (contract 0.15.2774): the two row caps that used to sit in the code. Each default is the number used before, so nothing changes until a
 * value is saved. A capped list says `truncated` when the data has more than the cap. Security limits stay in Settings > Security > Limits. Own save, reason, If-Match and
 * audit row.
 */
export function WarehouseLimitsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWarehouseLimits();
  const save = useSetWarehouseLimits();
  const [draft, setDraft] = useState<WarehouseLimitsInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="warehouse-limits-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="warehouse-limits-loading" />;
  const s = q.data;
  const v: WarehouseLimitsInput = draft ?? { list_cap: s.list_cap, flow_cap: s.flow_cap };
  const bad = KEYS.some((k) => !Number.isInteger(v[k]) || v[k] < s.ranges[k].min || v[k] > s.ranges[k].max);
  return (
    <div className="space-y-4" data-testid="page-warehouse-limits">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("warehouseLimits.title")}</h2><p className="text-sm text-mute">{t("warehouseLimits.note")}</p></div>
        <div className="flex flex-wrap gap-4">
          {KEYS.map((k) => (
            <label key={k} className="block text-sm">
              <span className="font-semibold">{t(`warehouseLimits.${k}`)}</span>
              <input type="number" dir="ltr" className="input mt-1 w-32" min={s.ranges[k].min} max={s.ranges[k].max} step={1} aria-invalid={v[k] < s.ranges[k].min || v[k] > s.ranges[k].max || undefined} data-testid={`warehouse-limits-${k}`}
                value={Number.isFinite(v[k]) ? v[k] : ""} onChange={(e) => setDraft({ ...v, [k]: e.target.value === "" ? NaN : Number(e.target.value) })} />
              <span className="block text-xs text-mute">{t(`warehouseLimits.${k}_hint`, { min: s.ranges[k].min, max: s.ranges[k].max, def: s.ranges[k].default })}</span>
              <FieldErr errs={errs} path={`/${k}`} />
            </label>
          ))}
        </div>
        {bad && <p role="alert" className="text-xs text-lateInk" data-testid="warehouse-limits-invalid">{t("warehouseLimits.invalid")}</p>}
      </section>
      {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="warehouse-limits-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="warehouse-limits-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="warehouse-limits-dialog" title={t("warehouseLimits.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
