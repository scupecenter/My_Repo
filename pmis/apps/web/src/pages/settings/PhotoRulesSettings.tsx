import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentsQcSettings, useSaveDocumentsQcSettings } from '@/api/qc';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings > Documents > Media, camera rule card (MB-04): the switch that asks for the in-app camera on a fix photo. The geofence radius has its own card (Photo proof). */
export function PhotoRulesSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDocumentsQcSettings(), save = useSaveDocumentsQcSettings();
  const [inApp, setInApp] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="dpg-loading" />;
  const cur = q.data;
  const curInApp = cur.require_in_app_camera ?? false;
  const a = inApp ?? curInApp;
  const dirty = a !== curInApp;
  const done = () => { setInApp(null); setOpen(false); };
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-photo-rules">
      <div><h2 className="font-bold">{t('photoRules.title')}</h2><p className="text-sm text-mute">{t('photoRules.note')}</p></div>
      <label aria-label={t('photoRules.in_app')} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="dpg-in-app" checked={a} onChange={(e) => setInApp(e.target.checked)} />
        <span><span className="font-semibold">{t('photoRules.in_app')}</span><span className="block text-xs text-mute">{t('photoRules.in_app_note')}</span></span></label>
      <button type="button" className="btn btn-accent" data-testid="dpg-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dpg-dialog" title={t('photoRules.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: cur.version, reason, require_in_app_camera: a }, { onSuccess: () => { toast(t('settings.audited')); done(); } })}>
          <p className="text-sm text-mute">{t('photoRules.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
