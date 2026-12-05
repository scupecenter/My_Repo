import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useDocumentsQcSettings, useSaveDocumentsQcSettings } from '@/api/qc';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * SET-DEEP-8: Settings > Documents > Photo and QC rules. The two settings of GET/PUT /settings/documents-qc (migration 0056): the EXIF tolerance of a fix photo
 * (qc.exif_tolerance_hours, default 24, 0 to 168) and whether a new version of an approved record keeps the approval of its unchanged document slots (default off).
 * Saved with a reason, If-Match and an audit row; the server decides who may save (the document types door).
 */
export function DocumentsQcSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useDocumentsQcSettings(), save = useSaveDocumentsQcSettings();
  const [f, setF] = useState<{ hours: string; inherit: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const can = !!me && (!!me.is_system_admin || me.effective.grants.some((g) => g.module_key === 'document_types' && (g.action as string) === 'edit'));
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dqc-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const v = f ?? { hours: String(q.data.exif_tolerance_hours), inherit: q.data.new_version_inherit };
  const n = Number(v.hours);
  const bad = v.hours.trim() === '' || !Number.isInteger(n) || n < 0 || n > 168;
  return (
    <div className="space-y-4" data-testid="page-dqc-settings">
      <section className="card space-y-3 p-4">
        <h2 className="font-bold">{t('dqc.title')}</h2>
        <label className="block text-sm font-semibold">{t('dqc.exif_hours')}
          <input type="number" min={0} max={168} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="dqc-exif-hours" value={v.hours} onChange={(e) => setF({ ...v, hours: e.target.value })} />
          <span className="mt-1 block text-xs font-normal text-mute">{t('dqc.exif_hours_note', { zone: q.data.exif_time_zone ?? 'Africa/Tripoli' })}</span>
          {bad && <span role="alert" className="mt-1 block text-xs font-normal text-lateInk" data-testid="dqc-exif-bad">{t('dqc.exif_hours_bad')}</span>}
          <FieldErr errs={errs} path="/exif_tolerance_hours" />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" disabled={!can} data-testid="dqc-inherit" checked={v.inherit} onChange={(e) => setF({ ...v, inherit: e.target.checked })} />
          <span><span className="font-semibold">{t('dqc.inherit')}</span><span className="block text-xs text-mute">{t('dqc.inherit_note')}</span></span>
        </label>
        <FieldErr errs={errs} path="/new_version_inherit" />
      </section>
      {q.data.updated_at && <p className="text-xs text-mute">{t('dqc.updated', { at: q.data.updated_at })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="dqc-save" disabled={!f || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="dqc-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="dqc-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dqc-dialog" title={t('dqc.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version, reason, exif_tolerance_hours: n, new_version_inherit: v.inherit }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
