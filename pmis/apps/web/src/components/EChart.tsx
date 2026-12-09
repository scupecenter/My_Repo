import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { chartFileName, chartToPng, saveBlob } from '@/lib/chartPng';
import { motionReduced } from '@/lib/motion';
import { useExtra } from '@/lib/uiExtras';
import { Tip } from './Tip';
import { useEffect, useRef, useState } from 'react';
import type { ChartHandle } from '@/lib/echarts';
import { useLoadingPolish } from '@/lib/loadingPolish';
import { LoadingSkeleton, type ChartSkeletonKind } from './States';

/** Colours of the active theme, read from the design tokens so a theme or brand change needs no chart code. */
export interface Palette { ink: string; mute: string; line: string; card: string; done: string; open: string; wait: string; late: string; lock: string; accent: string; pipe: string }

export function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const g = (n: string, d: string) => cs.getPropertyValue(`--${n}`).trim() || d;
  return {
    ink: g('ink', '#1f2937'), mute: g('mute', '#6b7280'), line: g('line', '#e5e7eb'), card: g('card', '#ffffff'), done: g('done', '#16a34a'), open: g('open', '#2563eb'),
    wait: g('wait', '#d97706'), late: g('late', '#dc2626'), lock: g('lock', '#9ca3af'), accent: g('accent', '#0f766e'), pipe: g('pipe', '#e5e7eb'),
  };
}

/** Changes when the theme, the direction or the language changes, so charts redraw with the right colours and side. */
function useEnvKey(): string {
  const read = () => `${document.documentElement.getAttribute('data-theme') ?? 'light'}|${document.documentElement.dir}|${document.documentElement.lang}`;
  const [k, setK] = useState(read);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => setK(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'dir', 'lang'] });
    return () => mo.disconnect();
  }, []);
  return k;
}

let canvasOk: boolean | undefined;
/** A canvas chart needs a 2d context. A browser always has one; jsdom (the unit tests) has none, and zrender would then throw in its next animation frame, after the test ended. */
function canPaintCanvas(): boolean {
  if (canvasOk === undefined) {
    try { canvasOk = !!document.createElement('canvas').getContext?.('2d'); } catch { canvasOk = false; }
  }
  return canvasOk;
}

/** The structural signature of a built option: the series kinds and the coordinate pieces. A change means a merge cannot morph the old drawing. */
function shapeOf(o: unknown): string {
  const r = (o ?? {}) as { series?: { type?: string }[]; xAxis?: unknown; yAxis?: unknown; geo?: unknown; calendar?: unknown; visualMap?: unknown };
  const list = Array.isArray(r.series) ? r.series : [r.series];
  return JSON.stringify({ s: list.map((s) => s?.type ?? ''), x: !!r.xAxis, y: !!r.yAxis, g: !!r.geo, c: !!r.calendar, v: !!r.visualMap });
}

/** The skeleton kind of a built option: its first series decides (line, pie/ring, else bars). */
export function skeletonKindOf(o: unknown): ChartSkeletonKind {
  const r = (o ?? {}) as { series?: { type?: string } | { type?: string }[] };
  const first = Array.isArray(r.series) ? r.series[0] : r.series;
  return first?.type === 'line' ? 'line' : first?.type === 'pie' ? 'pie' : 'bar';
}

/**
 * An ECharts chart (loaded on demand). `build` makes the option from the palette; it should be memoised on the data. The chart is decorative for
 * assistive technology: `label` is its text alternative, and every number it shows is also on the page as text.
 * 0.15.1940 (LP): while the chart engine is on its way a chart-shaped skeleton holds the space; on the first load the bars and lines draw up to
 * their values once, and a data refresh slides the values to their new ones (merge, never a redraw). Only a theme, direction or language change,
 * or a different chart shape (bars to ring, say), rebuilds. The motion follows the loading polish of Settings > Screens > Interface (off or the
 * reduced-motion choice: no animation; subtle: quick), like the count-up and the skeletons.
 */
