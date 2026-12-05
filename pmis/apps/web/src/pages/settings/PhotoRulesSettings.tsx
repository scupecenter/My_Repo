import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentsQcSettings, useSaveDocumentsQcSettings } from '@/api/qc';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings > Documents > Media, third card (Snag photo rules, MB-03 and MB-04): the geofence radius of a fix photo and the switch that asks for the in-app camera. */
export function PhotoRulesSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDocumentsQcSettings(), save = useSaveDocumentsQcSettings();
  const [radius, setRadius] = useState<string | null>(null);
  const [inApp, setInApp] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="dpg-loading" />;
  const cur = q.data;
  const curRadius = cur.photo_geofence_m ?? 300, curInApp = cur.require_in_app_camera ?? false;
  const r = radius ?? String(curRadius), a = inApp ?? curInApp;
  const n = Number(r);
  const valid = Number.isInteger(n) && n >= 50 && n <= 100000;
  const dirty = n !== curRadius || a !== curInApp;
  const done = () => { setRadius(null); setInApp(null); setOpen(false); };
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-photo-rules">
      <div><h2 className="font-bold">{t('photoRules.title')}</h2><p className="text-sm text-mute">{t('photoRules.note')}</p></div>
      <label className="block text-xs font-semibold text-mute">{t('photoRules.radius')}
        <input type="number" min={50} max={100000} step={1} className="input mt-1 w-full" data-testid="dpg-radius" value={r} onChange={(e) => setRadius(e.target.value)} />
        <span className="font-normal">{t('photoRules.radius_note')}</span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="dpg-in-app" checked={a} onChange={(e) => setInApp(e.target.checked)} />
        <span><span className="font-semibold">{t('photoRules.in_app')}</span><span className="block text-xs text-mute">{t('photoRules.in_app_note')}</span></span></label>
      {!valid && <p role="alert" className="text-lateInk" data-testid="dpg-invalid">{t('photoRules.invalid')}</p>}
      <button className="btn btn-accent" data-testid="dpg-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dpg-dialog" title={t('photoRules.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: cur.version, reason, ...(n !== curRadius ? { photo_geofence_m: n } : {}), ...(a !== curInApp ? { require_in_app_camera: a } : {}) }, { onSuccess: () => { toast(t('settings.audited')); done(); } })}>
          <p className="text-sm text-mute">{t('photoRules.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
