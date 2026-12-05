import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { NoAccess } from './NoAccess';
import { Link } from 'react-router-dom';
import { useRegisterRecords } from '@/api/registers';
import { ApiError } from '@/api/client';
import { StandardTable, type StdCol } from './StandardTable';

const NO_FILTER = { q: '', region_id: '', state: '', record_type: '' };
const str = (v: unknown): string => (v == null ? '' : String(v));

/**
 * The Dismantle tab of the Site page: the Dismantle register records of this site (the same list and the same rights as Registers > Dismantle, with the
 * `site_id` filter of GET /registers/dismantle/records). Each row opens the record in the register; nothing is edited here.
 */
interface GanttRow { id: string; label: string; start: number; end: number; rfd: number | null }
const day = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v) return null;
  const t = Date.parse(`${v.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? null : Math.floor(t / 86_400_000);
};

/** Item 28: the Gantt of a dismantle site: one bar per Dismantle record from its work start to its work end, the RFD date as a diamond, today as a line. Read only. */
function DismantleGantt({ rows }: { rows: { id: string; record_type?: string | null; data?: unknown }[] }) {
  const { t } = useTranslation();
  const model = useMemo(() => {
    const bars: GanttRow[] = [];
    for (const r of rows) {
      const d = (r.data ?? {}) as Record<string, unknown>;
      const start = day(d.work_start_date); const end = day(d.work_end_date);
      if (start === null || end === null) continue;
      bars.push({ id: r.id, label: r.record_type ?? r.id.slice(0, 8), start, end, rfd: day(d.rfd_date) });
    }
    if (!bars.length) return null;
    const today = day(new Date().toISOString());
    const all = bars.flatMap((b) => [b.start, b.end, ...(today !== null ? [today] : [])]);
    return { bars, min: Math.min(...all), max: Math.max(...all), today };
  }, [rows]);
  if (!model) return null;
  const pct = (d: number) => ((d - model.min) / Math.max(model.max - model.min, 1)) * 100;
  return (
    <div className="card p-3" data-testid="dismantle-gantt">
      <p className="mb-2 text-sm font-semibold">{t('site.dismantle_gantt')}</p>
      <ul className="space-y-1">
        {model.bars.map((b) => (
          <li key={b.id} className="flex items-center gap-2" data-testid={`dismantle-gantt-row-${b.id}`}>
            <span className="w-36 truncate text-xs text-mute">{b.label}</span>
            <span className="relative h-4 flex-1">
              <span className="absolute inset-y-0.5 rounded bg-accent/60" data-testid={`dismantle-gantt-bar-${b.id}`} style={{ insetInlineStart: `${pct(b.start)}%`, width: `max(${pct(b.end) - pct(b.start)}%, 4px)` }} />
              {b.rfd !== null && <span className="absolute top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 bg-late" data-testid={`dismantle-gantt-rfd-${b.id}`} style={{ insetInlineStart: `${pct(b.rfd)}%` }} title={t('site.dismantle_col_rfd')} />}
              {model.today !== null && <span className="absolute inset-y-0 w-px bg-ink" data-testid={b.id === model.bars[0]!.id ? 'dismantle-gantt-today' : undefined} style={{ insetInlineStart: `${pct(model.today)}%` }} />}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
export function SiteDismantle({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const q = useRegisterRecords('dismantle', { ...NO_FILTER, site_id: siteId });
  const rows = (q.data?.pages ?? []).flatMap((p) => p.items);
  type Rec = (typeof rows)[number];
  const d = (r: Rec) => (r.data ?? {}) as Record<string, unknown>;
  const cols: StdCol<Rec>[] = [
    { id: 'state', label: t('site.dismantle_col_state'), w: 160, pinned: true, text: (r) => t(`regState.${r.state}`), cell: (r) => <Link className="text-accentText underline" to={`/registers/dismantle?record=${r.id}`}>{t(`regState.${r.state}`)}</Link> },
    { id: 'rfd', label: t('site.dismantle_col_rfd'), w: 140, text: (r) => str(d(r).rfd_date), cell: (r) => str(d(r).rfd_date) },
    { id: 'start', label: t('site.dismantle_col_start'), w: 140, text: (r) => str(d(r).work_start_date), cell: (r) => str(d(r).work_start_date) },
    { id: 'end', label: t('site.dismantle_col_end'), w: 140, text: (r) => str(d(r).work_end_date), cell: (r) => str(d(r).work_end_date) },
    { id: 'engineer', label: t('site.dismantle_col_engineer'), w: 200, text: (r) => str(d(r).supervising_engineer), cell: (r) => str(d(r).supervising_engineer) },
  ];
  const denied = q.error instanceof ApiError && q.error.status === 403;
  return (
    <div className="space-y-3" data-testid="site-dismantle">
      <div className="flex items-center gap-2">
        <p className="me-auto text-sm text-mute" data-testid="site-dismantle-count">{t('site.dismantle_count', { count: rows.length })}</p>
        <Link className="btn" to="/registers/dismantle" data-testid="site-dismantle-open">{t('site.dismantle_open')}</Link>
      </div>
      {q.isLoading ? <p className="text-mute">{t('common.loading')}</p>
        : denied ? <div className="card p-6"><NoAccess testid="site-dismantle-denied" /></div>
        : q.isError ? <p role="alert" className="text-lateInk" data-testid="site-dismantle-error">{t('site.dismantle_failed')}</p>
        : rows.length === 0 ? <p className="card p-6 text-mute" data-testid="site-dismantle-empty">{t('site.dismantle_empty')}</p>
        : <><DismantleGantt rows={rows} /><StandardTable screen="site-dismantle" testid="site-dismantle-table" cols={cols} rows={rows} rowId={(r) => r.id} rowTestId={() => 'site-dismantle-row'} exportName="site-dismantle" noun="records" /></>}
    </div>
  );
}
