import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import type { SiteListItem } from '@/api/types';
import { buildPivot, cellKey, PIVOT_NONE, type PivotAxisValue } from '@/lib/pivot';
import { EmptyState } from './States';

/**
 * Item 7: Gallery, Chart and Pivot of the Site list, read only. All three show the rows the list has loaded (same filters, same visibility), so nothing is
 * widened. Axes: region, status and delivery scenario (the Site list fields that group sites); the measure is the number of sites. The axes are in the URL
 * (`sax` rows or bars, `scol` pivot columns) and kept with the saved views like the other layouts.
 */
export type SiteAxis = 'region' | 'status' | 'scenario' | 'milestone';
const AXES: SiteAxis[] = ['region', 'status', 'scenario', 'milestone'];
const TONES = ['#0f766e', '#b45309', '#1d4ed8', '#9333ea', '#be123c', '#4d7c0f', '#0e7490', '#a16207'];

function useAxes(): { row: SiteAxis; col: SiteAxis | ''; set: (k: 'sax' | 'scol', v: string) => void } {
  const [sp, setSp] = useSearchParams();
  const row = (AXES as string[]).includes(sp.get('sax') ?? '') ? (sp.get('sax') as SiteAxis) : 'status';
  const col = (AXES as string[]).includes(sp.get('scol') ?? '') && sp.get('scol') !== row ? (sp.get('scol') as SiteAxis) : '';
  const set = (k: 'sax' | 'scol', v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  return { row, col, set };
}

function useAxisValue(regionName: (id: number) => string) {
  const { t } = useTranslation();
  return (s: SiteListItem, a: SiteAxis): PivotAxisValue => {
    if (a === 'region') return { key: String(s.region_id), label: regionName(s.region_id), raw: s.region_id };
    if (a === 'status') return { key: s.overall_status, label: t(`status.${s.overall_status}`), raw: s.overall_status };
    if (a === 'scenario') return { key: s.delivery_scenario ?? '', label: s.delivery_scenario ? String(s.delivery_scenario) : t('tstd.group_blank'), raw: s.delivery_scenario ?? '' };
    return { key: s.current_milestone ?? '', label: s.current_milestone ?? t('tstd.group_blank'), raw: s.current_milestone ?? '' };
  };
}

function AxisPicker({ testid, label, value, onChange, none }: { testid: string; label: string; value: string; onChange: (v: string) => void; none?: boolean }) {
  const { t } = useTranslation();
  return (
    <label className="flex items-center gap-1 text-xs text-mute">{label}
      <select className="input w-auto py-1" data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)}>
        {none && <option value="">{t('tstd.group_none')}</option>}
        {AXES.map((a) => <option key={a} value={a}>{t(`sitesViews.axis_${a}`)}</option>)}
      </select>
    </label>
  );
}

