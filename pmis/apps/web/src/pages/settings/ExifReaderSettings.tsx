import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMediaExifSettings, useSetMediaExifSettings } from '@/api/media';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/** Settings > Documents > Media, fourth card (ENG-21): the switch of the shared EXIF reader. A photo from the in-app camera has no EXIF; when this is on its device clock stands in for the missing capture date. */
export function ExifReaderSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMediaExifSettings(), set = useSetMediaExifSettings();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="ex-loading" />;
  const cur = q.data;
  const v = draft ?? cur.use_device_fix;
  const dirty = v !== cur.use_device_fix;
  const ro = !cur.can_edit;
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-exif-reader-settings">
      <div><h2 className="font-bold">{t('exifReader.title')}</h2><p className="text-sm text-mute">{t('exifReader.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="ex-device-fix" checked={v} disabled={ro} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t('exifReader.device_fix')}</span><span className="block text-xs text-mute">{t('exifReader.device_fix_note')}</span></span></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, use_device_fix: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="ex-readonly">{t('exifReader.readonly')}</p>
        : <button className="btn btn-accent" data-testid="ex-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ex-dialog" title={t('exifReader.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, use_device_fix: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('exifReader.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
