import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { chartFileName, chartToPng, saveBlob } from '@/lib/chartPng';
import { motionReduced } from '@/lib/motion';
import { useLoadingPolish } from '@/lib/loadingPolish';
import { useExtra } from '@/lib/uiExtras';
import { Tip } from './Tip';
import { ChartSkeleton, type ChartShape } from './ChartSkeleton';
import { useEffect, useRef, useState } from 'react';
import type { ChartHandle } from '@/lib/echarts';

/** Colours of the active theme, read from the design tokens so a theme or brand change needs no chart code. */
export interface Palette { ink: string; mute: string; line: string; card: string; done: string; open: string; wait: string; late: string; lock: string; accent: string; pipe: string }

function readPalette(): Palette {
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

/**
 * An ECharts chart (loaded on demand). `build` makes the option from the palette; it should be memoised on the data. The chart is decorative for
 * assistive technology: `label` is its text alternative, and every number it shows is also on the page as text.
 */
/** What the chart is drawn as, so the placeholder before the first draw has the same shape. */
function shapeOf(option: unknown): string {
  const s = (option as { series?: unknown })?.series;
  const list = Array.isArray(s) ? s : s ? [s] : [];
  return list.map((x) => (x as { type?: string })?.type ?? '').join(',');
}

export function EChart({ build, height = 220, label, testid, renderer = 'svg', onClick, kind = 'bar' }: {
  build: (p: Palette, rtl: boolean) => unknown; height?: number | string; label: string; testid?: string;
  /** bar, line or pie (a ring or gauge): the shape of the placeholder shown until the first draw. Default bar. */
  kind?: ChartShape;
  /** canvas for the site map (many animated marks); svg elsewhere */
  renderer?: 'svg' | 'canvas';
  /** a click on a mark: ECharts' event parameters (the site map opens the site card from `data`) */
  onClick?: (params: { data?: unknown; seriesId?: string }) => void;
}) {
  const { t } = useTranslation();
  const showPng = useExtra('chart_png');
  const polish = useExtra('chart_polish');
  const loading = useLoadingPolish();
  // 0.15.1940 (LP): chart motion follows the loading polish (off/reduced: frozen, subtle: quick, full: draw up once then slide).
  const motion = () => (!loading.charts || motionReduced() ? { animation: false as const } : loading.subtle ? { animationDuration: 300, animationDurationUpdate: 300 } : {});
  const [ready, setReady] = useState(false);
  const drawn = useRef<{ env: string; shape: string } | null>(null);
  const [pngFailed, setPngFailed] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartHandle | null>(null);
  const latest = useRef(build);
  const click = useRef(onClick);
  useEffect(() => { click.current = onClick; });
  const env = useEnvKey();
  const envRef = useRef(env);
  useEffect(() => { envRef.current = env; });
  useEffect(() => { latest.current = build; });

  useEffect(() => {
    let dead = false;
    let ro: ResizeObserver | undefined;
    // Wait for the fonts, so text is measured with IBM Plex and not with the fallback (legends and labels would overlap in Arabic otherwise).
    const fonts = typeof document !== 'undefined' && document.fonts ? document.fonts.ready.catch(() => undefined) : Promise.resolve();
    void Promise.all([import('@/lib/echarts'), fonts]).then(([{ init }]) => {
      if (dead || !el.current) return;
      if (renderer === 'canvas' && !canPaintCanvas()) return;
      const c = init(el.current, renderer);
      c.on('click', (p) => click.current?.(p as { data?: unknown; seriesId?: string }));
      chart.current = c;
      const first = latest.current(readPalette(), document.documentElement.dir === 'rtl');
      c.setOption(Object.assign({}, first, motion()), true);
      drawn.current = { env: envRef.current, shape: shapeOf(first) };
      setReady(true);
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => c.resize());
        ro.observe(el.current);
      }
    }).catch(() => undefined);
    return () => { dead = true; ro?.disconnect(); try { chart.current?.dispose(); } catch { /* canvas already gone (jsdom or a torn-down page) */ } chart.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the renderer is fixed for the life of the chart
  }, []);

  useEffect(() => {
    if (!chart.current) return;
    const opt = build(readPalette(), document.documentElement.dir === 'rtl');
    const shape = shapeOf(opt);
    const same = !!drawn.current && drawn.current.env === env && drawn.current.shape === shape;
    // Smooth updates (a device choice, off by default): a refresh of the same chart merges, so the values slide and nothing replays. A change of theme,
    // direction, language or chart shape still rebuilds. Reduced motion turns every animation off.
    chart.current.setOption(Object.assign({}, opt, motion()), !(polish && same));
    drawn.current = { env, shape };
  }, [build, env, polish]);

  const download = async () => {
    if (!el.current) return;
    const blob = await chartToPng(el.current, readPalette().card);
    if (blob) { setPngFailed(false); saveBlob(blob, chartFileName(label)); } else setPngFailed(true);
  };
  const chartDiv = <div ref={el} role="img" aria-label={label} data-testid={testid} style={{ height: '100%', width: '100%', direction: 'ltr' }} />;
  return (
    <div className="group relative" style={{ height, width: '100%' }}>
      {chartDiv}
      {!ready && <ChartSkeleton kind={kind} testid={testid ? `${testid}-skeleton` : 'chart-skeleton'} />}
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
