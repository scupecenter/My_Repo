import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrgTimeZone, useSetOrgTimeZone } from "@/api/orgTimeZone";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

const ZONES: string[] = (() => {
  try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { return []; }
})();

/** The wall-clock time in a zone, or null when the browser does not know the name. */
function nowIn(zone: string): string | null {
  try { return new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(new Date()); } catch { return null; }
}

/**
 * Settings, Data, Time zone (contract 0.15.4873): the organisation time zone, the setting `calc.timezone`. The default is Africa/Tripoli, the zone used before, so nothing changes until a
 * value is saved. It sets "today" for SLA ages, the hour of the nightly jobs, day counts and date filters. Own save, reason, If-Match and audit row.
 */
export function OrgTimeZoneSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useOrgTimeZone();
  const save = useSetOrgTimeZone();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  const list = useMemo(() => (ZONES.includes("Africa/Tripoli") ? ZONES : ["Africa/Tripoli", ...ZONES]), []);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="tz-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="tz-loading" />;
  const s = q.data;
  const v = draft ?? s.time_zone;
  const now = nowIn(v.trim());
  const dirty = draft !== null && draft.trim() !== s.time_zone;
  const submit = (reason: string, done: () => void) => save.mutate({ version: s.version, body: { time_zone: v.trim(), reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); done(); } });
  return (
    <div className="space-y-4" data-testid="page-time-zone">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("orgTimeZone.title")}</h2><p className="text-sm text-mute">{t("orgTimeZone.note")}</p></div>
        <label className="block text-sm">
          <span className="font-semibold">{t("orgTimeZone.label")}</span>
          <input dir="ltr" list="tz-list" className="input mt-1 w-72" data-testid="tz-input" value={v} onChange={(e) => setDraft(e.target.value)} />
          <datalist id="tz-list">{list.map((z) => <option key={z} value={z} />)}</datalist>
          <span className="block text-xs text-mute">{t("orgTimeZone.hint", { def: s.default })}</span>
          {now ? <span className="block text-xs text-mute" data-testid="tz-now">{t("orgTimeZone.now", { time: now })}</span> : <span className="block text-xs text-lateInk" data-testid="tz-unknown">{t("orgTimeZone.invalid")}</span>}
          <FieldErr errs={errs} path="/time_zone" />
        </label>
        {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="tz-save" disabled={!dirty || !now} onClick={() => setOpen(true)}>{t("orgTimeZone.save")}</button>
          <button type="button" className="btn" data-testid="tz-discard" disabled={draft === null} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
        </div>
      </section>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { time_zone: v.trim(), reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="tz-dialog" title={t("orgTimeZone.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => submit(reason, () => setOpen(false))} />
      )}
    </div>
  );
}