export function SitesChart({ items, regionName }: { items: SiteListItem[]; regionName: (id: number) => string }) {
  const { t } = useTranslation();
  const ax = useAxes();
  const val = useAxisValue(regionName);
  const pv = useMemo(() => buildPivot(items, (s) => val(s, ax.row), null, () => 1, t('sitesViews.other')), [items, ax.row]); // eslint-disable-line react-hooks/exhaustive-deps
  const max = Math.max(1, ...pv.rows.map((r) => pv.rowTotals.get(r.key) ?? 0));
  return (
    <div className="card space-y-2 p-3" data-testid="sites-chart">
      <div className="flex flex-wrap items-center gap-2"><AxisPicker testid="sites-chart-axis" label={t('sitesViews.by')} value={ax.row} onChange={(v) => ax.set('sax', v)} /><span className="text-xs text-mute">{t('sitesViews.measure')}</span></div>
      {!items.length ? <EmptyState testid="sites-chart-empty" title={t('sitesViews.empty')} /> : (
        <ul className="space-y-1" dir="ltr">
          {pv.rows.map((r, i) => {
            const n = pv.rowTotals.get(r.key) ?? 0;
            return (
              <li key={r.key} className="flex items-center gap-2 text-sm" data-testid={`sites-chart-bar-${r.key}`}>
                <span className="w-40 shrink-0 truncate text-end">{r.label}</span>
                <span className="h-4 rounded" style={{ width: `${(n / max) * 100}%`, minWidth: 2, background: TONES[i % TONES.length] }} />
                <span className="tnum text-xs text-mute">{n}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function SitesPivot({ items, regionName }: { items: SiteListItem[]; regionName: (id: number) => string }) {
  const { t } = useTranslation();
  const ax = useAxes();
  const val = useAxisValue(regionName);
  const pv = useMemo(() => buildPivot(items, (s) => val(s, ax.row), ax.col ? (s) => val(s, ax.col as SiteAxis) : null, () => 1, t('sitesViews.other')), [items, ax.row, ax.col]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card space-y-2 p-3" data-testid="sites-pivot">
      <div className="flex flex-wrap items-center gap-2">
        <AxisPicker testid="sites-pivot-rows" label={t('sitesViews.rows')} value={ax.row} onChange={(v) => ax.set('sax', v)} />
        <AxisPicker testid="sites-pivot-cols" label={t('sitesViews.cols')} value={ax.col} onChange={(v) => ax.set('scol', v)} none />
      </div>
      {!items.length ? <EmptyState testid="sites-pivot-empty" title={t('sitesViews.empty')} /> : (
        <div className="overflow-x-auto" dir="ltr">
          <table className="w-full text-sm">
            <thead><tr className="text-mute"><th className="p-1 text-start" />{ax.col && pv.cols.map((c) => <th key={c.key} className="p-1 text-end">{c.label}</th>)}<th className="p-1 text-end">{t('sitesViews.total')}</th></tr></thead>
            <tbody>
              {pv.rows.map((r) => (
                <tr key={r.key} className="border-t border-line" data-testid={`sites-pivot-row-${r.key}`}>
                  <th scope="row" className="p-1 text-start font-medium">{r.label}</th>
                  {ax.col && pv.cols.map((c) => <td key={c.key} className="tnum p-1 text-end">{pv.cells.get(cellKey(r.key, c.key)) ?? PIVOT_NONE_DASH}</td>)}
                  <td className="tnum p-1 text-end font-semibold">{pv.rowTotals.get(r.key) ?? 0}</td>
                </tr>
              ))}
              <tr className="border-t border-line font-semibold"><th scope="row" className="p-1 text-start">{t('sitesViews.total')}</th>{ax.col && pv.cols.map((c) => <td key={c.key} className="tnum p-1 text-end">{pv.colTotals.get(c.key) ?? 0}</td>)}<td className="tnum p-1 text-end" data-testid="sites-pivot-total">{pv.total}</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
const PIVOT_NONE_DASH = PIVOT_NONE || '·';

export function SitesGallery({ items, regionName, statusTone }: { items: SiteListItem[]; regionName: (id: number) => string; statusTone: (s: string) => string }) {
  const { t } = useTranslation();
  if (!items.length) return <EmptyState testid="sites-gallery-empty" title={t('sitesViews.empty')} />;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="sites-gallery">
      {items.map((s) => (
        <Link key={s.id} to={`/sites/${s.id}`} className="card block space-y-1 p-3 text-sm hover:bg-hover" data-testid={`sites-gallery-card-${s.site_code}`}>
          <div className="flex items-center justify-between gap-2"><b className="mono">{s.site_code}</b><span className={`chip ${statusTone(s.overall_status)}`}>{t(`status.${s.overall_status}`)}</span></div>
          <div className="truncate text-mute">{s.name}</div>
          <div className="text-xs text-mute">{regionName(s.region_id)}{s.current_milestone ? ` · ${s.current_milestone}` : ''}</div>
          <div className="flex gap-2 text-xs">{(s.late_task_count ?? 0) > 0 && <span className="chip bg-lateBg text-lateInk">{s.late_task_count}</span>}{(s.waiting_approval_count ?? 0) > 0 && <span className="chip bg-waitBg text-waitInk">{s.waiting_approval_count}</span>}</div>
        </Link>
      ))}
    </div>
  );
}
