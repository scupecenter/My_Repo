import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrgTimezone, useSetOrgTimezone } from "@/api/orgTimezone";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

const ZONES: string[] = (() => {
  try { return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone"); } catch { return []; }
})();

/**
 * Settings, Screens, Regional (contract 0.15.2773): the organisation time zone, the existing setting calc.timezone. It decides today, the business date and the dates the screens show.
 * Own save, reason, If-Match and audit row. Dates already saved do not move: they are instants, only their display and the day rules change.
 */
export function OrgTimezoneSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useOrgTimezone();
  const save = useSetOrgTimezone();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="org-tz-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="org-tz-loading" />;
  const s = q.data;
  const v = draft ?? s.timezone;
  const zones = ZONES.includes(s.timezone) ? ZONES : [s.timezone, ...ZONES];
  const now = (() => { try { return new Intl.DateTimeFormat("en-GB", { timeZone: v, dateStyle: "medium", timeStyle: "short" }).format(new Date()); } catch { return ""; } })();
  return (
    <div className="space-y-4" data-testid="page-org-tz">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("orgTz.title")}</h2><p className="text-sm text-mute">{t("orgTz.note")}</p></div>
        <label className="block text-sm">
          <span className="font-semibold">{t("orgTz.zone")}</span>
          <select dir="ltr" className="input mt-1 w-72" data-testid="org-tz-zone" value={v} onChange={(e) => setDraft(e.target.value)}>
            {zones.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
          <span className="block text-xs text-mute">{t("orgTz.hint", { def: s.default })}</span>
          <FieldErr errs={errs} path="/timezone" />
        </label>
        <p className="text-sm" data-testid="org-tz-now">{t("orgTz.now")} <span dir="ltr" className="font-mono">{now}</span></p>
        {s.updated_at && <p className="text-xs text-mute">{t("orgTz.updated", { at: s.updated_at })}</p>}
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="org-tz-save" disabled={!draft || draft === s.timezone} onClick={() => setOpen(true)}>{t("common.save")}</button>
          <button type="button" className="btn" data-testid="org-tz-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
        </div>
      </section>
      <UnsavedGuard scope="settings" dirty={!!draft && draft !== s.timezone} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { timezone: v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="org-tz-dialog" title={t("orgTz.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { timezone: v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
