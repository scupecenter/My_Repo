import { Link } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useReportLibrary, useRunReport, type CalculatedField, type ReportJoin, type ReportLayout, type ReportRun } from '@/api/reports';
import { ReportAdvancedPanel } from '@/components/ReportAdvancedPanel';
import { PrintButton, PrintSheet } from '@/components/PrintSheet';
import { ReportDesignsPanel, type DesignOptions } from '@/components/ReportDesignsPanel';
import { ReportJoinPanel } from '@/components/ReportJoinPanel';
import { ReportAskPanel } from '@/components/ReportAskPanel';
import { EMPTY_LAYOUT, CELL_BG, ReportLayoutPanel, layoutParams, loadLayout, type Layout } from '@/components/ReportLayoutPanel';
import { ReportDeliveryLog } from '@/components/ReportDeliveryLog';
import { ReportSchedulePanel } from '@/components/ReportSchedulePanel';
import { PmiReportingPanel } from '@/components/PmiReportingPanel';
import { Tip } from '@/components/Tip';
import { useDownloadGate } from '@/lib/downloadGate';
import { DESIGN48_REPORT22_ROUTE } from '@/api/aiDesign48Report22';
import { postDownload } from '@/api/client';

type View = 'table' | 'cards' | 'grouped' | 'chart';
const VIEWS: View[] = ['table', 'cards', 'grouped', 'chart'];
const GROUP_BY = ['state', 'region', 'record_type', 'site_code'] as const;

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** The CSV of the rows on screen. It carries the as-of stamp on its first line so a saved file says when its figures were read. */
export function reportCsv(run: ReportRun, lang: string, view: View = 'table'): string {
  const stamp = run.layout && !run.layout.show_as_of ? '' : `${csvCell(`as of ${run.as_of}`)}\n`;
  if (view === 'grouped') {
    const numeric = run.columns.filter((c) => c.kind === 'number');
    const head = ['group', 'count', ...numeric.map((c) => (lang === 'ar' ? c.label_ar : c.label_en))].map(csvCell).join(',');
    const lines = (run.groups ?? []).map((g) => [g.label, g.count, ...numeric.map((c) => g.sums[c.code] ?? 0)].map(csvCell).join(','));
    if (run.layout?.show_totals ?? true) lines.push(['total', (run.totals?.count ?? run.rows.length), ...numeric.map((c) => run.totals?.sums?.[c.code] ?? 0)].map(csvCell).join(','));
    return `\uFEFF${stamp}${[head, ...lines].join('\n')}\n`;
  }
  const head = run.columns.map((c) => csvCell(lang === 'ar' ? c.label_ar : c.label_en)).join(',');
  const lines = run.rows.map((r) => run.columns.map((c) => csvCell(r[c.code])).join(','));
  // 8427: the CSV carries the same totals line as screen and print.
  if (run.layout?.show_totals ?? true) {
    lines.push(run.columns.map((c, i) => csvCell(i === 0 ? `total ${(run.totals?.count ?? run.rows.length)}` : (run.totals?.sums?.[c.code] ?? ''))).join(','));
  }
  return `\uFEFF${stamp}${[head, ...lines].join('\n')}\n`;
}

/**
 * Report Center (spec docs/plans/2026-11-28-report-center.md, step 2): the ready report library. Pick a report, set the region, period and grouping, and view it
 * as a table, cards, groups with totals or a chart. View, download (CSV) and print use what is on screen; every run shows its as-of stamp. Download and print
 * honour the admin export lock. Send by email arrives with the delivery log (step 4).
 */
