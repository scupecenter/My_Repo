import * as Dialog from '@radix-ui/react-dialog';
import { Columns2, SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMediaThumb, type MediaItem } from '@/api/media';
import { loadPref, savePref } from '@/lib/localPref';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * N-074: two photos of the same place at two visits, shown as a slider (the later photo is revealed over the earlier one) or side by side.
 * The older upload is "before", the newer "after". It uses the gallery's own thumbnails (medium size) and the picks of the gallery, so the
 * filters, saved views and permissions that choose which photos are listed also decide what can be compared. The chosen way of looking is a
 * personal view preference.
 */
const MODE_KEY = 'media.compare.mode';
type Mode = 'slider' | 'side';

export const compareOrder = (a: MediaItem, b: MediaItem): [MediaItem, MediaItem] => (a.uploaded_at <= b.uploaded_at ? [a, b] : [b, a]);

function Shot({ it, label, ar }: { it: MediaItem; label: string; ar: boolean }) {
  const { t } = useTranslation();
  const th = useMediaThumb(it, 'medium');
  const name = (ar && it.type.name_ar) || it.type.name_en;
  return (
    <figure className="min-w-0 flex-1" data-testid={`media-compare-${label}`}>
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-md bg-card2">
        {th.data ? <img src={th.data} alt={name} className="h-full w-full object-contain" /> : <span className="p-3 text-center text-sm text-mute">{t('media.compare_no_preview')}</span>}
      </div>
      <figcaption className="mt-1 text-xs text-mute"><b>{t(`media.compare_${label}`)}</b> · {name} · {it.uploaded_at.slice(0, 10)}</figcaption>
    </figure>
  );
}

function Slider({ before, after }: { before: MediaItem; after: MediaItem }) {
  const { t } = useTranslation();
  const [pos, setPos] = useState(50);
  const b = useMediaThumb(before, 'medium');
  const a = useMediaThumb(after, 'medium');
  if (!b.data || !a.data) return <p className="rounded-md bg-card2 p-4 text-sm text-mute" data-testid="media-compare-nopreview">{t('media.compare_no_preview')}</p>;
  // a picture comparison reads left (before) to right (after) in both languages, so the slider box is fixed left-to-right
  const cut = `inset(0 ${100 - pos}% 0 0)`;
  return (
    <div data-testid="media-compare-slider" dir="ltr">
      <div className="relative aspect-[4/3] overflow-hidden rounded-md bg-card2" dir="ltr">
        <img src={b.data} alt={t('media.compare_before')} className="absolute inset-0 h-full w-full object-contain" />
        <img src={a.data} alt={t('media.compare_after')} className="absolute inset-0 h-full w-full object-contain" style={{ clipPath: cut }} />
      </div>
      <label className="mt-2 flex items-center gap-2 text-xs text-mute">
        {t('media.compare_before')}
        <PlainInput type="range" code="media-compare-range" value={String(pos)} onChange={(nv) => setPos(Number(nv))} extra={{ min: 0, max: 100, className: 'flex-1', 'aria-label': t('media.compare_slide'), testid: 'media-compare-range' }} />
        {t('media.compare_after')}
      </label>
    </div>
  );
}

export function MediaCompare({ items, ar, onClose }: { items: [MediaItem, MediaItem]; ar: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [before, after] = compareOrder(items[0], items[1]);
  const [mode, setMode] = useState<Mode>(loadPref<Mode>(MODE_KEY, 'slider') === 'side' ? 'side' : 'slider');
  const choose = (m: Mode) => { setMode(m); savePref(MODE_KEY, m); };
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="media-compare-dialog" className="card fixed inset-x-0 top-[4vh] z-[70] mx-auto max-h-[92vh] w-[min(980px,96vw)] space-y-3 overflow-y-auto p-5">
          <div className="flex items-center gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{t('media.compare_title')}</Dialog.Title>
            <button type="button" className={`btn px-2 py-1 text-xs ${mode === 'slider' ? 'btn-accent' : ''}`} aria-pressed={mode === 'slider'} data-testid="media-compare-mode-slider" onClick={() => choose('slider')}><SlidersHorizontal size={14} aria-hidden />{t('media.compare_slider')}</button>
            <button type="button" className={`btn px-2 py-1 text-xs ${mode === 'side' ? 'btn-accent' : ''}`} aria-pressed={mode === 'side'} data-testid="media-compare-mode-side" onClick={() => choose('side')}><Columns2 size={14} aria-hidden />{t('media.compare_side')}</button>
            <Dialog.Close className="btn px-2 py-1" aria-label={t('common.close')}><X size={16} /></Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-mute">{t('media.compare_hint')}</Dialog.Description>
          {mode === 'slider'
            ? <Slider before={before} after={after} />
            : <div className="flex gap-3" data-testid="media-compare-side"><Shot it={before} label="before" ar={ar} /><Shot it={after} label="after" ar={ar} /></div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
