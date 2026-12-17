import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentsQcSettings, useSaveDocumentsQcSettings } from '@/api/qc';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings > Documents > Media, Photo proof card: the geofence radius of the QC fix photos (MB-03). A photo farther than this from the registered site point is accepted and flagged for the reviewer. */
export function PhotoProofSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDocumentsQcSettings(), save = useSaveDocumentsQcSettings();
  const [radius, setRadius] = useState<string | null>(null);
  const [webAllowed, setWebAllowed] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="pp-loading" />;
  const cur = q.data;
  const base = cur.geofence_radius_m ?? 300;
  const baseWeb = cur.web_upload_allowed ?? true;
  const web = webAllowed ?? baseWeb;
  const val = radius ?? String(base);
  const n = Number(val);
  const valid = Number.isInteger(n) && n >= 50 && n <= 5000;
  const dirty = valid && (n !== base || web !== baseWeb);
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-photo-proof-settings">
      <div><h2 className="font-bold">{t('photoProof.title')}</h2><p className="text-sm text-mute">{t('photoProof.note')}</p></div>
      <label className="block text-xs font-semibold text-mute" title={t('photoProof.radius_note')}>{t('photoProof.radius')}
        <input type="number" min={50} max={5000} step={10} className="input mt-1 w-40" data-testid="pp-radius" value={val} onChange={(e) => setRadius(e.target.value)} />
        <span className="block font-normal">{t('photoProof.radius_note')}</span></label>
      <label className="flex items-start gap-2 text-sm" title={t('photoProof.web_note')}>
        <input type="checkbox" className="mt-1" data-testid="pp-web" checked={web} onChange={(e) => setWebAllowed(e.target.checked)} />
        <span><span className="font-semibold">{t('photoProof.web')}</span><span className="block text-mute">{t('photoProof.web_note')}</span></span></label>
      {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="pp-invalid">{t('photoProof.radius_invalid')}</p>}
      <button className="btn btn-accent" data-testid="pp-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pp-dialog" title={t('photoProof.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: cur.version, reason, geofence_radius_m: n, web_upload_allowed: web }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRadius(null); setWebAllowed(null); } })}>
          <p className="text-sm text-mute">{t('photoProof.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
