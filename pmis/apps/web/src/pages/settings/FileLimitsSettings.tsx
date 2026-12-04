import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFileLimits, useSetFileLimits, type FileLimitsInput } from "@/api/fileLimits";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";
import { useSettingsPageBar } from './SettingsShell';

const KEYS = ["company_file_max_mb", "media_export_max_items", "presence_minutes", "finance_scan_max_rows"] as const;
const ENV_LABEL: Record<string, string> = {
  PMIS_IMPORT_MAX_BYTES: "env_import_bytes",
  PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES: "env_import_unzipped",
  PMIS_IMPORT_MAX_ROWS: "env_import_rows",
};

/**
 * Settings, Data, Files and exports limits (contract 0.15.2771): four numbers that used to sit in the code. Each default is the number used before, so nothing changes until a value
 * is saved. Ceilings are fixed in the code. The import limits that come from the server environment are listed below, read-only. Security limits stay in Settings > Security > Limits.
 * Own save, reason, If-Match and audit row.
 */
export function FileLimitsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useFileLimits();
  const save = useSetFileLimits();
  const [draft, setDraft] = useState<FileLimitsInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own buttons
  const badD = !!q.data && !!draft && KEYS.some((k) => !Number.isInteger(draft[k]) || draft[k] < q.data.ranges[k].min || draft[k] > q.data.ranges[k].max);
  const inShell = useSettingsPageBar({ id: 'fl', dirty: !!draft, saveDisabled: badD, enabled: true, saveTestId: 'file-limits-save', onSave: () => setOpen(true), onDiscard: () => setDraft(null) });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="file-limits-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="file-limits-loading" />;
  const s = q.data;
  const v: FileLimitsInput = draft ?? { company_file_max_mb: s.company_file_max_mb, media_export_max_items: s.media_export_max_items, presence_minutes: s.presence_minutes, finance_scan_max_rows: s.finance_scan_max_rows };
  const bad = KEYS.some((k) => !Number.isInteger(v[k]) || v[k] < s.ranges[k].min || v[k] > s.ranges[k].max);
  return (
    <div className="space-y-4" data-testid="page-file-limits">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("fileLimits.title")}</h2><p className="text-sm text-mute">{t("fileLimits.note")}</p></div>
        <div className="flex flex-wrap gap-4">
          {KEYS.map((k) => (
            <label key={k} className="block text-sm">
              <span className="font-semibold">{t(`fileLimits.${k}`)}</span>
              <input type="number" dir="ltr" className="input mt-1 w-32" min={s.ranges[k].min} max={s.ranges[k].max} step={1} aria-invalid={v[k] < s.ranges[k].min || v[k] > s.ranges[k].max || undefined} data-testid={`file-limits-${k}`}
                value={Number.isFinite(v[k]) ? v[k] : ""} onChange={(e) => setDraft({ ...v, [k]: e.target.value === "" ? NaN : Number(e.target.value) })} />
              <span className="block text-xs text-mute">{t(`fileLimits.${k}_hint`, { min: s.ranges[k].min, max: s.ranges[k].max, def: s.ranges[k].default })}</span>
              <FieldErr errs={errs} path={`/${k}`} />
            </label>
          ))}
        </div>
        {bad && <p role="alert" className="text-xs text-lateInk" data-testid="file-limits-invalid">{t("fileLimits.invalid")}</p>}
      </section>
      <section className="card space-y-2 p-4" data-testid="file-limits-env">
        <div><h3 className="font-semibold">{t("fileLimits.env_title")}</h3><p className="text-sm text-mute">{t("fileLimits.env_note")}</p></div>
        <dl className="grid gap-1 text-sm sm:grid-cols-[minmax(0,22rem)_1fr]">
          {s.environment.map((e) => (
            <div key={e.key} className="contents">
              <dt>{t(`fileLimits.${ENV_LABEL[e.key] ?? "env_other"}`)}</dt>
              <dd dir="ltr" className="font-mono" data-testid={`file-limits-env-${e.key}`}>{e.value.toLocaleString("en-US")} <span className="text-xs text-mute">({t(`fileLimits.src_${e.source}`)})</span></dd>
            </div>
          ))}
        </dl>
      </section>
      {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
      {inShell ? null : (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="file-limits-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
          <button type="button" className="btn" data-testid="file-limits-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
        </div>
      )}
      <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="file-limits-dialog" title={t("fileLimits.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
