import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { chartFileName, chartToPng, saveBlob } from '@/lib/chartPng';
import { motionReduced } from '@/lib/motion';
import { useExtra } from '@/lib/uiExtras';
import { Tip } from './Tip';
import { useEffect, useRef, useState } from 'react';
import type { ChartHandle } from '@/lib/echarts';

/** Colours of the active theme, read from the design tokens so a theme or brand change needs no chart code. */
export interface Palette { ink: string; mute: string; line: string; card: string; done: string; open: string; wait: string; late: string; lock: string; accent: string; pipe: string }

/**
 * Uniformity (item 8): the personal or organization chart choices (appearance dimensions `chart_palette` and `chart_text`, set on <html> as
 * data-ui-chart-palette and data-ui-chart-text). One place, so every chart follows: the dashboard, the register charts and gallery, the S-curve, the map.
 * A colour-blind safe set (Okabe and Ito) keeps the five status colours apart without red and green; the grey set keeps them apart by lightness.
 */
export const CHART_PALETTES: Record<'colourblind' | 'mono', Partial<Palette>> = {
  colourblind: { done: '#009E73', open: '#0072B2', wait: '#E69F00', late: '#D55E00', lock: '#999999', accent: '#CC79A7' },
  mono: { done: '#4b5563', open: '#9ca3af', wait: '#6b7280', late: '#111827', lock: '#d1d5db', accent: '#374151' },
};
export const CHART_TEXT_SCALE: Record<'small' | 'standard' | 'large', number> = { small: 0.85, standard: 1, large: 1.25 };
export const CHART_BASE_FONT = 12;

export function chartText(): number {
  const v = document.documentElement.getAttribute('data-ui-chart-text');
  return v === 'small' || v === 'large' ? CHART_TEXT_SCALE[v] : 1;
}

/** Scales every explicit fontSize of an ECharts option and sets the base text size (the global textStyle every label inherits). */
export function scaleChartText(option: unknown, k: number): unknown {
  if (k === 1 || option === null || typeof option !== 'object') return option;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([key, x]) => [key, key === 'fontSize' && typeof x === 'number' ? Math.round(x * k * 10) / 10 : walk(x)]));
    }
    return v;
  };
  const o = walk(option) as Record<string, unknown>;
  const ts = (o.textStyle ?? {}) as Record<string, unknown>;
  return { ...o, textStyle: { fontSize: Math.round(CHART_BASE_FONT * k * 10) / 10, ...ts } };
}

export function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const g = (n: string, d: string) => cs.getPropertyValue(`--${n}`).trim() || d;
  const pick = document.documentElement.getAttribute('data-ui-chart-palette');
  const over = pick === 'colourblind' || pick === 'mono' ? CHART_PALETTES[pick] : {};
  return {
    ink: g('ink', '#1f2937'), mute: g('mute', '#6b7280'), line: g('line', '#e5e7eb'), card: g('card', '#ffffff'), done: g('done', '#16a34a'), open: g('open', '#2563eb'),
    wait: g('wait', '#d97706'), late: g('late', '#dc2626'), lock: g('lock', '#9ca3af'), accent: g('accent', '#0f766e'), pipe: g('pipe', '#e5e7eb'),
    ...over,
  };
}

/** Changes when the theme, the direction or the language changes, so charts redraw with the right colours and side. */
function useEnvKey(): string {
  const read = () => `${document.documentElement.getAttribute('data-theme') ?? 'light'}|${document.documentElement.dir}|${document.documentElement.lang}|${document.documentElement.getAttribute('data-ui-chart-palette') ?? ''}|${document.documentElement.getAttribute('data-ui-chart-text') ?? ''}`;
  const [k, setK] = useState(read);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => setK(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'dir', 'lang', 'data-ui-chart-palette', 'data-ui-chart-text'] });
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
export function EChart({ build, height = 220, label, testid, renderer = 'svg', onClick }: {
  build: (p: Palette, rtl: boolean) => unknown; height?: number | string; label: string; testid?: string;
  /** canvas for the site map (many animated marks); svg elsewhere */
  renderer?: 'svg' | 'canvas';
  /** a click on a mark: ECharts' event parameters (the site map opens the site card from `data`) */
  onClick?: (params: { data?: unknown; seriesId?: string }) => void;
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

  useEffect(() => {
    let dead = false;
    let ro: ResizeObserver | undefined;
    // Wait for the fonts, so text is measured with Cairo and not with the fallback (legends and labels would overlap in Arabic otherwise).
    const fonts = typeof document !== 'undefined' && document.fonts?.ready ? document.fonts.ready.catch(() => undefined) : Promise.resolve();
    void Promise.all([import('@/lib/echarts'), fonts]).then(([{ init }]) => {
      if (dead || !el.current) return;
      if (renderer === 'canvas' && !canPaintCanvas()) return;
      const c = init(el.current, renderer);
      c.on('click', (p) => click.current?.(p as { data?: unknown; seriesId?: string }));
      chart.current = c;
      c.setOption(Object.assign({}, scaleChartText(latest.current(readPalette(), document.documentElement.dir === 'rtl'), chartText()) as object, motionReduced() ? { animation: false } : {}), true);
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => c.resize());
        ro.observe(el.current);
      }
    }).catch(() => undefined);
    return () => { dead = true; ro?.disconnect(); try { chart.current?.dispose(); } catch { /* canvas already gone (jsdom or a torn-down page) */ } chart.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the renderer is fixed for the life of the chart
  }, []);

  useEffect(() => {
    chart.current?.setOption(Object.assign({}, scaleChartText(build(readPalette(), document.documentElement.dir === 'rtl'), chartText()) as object, motionReduced() ? { animation: false } : {}), true);
  }, [build, env]);

  const download = async () => {
    if (!el.current) return;
    const blob = await chartToPng(el.current, readPalette().card);
    if (blob) { setPngFailed(false); saveBlob(blob, chartFileName(label)); } else setPngFailed(true);
  };
  const chartDiv = <div ref={el} role="img" aria-label={label} data-testid={testid} style={{ height: '100%', width: '100%', direction: 'ltr' }} />;
  return (
    <div className="group relative" style={{ height, width: '100%' }}>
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