export function ReportCenter() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const lib = useReportLibrary();
  const run = useRunReport();
  const gate = useDownloadGate();
  const [picked, setPicked] = useState('');
  const [pickedView, setPickedView] = useState<View | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [by, setBy] = useState('');
  const [join, setJoin] = useState<ReportJoin | undefined>(undefined);
  const [calculated, setCalculated] = useState<CalculatedField[]>([]);
  const [layout, setLayout] = useState<ReportLayout>({ orientation: 'landscape', paper: 'A4', show_totals: true, show_as_of: true });
  const [search, setSearch] = useState('');
  const allItems = lib.data?.items ?? [];
  const items = search.trim() ? allItems.filter((i) => `${i.title_en} ${i.title_ar} ${i.key}`.toLowerCase().includes(search.trim().toLowerCase())) : allItems;
  const key = picked || items[0]?.key || '';
  const current = items.find((i) => i.key === key);
  const view: View = pickedView || current?.default_view || 'grouped';
  const setView = (v: View) => setPickedView(v);
  const result = run.data && run.data.key === key ? run.data : undefined;
  const [layouts, setLayouts] = useState<Record<string, Layout>>({});
  const layout = layouts[key] ?? loadLayout(key) ?? EMPTY_LAYOUT;
  const setLayout = (l: Layout) => { setLayouts((m) => ({ ...m, [key]: l })); try { localStorage.setItem(`rc-layout-${key}`, JSON.stringify(l)); } catch { /* storage may be off */ } };
  const lp = layoutParams(layout);
  const [snap, setSnap] = useState<ReportRun | null>(null);
  const [sending, setSending] = useState(false);
  const [sentOk, setSentOk] = useState(false);
  const live = run.data && run.data.key === key ? run.data : undefined;
  const result = snap ?? live;
  const title = result ? (ar ? result.title_ar : result.title_en) : '';
  const filters = useMemo(() => [from && `${t('reportCenter.from')} ${from}`, to && `${t('reportCenter.to')} ${to}`, by && `${t('reportCenter.group_by')} ${t(`reportCenter.by.${by}`)}`].filter(Boolean) as string[], [from, to, by, t]);
  const doRun = () => run.mutate({ key, params: { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by as (typeof GROUP_BY)[number] } : {}), ...(join ? { join } : {}), ...(calculated.length ? { calculated_fields: calculated } : {}), layout: { ...layout, view } } });
  const downloadFormat = async (fmt: 'pdf' | 'xlsx' | 'docx' | 'png') => { try { await postDownload(`/reports/${key}/${fmt}`, { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by } : {}) }); } catch { /* export lock note is shown by the gate */ } };
  const doRun = () => { setSnap(null); run.mutate({ key, params: { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by as (typeof GROUP_BY)[number] } : {}), ...lp } }); };
  const download = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([reportCsv(result, i18n.language, view)], { type: 'text/csv;charset=utf-8' }));
    a.download = `${result.key}-${result.as_of.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const max = Math.max(1, ...(result?.chart?.series?.map((s) => s.value) ?? [1]));
  const [pdfErr, setPdfErr] = useState(false);
  const pdf = async (fmt: 'pdf' | 'xlsx' | 'docx' | 'png' = 'pdf') => {
    setPdfErr(false);
    try { await postDownload(`/reports/${key}/${fmt}`, { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by } : {}), ...lp }); } catch { setPdfErr(true); }
  };
  const max = Math.max(1, ...(result?.chart.series.map((s) => s.value) ?? [1]));
  const numeric = result?.columns.filter((c) => c.kind === 'number') ?? [];
  const paint = new Map((result?.cell_colours ?? []).map((k) => [`${k.row}|${k.column}`, k.colour]));

  return (
    <div className="space-y-4" data-testid="page-report-center">
      <h1 className="text-2xl font-bold">{t('reportCenter.title')}</h1>
      <p><Link className="underline" to={DESIGN48_REPORT22_ROUTE}>AI analysis and customized reports</Link></p>
      <ReportAskPanel reportKey={key} groupBy={by || current?.group_by} />
      <ReportSchedulePanel reportKey={key} metrics={(result?.columns ?? []).filter((c) => c.kind === 'number').map((c) => ({ code: c.code, label: ar ? c.label_ar : c.label_en }))} params={{ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by } : {}) }} />
      <section className="card space-y-3 p-4 print:hidden" data-testid="rc-controls">
        {lib.isLoading && <p className="text-mute">{t('common.loading')}</p>}
        {lib.data && !allItems.length && <p data-testid="rc-empty">{t('reportCenter.none')}</p>}
        {!!allItems.length && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">{t('reportCenter.search')}<input className="input block" data-testid="rc-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('reportCenter.search_hint')} /></label>
            <label className="text-sm">{t('reportCenter.report')}
              <select className="input block" data-testid="rc-report" value={key} onChange={(e) => { setPicked(e.target.value); setPickedView(''); setJoin(undefined); setCalculated([]); setLayout({ orientation: 'landscape', paper: 'A4', show_totals: true, show_as_of: true }); }}>
                {lib.data!.groups.map((g) => {
                  const own = items.filter((i) => i.group === g.key);
                  return own.length ? <optgroup key={g.key} label={ar ? g.label_ar : g.label_en}>{own.map((i) => <option key={i.key} value={i.key}>{ar ? i.title_ar : i.title_en}</option>)}</optgroup> : null;
                })}
              </select>
            </label>
            <label className="text-sm">{t('reportCenter.from')}<input type="date" className="input block" data-testid="rc-from" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="text-sm">{t('reportCenter.to')}<input type="date" className="input block" data-testid="rc-to" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <label className="text-sm">{t('reportCenter.group_by')}
              <select className="input block" data-testid="rc-by" value={by} onChange={(e) => setBy(e.target.value)}>
                <option value="">{t('reportCenter.by_default')}</option>
                {GROUP_BY.map((g) => <option key={g} value={g}>{t(`reportCenter.by.${g}`)}</option>)}
              </select>
            </label>
            <Tip text={t('reportCenter.view_hint')}>
              <button type="button" className="btn btn-primary" data-testid="rc-view" aria-label={t('reportCenter.view')} disabled={!key || run.isPending} onClick={doRun}><Eye size={16} />{t('reportCenter.view')}</button>
            </Tip>
          </div>
        )}
        {current && <p className="text-xs text-mute">{ar ? current.title_ar : current.title_en}</p>}
        {run.isError && <p className="text-lateInk" role="alert" data-testid="rc-error">{t('reportCenter.failed')}</p>}
      </section>

      <PmiReportingPanel />
      {!!allItems.length && (
        <ReportJoinPanel
          sources={allItems.filter((i) => i.key !== key && !['contractor_ranking', 'site_portfolio', 'pmo_metrics', 'board_pack'].includes(i.key) && i.source_kind !== 'board_pack').map((i) => ({ key: i.key, label: ar ? i.title_ar : i.title_en }))}
          columns={result ? result.columns.map((c) => ({ code: c.code, label: ar ? c.label_ar : c.label_en })) : [{ code: 'site_code', label: ar ? 'رقم الموقع' : 'Site ID' }, { code: 'state', label: ar ? 'الحالة' : 'State' }, { code: 'region', label: ar ? 'المنطقة' : 'Region' }]}
          join={join} onChange={setJoin} />
      )}
      <ReportDesignsPanel reportKey={key}
        current={() => ({ view, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by as (typeof GROUP_BY)[number] } : {}), ...(join ? { join } : {}), ...(calculated.length ? { calculated_fields: calculated } : {}), layout: { ...layout, view } })}
        onOpen={(o: DesignOptions) => { setPickedView((o.view ?? '') as View | ''); setFrom(o.from ?? ''); setTo(o.to ?? ''); setBy(o.group_by ?? ''); setJoin(o.join); setCalculated(o.calculated_fields ?? []); if (o.layout) setLayout(o.layout); }} />

      {!!allItems.length && (
        <ReportAdvancedPanel reportKey={key}
          columns={result?.columns ?? [{ code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' }, { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'number' }]}
          calculated={calculated} onCalculated={setCalculated}
          layout={layout} onLayout={setLayout} from={from} to={to}
          reportKeys={allItems.map((i) => ({ key: i.key, label: ar ? i.title_ar : i.title_en }))} />
      )}

      {result && (
        <PrintSheet title={title} filters={filters} orientation={result.layout?.orientation === 'portrait' ? 'portrait' : 'landscape'} testId="rc-sheet">
          <div className="flex flex-wrap items-center gap-2 print:hidden" data-testid="rc-actions">
            <div role="group" aria-label={t('reportCenter.display')} className="flex gap-1">
              {VIEWS.map((v) => <button key={v} type="button" className={`btn ${view === v ? 'btn-primary' : ''}`} aria-pressed={view === v} data-testid={`rc-mode-${v}`} onClick={() => setView(v)}>{t(`reportCenter.mode.${v}`)}</button>)}
            </div>
            <span className="ms-auto flex gap-2">
              <Tip text={gate.exportLocked ? gate.note(true) : t('reportCenter.download_hint')}>
                <button type="button" className="btn" data-testid="rc-download" aria-label={t('reportCenter.download')} disabled={gate.exportLocked} onClick={download}><Download size={16} />{t('reportCenter.download')}</button>
              {(['pdf', 'xlsx', 'docx', 'png'] as const).map((f) => (
                <Tip key={f} text={gate.exportLocked ? gate.note(true) : t(`reportCenter.${f}_hint`)}>
                  <button type="button" className="btn" data-testid={`rc-${f}`} aria-label={t(`reportCenter.${f}`)} disabled={gate.exportLocked} onClick={() => void downloadFormat(f)}>{t(`reportCenter.${f}`)}</button>
                </Tip>
              ))}
              </Tip>
              <PrintButton testId="rc-print" />
            </span>
          </div>
          {(result.layout?.show_as_of ?? true) && <p className="text-sm text-mute" data-testid="rc-asof">{t('reportCenter.as_of', { when: new Date(result.as_of).toLocaleString(ar ? 'ar' : 'en-GB') })} · {t('reportCenter.freshness_live')}{result.truncated ? ` · ${t('reportCenter.truncated')}` : ''}{result.layout ? ` · ${t('reportAdvanced.layout_hash', { hash: result.layout.hash })}` : ''}{result.quality ? ` · ${t('reportAdvanced.quality_score', { score: result.quality.score })}${result.quality.alerts.length ? ` (${result.quality.alerts.join(', ')})` : ''}` : ''}{result.cache?.hit ? ` · ${t('reportAdvanced.cache_hit')}` : ''}</p>}

          <ReportLayoutPanel layout={layout} onChange={setLayout} numbers={numeric.map((c) => ({ code: c.code, label: ar ? c.label_ar : c.label_en }))} columns={result.columns.map((c) => ({ code: c.code, label: ar ? c.label_ar : c.label_en }))} />
          {view === 'table' && (
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="rc-table">
              <thead className="text-mute"><tr>{result.columns.map((c) => <th key={c.code} className="p-2 text-start">{ar ? c.label_ar : c.label_en}</th>)}</tr></thead>
              <tbody>{result.rows.map((r, i) => <tr key={i} className="border-t border-line">{result.columns.map((c, ci) => <td key={c.code} className="p-2">{ci === 0 && result.register && r.id ? <Link to={`/registers/${result.register}/records/${String(r.id)}`} className="underline" title={t('reportCenter.open_record')} aria-label={t('reportCenter.open_record')} data-testid={`rc-drill-${i}`}>{String(r[c.code] ?? '') || '-'}</Link> : String(r[c.code] ?? '')}</td>)}</tr>)}</tbody>
              {(result.layout?.show_totals ?? true) && <tfoot><tr className="border-t border-line font-bold" data-testid="rc-table-total">{result.columns.map((c, i) => <td key={c.code} className="p-2">{i === 0 ? `${t('reportCenter.total')} ${result.totals.count}` : (result.totals.sums[c.code] ?? '')}</td>)}</tr></tfoot>}
              <tbody>{result.rows.map((r, i) => <tr key={i} className="border-t border-line">{result.columns.map((c, ci) => <td key={c.code} className="p-2" style={paint.get(`${i}|${c.code}`) ? { background: CELL_BG[paint.get(`${i}|${c.code}`)!] } : undefined} data-colour={paint.get(`${i}|${c.code}`)}>{ci === 0 && result.register && r.id ? <Link to={`/registers/${result.register}/records/${String(r.id)}`} className="underline" title={t('reportCenter.open_record')} aria-label={t('reportCenter.open_record')} data-testid={`rc-drill-${i}`}>{String(r[c.code] ?? '') || '-'}</Link> : String(r[c.code] ?? '')}</td>)}</tr>)}</tbody>
            </table></div>
          )}
          {view === 'cards' && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="rc-cards">
              {result.rows.map((r, i) => <div key={i} className="card p-3 text-sm">{result.columns.map((c) => <div key={c.code}><span className="text-mute">{ar ? c.label_ar : c.label_en}: </span>{String(r[c.code] ?? '')}</div>)}</div>)}
            </div>
          )}
          {view === 'grouped' && (
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="rc-groups">
              <thead className="text-mute"><tr><th className="p-2 text-start">{t('reportCenter.group')}</th><th className="p-2 text-start">{t('reportCenter.count')}</th>{numeric.map((c) => <th key={c.code} className="p-2 text-start">{ar ? c.label_ar : c.label_en}</th>)}</tr></thead>
              <tbody>{result.groups.map((g) => <tr key={g.key} className="border-t border-line"><td className="p-2">{g.label}</td><td className="p-2">{g.count}</td>{numeric.map((c) => <td key={c.code} className="p-2">{g.sums[c.code] ?? 0}</td>)}</tr>)}</tbody>
              {(result.layout?.show_totals ?? true) && <tfoot><tr className="border-t border-line font-bold" data-testid="rc-total"><td className="p-2">{t('reportCenter.total')}</td><td className="p-2">{result.totals.count}</td>{numeric.map((c) => <td key={c.code} className="p-2">{result.totals.sums[c.code] ?? 0}</td>)}</tr></tfoot>}
            </table></div>
          )}
          {view === 'chart' && (
            <ul className="space-y-1" data-testid="rc-chart" aria-label={t('reportCenter.mode.chart')}>
              {result.chart.series.map((s) => <li key={s.label} className="flex items-center gap-2 text-sm"><span className="w-32 truncate">{s.label || '-'}</span><span className="h-4 rounded bg-accentSoft border border-line" style={{ width: `${Math.max(2, (s.value / max) * 100)}%` }} /><span>{s.value}</span></li>)}
            </ul>
          )}
        </PrintSheet>
      )}
      <ReportSendDialog reportKey={key} params={{ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by as (typeof GROUP_BY)[number] } : {}), ...lp }} open={sending} onClose={() => setSending(false)} onSent={() => setSentOk(true)} />
      <ReportSchedulePanel reportKey={key} params={{ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(by ? { group_by: by } : {}), ...lp }} metrics={(result?.columns ?? []).filter((c) => c.kind === 'number').map((c) => ({ code: c.code, label: ar ? c.label_ar : c.label_en }))} />
      <ReportDeliveryLog onOpenSnapshot={(id) => { void fetchReportSnapshot(id).then(setSnap).catch(() => undefined); }} />
    </div>
  );
}
