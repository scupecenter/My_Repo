import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMediaStampSettings, useSetMediaStampSettings, type MediaStampSettings } from '@/api/media';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = Pick<MediaStampSettings, 'enabled' | 'corner' | 'lines' | 'radius_m' | 'outside_radius'>;
const CORNERS = ['top_left', 'top_right', 'bottom_left', 'bottom_right'] as const;
const LINES = ['site_name', 'site_name_ar', 'site_code', 'coordinates', 'date_time', 'gps_accuracy', 'uploader', 'task'] as const;

/** Settings > Documents > Media, third card (N-132): the text burned into a copy of a photo at upload, where it sits, which lines it shows, and what happens to a photo taken outside the site radius. The original is never changed. */
export function PhotoStampSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMediaStampSettings(), set = useSetMediaStampSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="ps-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, corner: cur.corner, lines: cur.lines, radius_m: cur.radius_m, outside_radius: cur.outside_radius };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const toggle = (l: (typeof LINES)[number]) => {
    const on = v.lines.includes(l);
    if (!on && v.lines.length >= 4) return;
    patch({ lines: on ? v.lines.filter((x) => x !== l) : LINES.filter((x) => x === l || v.lines.includes(x)) });
  };
  const done = () => setDraft(null);
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-photo-stamp-settings">
      <div><h2 className="font-bold">{t('photoStamp.title')}</h2><p className="text-sm text-mute">{t('photoStamp.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="ps-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('photoStamp.enabled')}</span><span className="block text-xs text-mute">{t('photoStamp.enabled_note')}</span></span></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-xs font-semibold text-mute">{t('photoStamp.corner')}
          <select className="input mt-1 w-full" data-testid="ps-corner" value={v.corner} disabled={ro} onChange={(e) => patch({ corner: e.target.value as Draft['corner'] })}>
            {CORNERS.map((c) => <option key={c} value={c}>{t(`photoStamp.corner_${c}`)}</option>)}
          </select></label>
        <label className="block text-xs font-semibold text-mute">{t('photoStamp.radius')}
          <input type="number" min={50} max={100000} className="input mt-1 w-full" data-testid="ps-radius" value={v.radius_m} disabled={ro} onChange={(e) => patch({ radius_m: Number(e.target.value) })} />
          <span className="font-normal">{t('photoStamp.radius_note')}</span></label>
        <label className="block text-xs font-semibold text-mute">{t('photoStamp.outside')}
          <select className="input mt-1 w-full" data-testid="ps-outside" value={v.outside_radius} disabled={ro} onChange={(e) => patch({ outside_radius: e.target.value as Draft['outside_radius'] })}>
            <option value="warn">{t('photoStamp.outside_warn')}</option>
            <option value="block">{t('photoStamp.outside_block')}</option>
          </select></label>
      </div>
      <fieldset className="space-y-1" data-testid="ps-lines">
        <legend className="text-xs font-semibold text-mute">{t('photoStamp.lines', { max: 4 })}</legend>
        <div className="grid gap-1 sm:grid-cols-2">
          {LINES.map((l) => (
            <label key={l} className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid={`ps-line-${l}`} checked={v.lines.includes(l)} disabled={ro || (!v.lines.includes(l) && v.lines.length >= 4)} onChange={() => toggle(l)} />{t(`photoStamp.line_${l}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { done(); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="ps-readonly">{t('photoStamp.readonly')}</p>
        : <button className="btn btn-accent" data-testid="ps-save" disabled={!dirty || v.lines.length === 0} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ps-dialog" title={t('photoStamp.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); done(); } })}>
          <p className="text-sm text-mute">{t('photoStamp.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
