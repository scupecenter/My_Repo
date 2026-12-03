import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useJobRegistry } from "@/api/jobRegistry";
import { useRunNow, useSchedules, useSetSchedules, type RunNowCode, type SchedulesInput } from "@/api/schedules";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";
import { useSettingsPageBar } from './SettingsShell';

const HOURS = ["daily", "storage_purge", "malware_rescan", "integrity"] as const;
const hh = (n: number) => `${String(n).padStart(2, "0")}:00`;

/**
 * Settings, Data, Schedules (contract 0.15.2772): the hour of the four nightly jobs and a run-now button for each job the scheduler runs. Each default is the hour used before, so nothing
 * changes until a value is saved. Intervals stay in the code. The on/off switches stay in Logs > Job runs (the job registry); they are listed here read-only. Own save, reason, If-Match and audit row.
 */
export function SchedulesSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSchedules();
  const reg = useJobRegistry();
  const save = useSetSchedules();
  const run = useRunNow();
  const [draft, setDraft] = useState<SchedulesInput | null>(null);
  const [open, setOpen] = useState(false);
  const [runCode, setRunCode] = useState<RunNowCode | null>(null);
  const errs = fieldErrors(save.error);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own buttons
  const inShell = useSettingsPageBar({ id: 'sch', dirty: !!draft, saveDisabled: false, enabled: true, saveTestId: 'schedules-save', onSave: () => setOpen(true), onDiscard: () => setDraft(null) });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="schedules-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="schedules-loading" />;
  const s = q.data;
  const v: SchedulesInput = draft ?? { daily: s.daily, storage_purge: s.storage_purge, malware_rescan: s.malware_rescan, integrity: s.integrity };
  return (
    <div className="space-y-4" data-testid="page-schedules">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("schedules.title")}</h2><p className="text-sm text-mute">{t("schedules.note")}</p></div>
        {!s.enabled && <p className="text-xs text-lateInk" data-testid="schedules-off">{t("schedules.timers_off")}</p>}
        <div className="flex flex-wrap gap-4">
          {HOURS.map((k) => (
            <label key={k} className="block text-sm">
              <span className="font-semibold">{t(`schedules.job_${k}`)}</span>
              <select dir="ltr" className="input mt-1 w-28" data-testid={`schedules-${k}`} value={v[k]} onChange={(e) => setDraft({ ...v, [k]: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hh(h)}</option>)}
              </select>
              <span className="block text-xs text-mute">{t(`schedules.job_${k}_hint`, { def: hh(s.defaults[k]) })}</span>
              <FieldErr errs={errs} path={`/${k}`} />
            </label>
          ))}
        </div>
        {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
        {inShell ? null : (
          <div className="flex gap-2">
            <button type="button" className="btn btn-accent" data-testid="schedules-save" disabled={!draft} onClick={() => setOpen(true)}>{t("common.save")}</button>
            <button type="button" className="btn" data-testid="schedules-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
          </div>
        )}
      </section>
      <section className="card space-y-2 p-4" data-testid="schedules-run">
        <div><h3 className="font-semibold">{t("schedules.run_title")}</h3><p className="text-sm text-mute">{t("schedules.run_note")}</p></div>
        <ul className="divide-y divide-line text-sm">
          {s.run_now.map((c) => (
            <li key={c} className="flex items-center justify-between gap-3 py-2">
              <span>{t(`schedules.run_${c}`)}</span>
              <button type="button" className="btn" data-testid={`schedules-run-${c}`} onClick={() => setRunCode(c as RunNowCode)}>{t("schedules.run_button")}</button>
            </li>
          ))}
        </ul>
        <Link className="text-sm underline" to="/admin/logs/job-runs">{t("schedules.see_runs")}</Link>
      </section>
      <section className="card space-y-2 p-4" data-testid="schedules-registry">
        <div><h3 className="font-semibold">{t("schedules.reg_title")}</h3><p className="text-sm text-mute">{t("schedules.reg_note")}</p></div>
        <table className="w-full text-sm">
          <tbody>
            {(reg.data?.items ?? []).map((r) => (
              <tr key={r.code} className="border-b border-line" data-testid={`schedules-reg-${r.code}`}>
                <td className="py-1">{r.label_en}</td>
                <td className="py-1 text-mute">{t(`schedules.cadence_${r.cadence}`)}</td>
                <td className="py-1">{t(r.is_active ? "logs.job_registry_on" : "logs.job_registry_off")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="schedules-dialog" title={t("schedules.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
      {runCode && (
        <FormDialog open onClose={() => setRunCode(null)} testid="schedules-run-dialog" title={t(`schedules.run_${runCode}`)} busy={run.isPending} error={run.isError ? errText(run.error, t) : null}
          onSubmit={(reason) => run.mutate({ code: runCode, reason }, { onSuccess: () => { toast(t("schedules.started")); setRunCode(null); } })} />
      )}
    </div>
  );
}
