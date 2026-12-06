import { useTranslation } from 'react-i18next';
import type { SprintDay } from '@/api/agile';

const W = 360, H = 140, PAD = 24;
const COLORS: Record<string, string> = { done: '#2f855a', in_review: '#3182ce', in_progress: '#d69e2e', blocked: '#c53030', todo: '#a0aec0' };

/**
 * FT-29/FT-30: burndown (remaining points with the ideal line), burnup (done against scope) and the cumulative flow (items per status, stacked) drawn from the
 * daily series. Each chart has a text label and the same numbers are in the table under it, so nothing is colour-only.
 */
export function SprintCharts({ days }: { days: SprintDay[] }) {
  const { t } = useTranslation();
  if (!days.length) return null;
  const n = days.length;
  const x = (i: number) => PAD + (n === 1 ? (W - 2 * PAD) / 2 : (i * (W - 2 * PAD)) / (n - 1));
  const maxPts = Math.max(1, ...days.map((d) => d.scope_points));
  const yp = (v: number) => H - PAD - (v / maxPts) * (H - 2 * PAD);
  const line = (f: (d: SprintDay) => number) => days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yp(f(d)).toFixed(1)}`).join(' ');
  const first = days[0]?.scope_points ?? 0;
  const ideal = days.map((_, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yp(n === 1 ? 0 : first * (1 - i / (n - 1))).toFixed(1)}`).join(' ');
  const maxItems = Math.max(1, ...days.map((d) => d.todo + d.in_progress + d.in_review + d.blocked + d.done));
  const yi = (v: number) => H - PAD - (v / maxItems) * (H - 2 * PAD);
  const order = ['done', 'in_review', 'in_progress', 'blocked', 'todo'] as const;
  const band = (k: (typeof order)[number]) => {
    const idx = order.indexOf(k);
    const lo = (d: SprintDay) => order.slice(0, idx).reduce((a, s) => a + d[s], 0);
    const top = days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yi(lo(d) + d[k]).toFixed(1)}`).join(' ');
    const bottom = [...days].reverse().map((d, j) => `L${x(n - 1 - j).toFixed(1)} ${yi(lo(d)).toFixed(1)}`).join(' ');
    return `${top} ${bottom} Z`;
  };
  return (
    <div className="mt-2 grid gap-4 sm:grid-cols-3" data-testid="sprint-charts">
      <figure>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('agile.chart_burndown')} data-testid="chart-burndown" className="w-full">
          <path d={ideal} fill="none" stroke="#a0aec0" strokeDasharray="4 3" />
          <path d={line((d) => d.remaining_points)} fill="none" stroke="#3182ce" strokeWidth="2" />
        </svg>
        <figcaption className="text-xs text-mute">{t('agile.chart_burndown')}</figcaption>
      </figure>
      <figure>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('agile.chart_burnup')} data-testid="chart-burnup" className="w-full">
          <path d={line((d) => d.scope_points)} fill="none" stroke="#a0aec0" strokeWidth="2" />
          <path d={line((d) => d.done_points)} fill="none" stroke="#2f855a" strokeWidth="2" />
        </svg>
        <figcaption className="text-xs text-mute">{t('agile.chart_burnup')}</figcaption>
      </figure>
      <figure>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('agile.chart_flow')} data-testid="chart-flow" className="w-full">
          {order.map((k) => <path key={k} d={band(k)} fill={COLORS[k]} fillOpacity="0.8" />)}
        </svg>
        <figcaption className="text-xs text-mute">{t('agile.chart_flow')}: {order.map((k) => t(`agile.item_${k}`)).join(' / ')}</figcaption>
      </figure>
    </div>
  );
}
