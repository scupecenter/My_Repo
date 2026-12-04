import { Columns2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { mediaLinkTo, useMediaThumb, useTimelapse, useTimelapseSettings, type TimelapseFrame } from '@/api/media';
import { useSites } from '@/api/sites';
import { DateInput } from '@/components/DateInput';
import { QueryFallback } from '@/components/States';
import { LibraryTabs } from './LibraryTabs';
import { MediaCompare } from './MediaCompare';

/**
 * N-131: the photos of one site as a timeline of progress. A read-only view over the Media gallery (same photos, same visibility), one frame per day, week or
 * month (Settings > Documents > Media). Play steps through the frames, the slider and the strip jump to one, and "compare with the first" opens the gallery's
 * before/after compare. Off until a System Admin switches it on.
 */
function Strip({ frame, current, onPick, ar, i }: { frame: TimelapseFrame; current: boolean; onPick: () => void; ar: boolean; i: number }) {
  const th = useMediaThumb(frame.item, 'small');
  const { t } = useTranslation();
  return (
    <li className="shrink-0">
      <button type="button" onClick={onPick} aria-current={current} aria-label={t('timelapse.go_to', { date: frame.period })} data-testid={`tl-strip-${i}`}
        className={`block h-14 w-20 overflow-hidden rounded-md border-2 bg-card2 ${current ? 'border-accent' : 'border-transparent'}`}>
        {th.data ? <img src={th.data} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-[10px] text-mute">{frame.period.slice(5)}</span>}
      </button>
      <span className="mt-0.5 block text-center text-[10px] text-mute" dir={ar ? 'rtl' : 'ltr'}>{frame.period.slice(5)}</span>
    </li>
  );
}

function Viewer({ frame }: { frame: TimelapseFrame }) {
  const { t, i18n } = useTranslation();
  const th = useMediaThumb(frame.item, 'medium');
  const ar = i18n.language === 'ar';
  const name = (ar && frame.item.type.name_ar) || frame.item.type.name_en;
  return (
    <figure data-testid="tl-frame">
      <div className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md bg-card2">
        {th.data ? <img src={th.data} alt={name} className="h-full w-full object-contain" /> : <span className="p-3 text-center text-sm text-mute">{t('media.compare_no_preview')}</span>}
      </div>
      <figcaption className="mt-1 text-sm text-mute" data-testid="tl-caption"><b className="text-ink">{frame.taken_at.slice(0, 10)}</b> · {name} · {t('timelapse.photos_in_group', { count: frame.count })}</figcaption>
    </figure>
  );
}

export function MediaTimelapse() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [params, setParams] = useSearchParams();
  const settings = useTimelapseSettings();
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const siteId = params.get('site') ?? '';
  const on = settings.data?.enabled === true;
  const sites = useSites({ q: search, region_id: '', scenario: '', overall_status: '', stage_code: '' }, on && search.trim().length > 0);
  const found = (sites.data?.pages.flatMap((p) => p.items) ?? []) as { id: string; site_code?: string | null; name?: string | null }[];
  const tl = useTimelapse(siteId, from, to, on);
  const frames = useMemo(() => tl.data?.frames ?? [], [tl.data]);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [comparing, setComparing] = useState(false);
  const last = frames.length - 1;
  const at = Math.min(idx, Math.max(last, 0));
  const ms = tl.data?.frame_ms ?? 900;

  const resetKey = `${siteId}|${from}|${to}|${frames.length}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setIdx(0);
    setPlaying(false);
  }
  useEffect(() => {
    if (!playing) return undefined;
    const id = window.setInterval(() => setIdx((i) => { if (i >= last) { setPlaying(false); return i; } return i + 1; }), ms);
    return () => window.clearInterval(id);
  }, [playing, last, ms]);

  const frame = frames[at];
  const first = frames[0];
  const canCompare = !!frame && !!first && at > 0;
  const play = () => { if (at >= last) setIdx(0); setPlaying((p) => !p); };
  const to_ = frame ? mediaLinkTo(frame.item.link as Record<string, unknown>) : null;

  return (
    <div data-testid="page-media-timelapse">
      <LibraryTabs />
      <h1 className="text-lg font-bold">{t('timelapse.title')}</h1>
      <p className="mb-3 text-sm text-mute">{t('timelapse.note')}</p>
      {!settings.data ? <QueryFallback queries={[settings]} testid="tl-loading" /> : !on ? (
        <p className="card p-4 text-sm" data-testid="tl-off">{t('timelapse.off')}</p>
      ) : (
        <>
          <div className="card mb-3 grid gap-3 p-3 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-mute">{t('timelapse.site')}
              <input className="input mt-1 w-full" data-testid="tl-site-search" value={search} placeholder={t('timelapse.site_ph')} onChange={(e) => setSearch(e.target.value)} />
              {found.length > 0 && (
                <select className="input mt-1 w-full" data-testid="tl-site-select" aria-label={t('timelapse.site')} value={siteId} onChange={(e) => setParams(e.target.value ? { site: e.target.value } : {})}>
                  <option value="">—</option>
                  {found.map((s) => <option key={s.id} value={s.id}>{[s.site_code, s.name].filter(Boolean).join(' · ')}</option>)}
                </select>
              )}
            </label>
            <label className="block text-xs font-semibold text-mute">{t('timelapse.from')}<DateInput value={from} onChange={(e) => setFrom(e.target.value)} data-testid="tl-from" /></label>
            <label className="block text-xs font-semibold text-mute">{t('timelapse.to')}<DateInput value={to} onChange={(e) => setTo(e.target.value)} data-testid="tl-to" /></label>
          </div>
          {siteId === '' ? <p className="text-sm text-mute" data-testid="tl-pick-site">{t('timelapse.pick_site')}</p>
            : tl.isLoading || tl.isError ? <QueryFallback queries={[tl]} testid="tl-frames-loading" />
            : !tl.data?.enabled ? <p className="card p-4 text-sm" data-testid="tl-gallery-off">{t('timelapse.gallery_off')}</p>
            : frames.length === 0 ? <p className="card p-4 text-sm" data-testid="tl-empty">{t('timelapse.empty')}</p>
            : (
              <div className="space-y-3" data-testid="tl-player" data-frames={frames.length}>
                {frame && <Viewer frame={frame} />}
                <div className="flex items-center gap-2" dir="ltr">
                  <button type="button" className="btn min-h-11 min-w-11" aria-label={t('timelapse.prev')} data-testid="tl-prev" disabled={at === 0} onClick={() => { setPlaying(false); setIdx(at - 1); }}><SkipBack size={16} aria-hidden /></button>
                  <button type="button" className="btn btn-accent min-h-11 min-w-11" aria-label={playing ? t('timelapse.pause') : t('timelapse.play')} data-testid="tl-play" onClick={play}>{playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}</button>
                  <button type="button" className="btn min-h-11 min-w-11" aria-label={t('timelapse.next')} data-testid="tl-next" disabled={at >= last} onClick={() => { setPlaying(false); setIdx(at + 1); }}><SkipForward size={16} aria-hidden /></button>
                  <input type="range" min={0} max={last} value={at} className="min-w-0 flex-1" aria-label={t('timelapse.scrub')} data-testid="tl-range" onChange={(e) => { setPlaying(false); setIdx(Number(e.target.value)); }} />
                  <span className="shrink-0 text-xs tabular-nums text-mute" data-testid="tl-counter">{at + 1} / {frames.length}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid="tl-compare" disabled={!canCompare} onClick={() => { setPlaying(false); setComparing(true); }}><Columns2 size={14} aria-hidden /> {t('timelapse.compare_first')}</button>
                  {to_ && <Link className="text-xs font-semibold text-accentText underline" to={to_} data-testid="tl-open-record">{t('timelapse.open_record')}</Link>}
                  {tl.data?.truncated && <span className="text-xs text-mute" data-testid="tl-truncated">{t('timelapse.truncated', { shown: frames.length, total: tl.data.total_photos })}</span>}
                </div>
                <ul className="flex gap-2 overflow-x-auto pb-1" aria-label={t('timelapse.strip')} data-testid="tl-strip">
                  {frames.map((f, i) => <Strip key={`${f.period}-${f.item.id}`} frame={f} current={i === at} i={i} ar={ar} onPick={() => { setPlaying(false); setIdx(i); }} />)}
                </ul>
                {comparing && canCompare && <MediaCompare items={[first!.item, frame!.item]} ar={ar} onClose={() => setComparing(false)} />}
              </div>
            )}
        </>
      )}
    </div>
  );
}
