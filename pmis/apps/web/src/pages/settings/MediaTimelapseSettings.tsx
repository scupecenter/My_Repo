import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetTimelapseSettings, useTimelapseSettings, type MediaTimelapseSettings } from '@/api/media';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = Pick<MediaTimelapseSettings, 'enabled' | 'group_by' | 'max_frames' | 'include_snag_photos' | 'frame_ms'>;

/** Settings > Documents > Media, third card (N-131 Photo timelapse): the on/off switch (OFF by default), how photos are grouped into frames, the frame cap and the play speed. */
export function MediaTimelapseSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useTimelapseSettings(), set = useSetTimelapseSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="tls-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, group_by: cur.group_by, max_frames: cur.max_frames, include_snag_photos: cur.include_snag_photos, frame_ms: cur.frame_ms };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const okRange = v.max_frames >= 10 && v.max_frames <= 200 && v.frame_ms >= 300 && v.frame_ms <= 5000 && Number.isInteger(v.max_frames) && Number.isInteger(v.frame_ms);
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-media-timelapse-settings">
      <div><h2 className="font-bold">{t('timelapseSettings.title')}</h2><p className="text-sm text-mute">{t('timelapseSettings.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="tls-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('timelapseSettings.enabled')}</span><span className="block text-xs text-mute">{t('timelapseSettings.enabled_note')}</span></span></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-xs font-semibold text-mute">{t('timelapseSettings.group_by')}
          <select className="input mt-1 w-full" data-testid="tls-group" value={v.group_by} disabled={ro} onChange={(e) => patch({ group_by: e.target.value as Draft['group_by'] })}>
            {(['day', 'week', 'month'] as const).map((g) => <option key={g} value={g}>{t(`timelapseSettings.by_${g}`)}</option>)}
          </select>
          <span className="font-normal">{t('timelapseSettings.group_by_note')}</span></label>
        <label className="block text-xs font-semibold text-mute">{t('timelapseSettings.max_frames')}
          <input type="number" min={10} max={200} step={1} className="input mt-1 w-full" data-testid="tls-max" value={v.max_frames} disabled={ro} onChange={(e) => patch({ max_frames: Number(e.target.value) })} />
          <span className="font-normal">{t('timelapseSettings.max_frames_note')}</span></label>
        <label className="block text-xs font-semibold text-mute">{t('timelapseSettings.frame_ms')}
          <input type="number" min={300} max={5000} step={100} className="input mt-1 w-full" data-testid="tls-ms" value={v.frame_ms} disabled={ro} onChange={(e) => patch({ frame_ms: Number(e.target.value) })} />
          <span className="font-normal">{t('timelapseSettings.frame_ms_note')}</span></label>
      </div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="tls-snags" checked={v.include_snag_photos} disabled={ro} onChange={(e) => patch({ include_snag_photos: e.target.checked })} />
        <span><span className="font-semibold">{t('timelapseSettings.snags')}</span><span className="block text-xs text-mute">{t('timelapseSettings.snags_note')}</span></span></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty && okRange} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="tls-readonly">{t('timelapseSettings.readonly')}</p>
        : <button className="btn btn-accent" data-testid="tls-save" disabled={!dirty || !okRange} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="tls-dialog" title={t('timelapseSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('timelapseSettings.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
