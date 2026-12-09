import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { chartFileName, chartToPng, saveBlob } from '@/lib/chartPng';
import { motionReduced } from '@/lib/motion';
import { useExtra } from '@/lib/uiExtras';
import { Tip } from './Tip';
import { useEffect, useRef, useState } from 'react';
import type { ChartHandle } from '@/lib/echarts';

/**
 * A label colour that reads on a filled mark: white on a dark fill, near black on a light one (WCAG relative luminance of the resolved colour).
 * The fill may be any CSS colour the browser resolves (tokens are oklch); where it cannot be resolved (tests) the label stays white.
 */
export function labelOn(fill: string): string {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const x = c.getContext('2d'); if (!x) return '#fff';
    x.fillStyle = '#000'; x.fillStyle = fill; x.fillRect(0, 0, 1, 1);
    const [r, g, b] = Array.from(x.getImageData(0, 0, 1, 1).data).map((v) => { const n = v / 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.4 ? '#111' : '#fff';
  } catch { return '#fff'; }
}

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

/** Changes when the theme, the direction, the language, the accent or the contrast changes, so charts redraw with the right colours and side. */
function useEnvKey(): string {
  const read = () => { const h = document.documentElement; return `${h.getAttribute('data-theme') ?? 'light'}|${h.dir}|${h.lang}|${h.getAttribute('data-ui-accent') ?? ''}|${h.getAttribute('data-ui-contrast') ?? ''}`; };
  const [k, setK] = useState(read);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => setK(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'dir', 'lang', 'data-ui-accent', 'data-ui-contrast'] });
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
      c.setOption(Object.assign({}, latest.current(readPalette(), document.documentElement.dir === 'rtl'), motionReduced() ? { animation: false } : {}), true);
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => c.resize());
        ro.observe(el.current);
      }
    }).catch(() => undefined);
    return () => { dead = true; ro?.disconnect(); try { chart.current?.dispose(); } catch { /* canvas already gone (jsdom or a torn-down page) */ } chart.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the renderer is fixed for the life of the chart
  }, []);

  useEffect(() => {
    chart.current?.setOption(Object.assign({}, build(readPalette(), document.documentElement.dir === 'rtl'), motionReduced() ? { animation: false } : {}), true);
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
