import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentsQcSettings, useSaveDocumentsQcSettings } from '@/api/qc';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * C3-06 (b): Settings > Documents > QC (contract 0.12.4, Q229 / Q232 / Q195). The documents and QC settings: whether a
 * new version of an approved register record keeps the approval of its unchanged document slots, and the tolerance of
 * the EXIF date of a fix photo (0–168 whole hours). The EXIF time zone and the virus scan are shown read-only; the
 * scan is set on the server by the installer. Read: GET /settings/documents-qc. Write: PUT with a reason and If-Match,
 * audited; unknown keys are refused.
 */
export function DocumentsQc() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDocumentsQcSettings(), save = useSaveDocumentsQcSettings();
  const [draft, setDraft] = useState<{ new_version_inherit: boolean; exif_tolerance_hours: number } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-documents-qc"><QueryFallback queries={[q]} testid="dq-loading" /></section>;
  const d = q.data;
  const v = draft ?? { new_version_inherit: d.new_version_inherit, exif_tolerance_hours: d.exif_tolerance_hours };
  const errs = fieldErrors(save.error);
  const tolOk = Number.isInteger(v.exif_tolerance_hours) && v.exif_tolerance_hours >= 0 && v.exif_tolerance_hours <= 168;
  const body = (reason: string) => ({ version: d.version, reason, new_version_inherit: v.new_version_inherit, exif_tolerance_hours: v.exif_tolerance_hours });
  return (
    <section className="card space-y-3 p-4" data-testid="page-documents-qc">
      <h2 className="font-bold">{t('documentsQc.title')}</h2>
      <p className="text-sm text-mute">{t('documentsQc.note')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dq-inherit" checked={v.new_version_inherit} onChange={(e) => setDraft({ ...v, new_version_inherit: e.target.checked })} />
        {t('documentsQc.inherit')}
      </label>
      <p className="text-xs text-mute">{t('documentsQc.inherit_hint')}</p>
      <label className="block text-sm font-semibold">{t('documentsQc.tolerance')}
        <input type="number" className="input mt-1" min={0} max={168} step={1} data-testid="dq-tolerance" value={v.exif_tolerance_hours}
          onChange={(e) => setDraft({ ...v, exif_tolerance_hours: e.target.value === '' ? 0 : Number(e.target.value) })} />
      </label>
      <p className="text-xs text-mute">{t('documentsQc.tolerance_hint')}</p>
      <dl className="space-y-1 text-sm">
        <div className="flex gap-2"><dt className="text-mute">{t('documentsQc.time_zone')}</dt><dd className="font-semibold" data-testid="dq-time-zone">{d.exif_time_zone ?? '—'}</dd></div>
        <div className="flex gap-2"><dt className="text-mute">{t('documentsQc.scan_mode')}</dt><dd className="font-semibold" data-testid="dq-scan-mode">{d.scan?.mode ?? '—'}</dd></div>
        <div className="flex gap-2"><dt className="text-mute">{t('documentsQc.scan_failure')}</dt><dd className="font-semibold" data-testid="dq-scan-failure">{d.scan?.on_failure ?? '—'}</dd></div>
      </dl>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      {!tolOk && <p role="alert" className="text-xs text-lateInk" data-testid="dq-tolerance-error">{t('documentsQc.tolerance_range')}</p>}
      <p className="mono text-xs text-mute" data-testid="dq-version">{t('scopeMatch.version', { version: d.version })}</p>
      <button className="btn btn-accent" data-testid="dq-save" disabled={!draft || !tolOk} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dq-dialog" title={t('documentsQc.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
