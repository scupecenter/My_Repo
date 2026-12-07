import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDashboardFlow, type DashboardFlow, type FlowDuration } from '@/api/dashboardFlow';
import type { DashboardQuery } from '@/api/dashboard';
import { QueryFallback } from '@/components/States';

type Stage = { code: string; name_en: string; name_ar?: string | null };
export function DashboardFlowPanel({ query, stages }: { query: DashboardQuery; stages: Stage[] }) {
  const q = useDashboardFlow(query, true);
  if (!q.data) return <QueryFallback queries={[q]} testid="dashboard-flow-loading" />;
  return <FlowMetrics data={q.data} stages={stages} />;
}

/** Every plotted count is also text; no new export control is introduced. */
export function FlowMetrics({ data, stages }: { data: DashboardFlow; stages: Stage[] }) {
  const { t, i18n } = useTranslation();
  const [series, setSeries] = useState<'sites' | 'tasks'>('sites');
  const active = data.config.task_series ? series : 'sites';
  const fmt = (n: number | null) => n === null ? t('dash.flow.no_data') : new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(n);
  const summary = (d: FlowDuration) => <><span className="font-semibold tnum">{fmt(d.median_wd)}</span> {t('dash.flow.wd')}<span className="block text-xs text-mute">{t('dash.flow.samples', { n: d.n, excluded: d.excluded })} · {t('dash.flow.mean')}: {fmt(d.mean_wd)}</span></>;
  const max = Math.max(1, ...data.throughput.map((r) => r[active]));
  if (!data.enabled) return <p className="text-sm text-mute" data-testid="dashboard-flow-disabled">{t('dash.flow.disabled')}</p>;
  return <section className="space-y-4" data-testid="dashboard-flow-metrics">
    <p className="text-xs text-mute">{t('dash.flow.basis', { date: data.ref_date })}</p>
    <div>
      <h3 className="font-semibold">{t('dash.flow.throughput')}</h3>
      {data.config.task_series && <div className="my-2 flex gap-1" role="group" aria-label={t('dash.flow.throughput')}>
        {(['sites', 'tasks'] as const).map((v) => <button type="button" className="btn text-xs" key={v} aria-pressed={active === v} onClick={() => setSeries(v)} data-testid={`flow-series-${v}`}>{t(`dash.flow.${v}`)}</button>)}
      </div>}
      <p className="mb-2 text-xs text-mute">{t('dash.flow.week_note')}</p>
      {!data.throughput.length && <p className="text-sm text-mute">{t('dash.flow.no_data')}</p>}
      <ol className="space-y-1" aria-label={t(`dash.flow.${active}`)}>
        {data.throughput.map((r) => <li key={r.week} className="flex items-center gap-2 text-sm" data-testid={`flow-week-${r.week}`}>
          <span className="w-36 shrink-0 text-xs"><time dateTime={r.week}>{r.week}</time>{r.partial ? ` (${t('dash.flow.partial')})` : ''}</span>
          <span aria-hidden="true" className="h-2 flex-1 rounded bg-hover"><i className="block h-full rounded bg-accent" style={{ width: `${r[active] / max * 100}%` }} /></span>
          <span className="tnum w-12 text-end">{r[active]}</span>
        </li>)}
      </ol>
    </div>
    <div><h3 className="font-semibold">{t('dash.flow.cycle')}</h3><p className="text-xs text-mute">{t('dash.flow.cycle_note')}</p>
      <dl className="mt-2 grid gap-2 sm:grid-cols-2">{data.cycle.map((r) => { const s = stages.find((x) => x.code === r.code); return <div key={r.code} className="rounded border border-line p-2" data-testid={`flow-cycle-${r.code}`}><dt className="text-sm font-semibold">{i18n.language === 'ar' && s?.name_ar ? s.name_ar : s?.name_en ?? r.code}</dt><dd className="text-sm">{summary(r)}</dd></div>; })}</dl>
      {!data.cycle.length && <p className="text-sm text-mute">{t('dash.flow.no_data')}</p>}
    </div>
    <div className="rounded border border-line p-3" data-testid="flow-lead"><h3 className="font-semibold">{t('dash.flow.lead')}</h3><p className="text-xs text-mute">{t('dash.flow.lead_note')}</p>{data.lead ? summary(data.lead) : t('dash.flow.no_data')}</div>
  </section>;
}