export function EChart({ build, height = 220, label, testid, renderer = 'svg', onClick, kind }: {
  build: (p: Palette, rtl: boolean) => unknown; height?: number | string; label: string; testid?: string;
  /** canvas for the site map (many animated marks); svg elsewhere */
  renderer?: 'svg' | 'canvas';
  /** a click on a mark: ECharts' event parameters (the site map opens the site card from `data`) */
  onClick?: (params: { data?: unknown; seriesId?: string }) => void;
  /** the shape of the loading skeleton (bar, line, pie); left out, it follows the first series of the built option */
  kind?: ChartSkeletonKind;
}) {
  const { t } = useTranslation();
  const showPng = useExtra('chart_png');
  const [pngFailed, setPngFailed] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartHandle | null>(null);
  const latest = useRef(build);
  const click = useRef(onClick);
  useEffect(() => { click.current = onClick; });
  const env = useEnvKey();
  useEffect(() => { latest.current = build; });
  const polish = useLoadingPolish();
  const [ready, setReady] = useState(false);
  const [derivedKind] = useState<ChartSkeletonKind>(() => { try { return skeletonKindOf(build(readPalette(), document.documentElement.dir === 'rtl')); } catch { return 'bar'; } });
  const appliedEnv = useRef(env);
  const appliedShape = useRef('');

  /** The motion the loading polish level allows: off (or the reduced-motion choice) freezes the chart, subtle shortens it, full lets it draw. */
  const motion = () => {
    if (!polish.charts || motionReduced()) return { animation: false as const };
    return polish.subtle ? { animationDuration: 300, animationDurationUpdate: 300 } : {};
  };

  useEffect(() => {
    let dead = false;
    let ro: ResizeObserver | undefined;
    // Wait for the fonts, so text is measured with Cairo and not with the fallback (legends and labels would overlap in Arabic otherwise).
    const fonts = typeof document !== 'undefined' && document.fonts?.ready ? document.fonts.ready.catch(() => undefined) : Promise.resolve();
    void Promise.all([import('@/lib/echarts'), fonts]).then(([{ init }]) => {
      if (dead || !el.current) return;
      if (renderer === 'canvas' && !canPaintCanvas()) { setReady(true); return; }
      const c = init(el.current, renderer);
      c.on('click', (p) => click.current?.(p as { data?: unknown; seriesId?: string }));
      chart.current = c;
      const first = Object.assign({}, latest.current(readPalette(), document.documentElement.dir === 'rtl'), motion());
      appliedShape.current = shapeOf(first);
      c.setOption(first, true);
      setReady(true);
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => c.resize());
        ro.observe(el.current);
      }
    }).catch(() => { if (!dead) setReady(true); });
    return () => { dead = true; ro?.disconnect(); try { chart.current?.dispose(); } catch { /* canvas already gone (jsdom or a torn-down page) */ } chart.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the renderer is fixed for the life of the chart
  }, []);

  useEffect(() => {
    const c = chart.current;
    if (!c) { appliedEnv.current = env; return; }
    const next = Object.assign({}, build(readPalette(), document.documentElement.dir === 'rtl'), motion());
    // A data refresh merges, so the values slide to their new ones without an entrance replay; a new theme/direction/language or a new chart
    // shape (bars to ring, say) cannot morph, so only those rebuild.
    const shape = shapeOf(next);
    const rebuild = appliedEnv.current !== env || appliedShape.current !== shape;
    appliedEnv.current = env;
    appliedShape.current = shape;
    c.setOption(next, rebuild);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- motion() reads only what is already in the dependency list
  }, [build, env, polish.charts, polish.subtle]);

  const download = async () => {
    if (!el.current) return;
    const blob = await chartToPng(el.current, readPalette().card);
    if (blob) { setPngFailed(false); saveBlob(blob, chartFileName(label)); } else setPngFailed(true);
  };
  const chartDiv = <div ref={el} role="img" aria-label={label} data-testid={testid} style={{ height: '100%', width: '100%', direction: 'ltr' }} />;
  return (
    <div className="group relative" style={{ height, width: '100%' }}>
      {!ready && (
        <div className="absolute inset-0">
          <LoadingSkeleton variant="chart" chartKind={kind ?? derivedKind} testid={testid ? `${testid}-loading` : 'state-loading'} />
        </div>
      )}
      {chartDiv}
      {showPng && (
        <Tip text={pngFailed ? t('chart.png_failed') : t('chart.png')}>
          <button type="button" className="btn absolute end-1 top-1 px-1.5 py-1 opacity-60 hover:opacity-100 focus-visible:opacity-100" aria-label={t('chart.png')} data-testid={testid ? `${testid}-png` : 'chart-png'} onClick={() => void download()}>
            <Download size={13} aria-hidden />
          </button>
        </Tip>
      )}
    </div>
  );
}
