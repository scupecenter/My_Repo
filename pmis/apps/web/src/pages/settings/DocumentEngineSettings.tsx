import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDocumentEngineSettings, useSaveDocumentEngineSettings, type DocumentEngineSettingsInput,
} from '@/api/documentEngine';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { FieldErr } from './Calendar';

const BOOLS = [
  'enabled', 'template_generation', 'import_enabled', 'master_import_enabled', 'export_enabled',
  'scheduled_exports_enabled', 'unattended_schedules', 'require_preview_before_apply', 'require_approval',
  'allow_rollback', 'mapping_wizard_enabled', 'cleanup_whitespace', 'cleanup_dates', 'cleanup_lists',
  'notify_on_done', 'notify_on_failure',
] as const;
const INTS: { key: keyof DocumentEngineSettingsInput; min: number; max: number }[] = [
  { key: 'rollback_window_hours', min: 1, max: 8760 },
  { key: 'mapping_min_score_percent', min: 50, max: 100 },
  { key: 'max_preview_rows', min: 1, max: 1000 },
  { key: 'max_schedules_per_user', min: 1, max: 500 },
  { key: 'schedule_min_interval_hours', min: 1, max: 720 },
  { key: 'audit_retention_days', min: 30, max: 3650 },
  { key: 'job_retention_days', min: 7, max: 3650 },
];

/**
 * Settings > Data > Document engine (12703): the complete switches of the
 * Unified Document & Template Engine. Defaults keep every existing door on;
 * a save is System Admin only, with reason, step-up, If-Match and audit.
 */
export function DocumentEngineSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDocumentEngineSettings();
  const save = useSaveDocumentEngineSettings();
  const [draft, setDraft] = useState<DocumentEngineSettingsInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="document-engine-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="document-engine-settings-loading" />;
  const s = q.data;
  const current = Object.fromEntries([...BOOLS, ...INTS.map((i) => i.key)].map((k) => [k, s[k]])) as unknown as DocumentEngineSettingsInput;
  const v: DocumentEngineSettingsInput = draft ?? current;
  const bad = INTS.some((i) => {
    const n = v[i.key] as number;
    return typeof n !== 'number' || !Number.isInteger(n) || n < i.min || n > i.max;
  });
  const set = (k: keyof DocumentEngineSettingsInput, val: boolean | number) => setDraft({ ...v, [k]: val });
  const submit = (reason: string, done: (ok: boolean) => void) =>
    save.mutate({ version: s.version, body: { ...v, reason } },
      { onSuccess: () => { toast(t('settings.audited')); setDraft(null); done(true); }, onError: () => done(false) });
  return (
    <section className="card space-y-4 p-4" data-testid="page-document-engine-settings">
      <div>
        <h2 className="font-bold">{t('documentEngine.settings_title')}</h2>
        <p className="text-sm text-mute">{t('documentEngine.settings_note')}</p>
      </div>
      <div className="flex flex-wrap gap-4">
        {BOOLS.map((k) => (
          <label key={k} className="block text-sm">
            <span className="font-semibold">{t(`documentEngine.set_${k}`)}</span>
            <input type="checkbox" className="mt-1 block" data-testid={`document-engine-set-${k}`} disabled={!s.can_edit}
              checked={v[k] === true} onChange={(e) => set(k, e.target.checked)} />
            <span className="block max-w-xs text-xs text-mute">{t(`documentEngine.set_${k}_hint`)}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        {INTS.map((i) => (
          <label key={i.key} className="block text-sm">
            <span className="font-semibold">{t(`documentEngine.set_${i.key}`)}</span>
            <input type="number" dir="ltr" className="input mt-1 block w-32" min={i.min} max={i.max} step={1}
              disabled={!s.can_edit} data-testid={`document-engine-set-${i.key}`}
              value={Number.isFinite(v[i.key] as number) ? (v[i.key] as number) : ''}
              onChange={(e) => set(i.key, e.target.value === '' ? Number.NaN : Number(e.target.value))} />
            <span className="block max-w-xs text-xs text-mute">{t(`documentEngine.set_${i.key}_hint`, { min: i.min, max: i.max })}</span>
            <FieldErr errs={errs} path={`/${i.key}`} />
          </label>
        ))}
      </div>
      {bad && <p role="alert" className="text-xs text-lateInk" data-testid="document-engine-settings-invalid">{t('documentEngine.settings_invalid')}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="document-engine-settings-save"
          disabled={!draft || bad || !s.can_edit} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="document-engine-settings-discard"
          disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="document-engine-settings-dialog"
          title={t('documentEngine.settings_title')} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => submit(reason, (ok) => { if (ok) setOpen(false); })} />
      )}
    </section>
  );
}
