import { useTranslation } from 'react-i18next';
import { humanLabel, humanValue } from './StructuredValue';

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const n = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);

/** DOM-05 dedicated views: board columns by status, capacity heatmap
 *  (weeks by person), stakeholder influence/interest grid, roadmap
 *  timeline and Monte Carlo P50/P80 - instead of one raw table. */
export function PmoControlView({ family, rows }: { family: string; rows: Row[] }) {
  const { t, i18n } = useTranslation();
  if (!rows.length) return null;
  if (family === 'board' || family === 'changes' || family === 'dependencies') {
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const k = s(r.status ?? r.state ?? r.link_type ?? 'open') || 'open';
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    return (
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="pmo-view-board">
        {[...groups.entries()].map(([k, items]) => (
          <div key={k} className="rounded border border-line p-2">
            <h3 className="text-sm font-bold">{humanValue(k, t, i18n.language)} ({items.length})</h3>
            <ul className="mt-1 space-y-1 text-sm">
              {items.map((r, i) => <li key={i}>{s(r.title ?? r.name_en ?? r.name ?? r.code ?? r.id)}</li>)}
            </ul>
          </div>))}
      </div>
    );
  }
  if (family === 'heatmap' || family === 'allocations' || family === 'forecast') {
    const weeks = [...new Set(rows.map((r) => s(r.week_start ?? r.week)).filter(Boolean))].sort();
    const people = [...new Set(rows.map((r) => s(r.user_name ?? r.display_name ?? r.user_id)).filter(Boolean))];
    const hours = (person: string, week: string) => rows
      .filter((r) => s(r.user_name ?? r.display_name ?? r.user_id) === person && s(r.week_start ?? r.week) === week)
      .reduce((a, r) => a + n(r.hours ?? r.allocated_hours), 0);
    if (!weeks.length || !people.length) return null;
    return (
      <div className="overflow-x-auto" data-testid="pmo-view-heatmap">
        <table className="w-full text-sm">
          <thead><tr><th className="text-start">{humanLabel('user_id', t)}</th>
            {weeks.map((w) => <th key={w}>{w.slice(0, 10)}</th>)}</tr></thead>
          <tbody>{people.map((p) => (
            <tr key={p}><td>{p}</td>{weeks.map((w) => {
              const h = hours(p, w);
              return <td key={w} className={h > 40 ? 'bg-lateBg text-lateInk' : h > 0 ? 'bg-card2' : ''}>{h || '—'}</td>;
            })}</tr>))}
          </tbody>
        </table>
      </div>
    );
  }
  if (family === 'stakeholders' || family === 'map') {
    const quad = (hiInf: boolean, hiInt: boolean) => rows.filter((r) =>
      (n(r.influence) >= 3) === hiInf && (n(r.interest) >= 3) === hiInt);
    const cell = (title: string, items: Row[]) => (
      <div className="rounded border border-line p-2">
        <h3 className="text-sm font-bold">{title}</h3>
        <ul className="mt-1 space-y-1 text-sm">{items.map((r, i) => (
          <li key={i}>{s(r.name ?? r.title)} · {humanLabel('influence', t)} {s(r.influence)} · {humanLabel('interest', t)} {s(r.interest)}</li>))}
        </ul>
      </div>);
    return (
      <div className="grid gap-2 sm:grid-cols-2" data-testid="pmo-view-stakeholders">
        {cell(t('pmoCore.view_manage_closely'), quad(true, true))}
        {cell(t('pmoCore.view_keep_satisfied'), quad(true, false))}
        {cell(t('pmoCore.view_keep_informed'), quad(false, true))}
        {cell(t('pmoCore.view_monitor'), quad(false, false))}
      </div>
    );
  }
  if (family === 'items' || family === 'roadmap_scenarios') {
    const sorted = [...rows].sort((a, b) =>
      s(a.planned_date ?? a.date).localeCompare(s(b.planned_date ?? b.date)));
    return (
      <ol className="space-y-1 border-s-2 border-line ps-3 text-sm" data-testid="pmo-view-roadmap">
        {sorted.map((r, i) => (
          <li key={i}><span className="font-semibold">{s(r.planned_date ?? r.date).slice(0, 10)}</span>
            {' · '}{s(r.milestone ?? r.name_en ?? r.name ?? r.title)}
            {r.kind ? ` · ${humanValue(r.kind, t, i18n.language)}` : ''}</li>))}
      </ol>
    );
  }
  if (family === 'monte_carlo') {
    const p50 = rows.map((r) => n(r.p50_days ?? r.p50 ?? r.likely_days)).filter(Boolean);
    const p80 = rows.map((r) => n(r.p80_days ?? r.p80 ?? r.pessimistic_days)).filter(Boolean);
    const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
    return (
      <div className="flex flex-wrap gap-3 text-sm" data-testid="pmo-view-monte-carlo">
        <span className="chip">{t('pmoCore.view_p50')}: {avg(p50) ?? '—'}</span>
        <span className="chip">{t('pmoCore.view_p80')}: {avg(p80) ?? '—'}</span>
        <span className="text-mute">{t('pmoCore.view_runs', { count: rows.length })}</span>
      </div>
    );
  }
  return null;
}
