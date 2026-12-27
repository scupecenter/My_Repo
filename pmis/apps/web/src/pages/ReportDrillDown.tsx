import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useDrillDown } from '@/api/reportViews';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';

/**
 * Drill down from a report row (R1-4, migration 10101, m-27, P1-8). The API resolves the target and re-checks the
 * caller's grants on open, so a record the caller may no longer read is refused here, never leaked. The trail is the
 * live ancestry (portfolio -> programme -> project -> site -> record); every step is a drill-down of its own. "Back to
 * report" returns to the report that linked here (the link passes `state.from`, the report URL with its filters);
 * without it, it goes back one page.
 */
export function ReportDrillDownPage() {
  const { t } = useTranslation();
  const { kind = '', id = '' } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from;
  const q = useDrillDown(kind, id);
  const back = () => { if (from) nav(from); else nav(-1); };
  if (q.isPending) return <div data-testid="page-drill"><PageHeader title={t('reports.drill_title')} /><QueryFallback queries={[q]} testid="drill-loading" /></div>;
  if (q.isError || !q.data) {
    return (
      <div data-testid="page-drill" className="space-y-4">
        <PageHeader title={t('reports.drill_title')} />
        <p className="text-sm text-bad" role="alert" data-testid="drill-error">{q.isError ? errText(q.error, t) : t('reports.drill_missing')}</p>
        <button type="button" className="btn" onClick={back} data-testid="drill-back">{t('reports.drill_back')}</button>
      </div>
    );
  }
  const d = q.data;
  // A PMO target has no record page of its own: its path is this drill-down, so there is nothing else to open.
  const openable = d.path !== `/reports/drill/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`;
  return (
    <div data-testid="page-drill" className="space-y-4">
      <PageHeader title={d.title} subtitle={d.summary || undefined} />
      <nav aria-label={t('reports.drill_trail')} data-testid="drill-trail" className="flex flex-wrap items-center gap-1 text-sm">
        {d.trail.map((s, i) => (
          <span key={`${s.path}-${i}`} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden className="text-mute">›</span>}
            {i < d.trail.length - 1 ? <Link to={s.path} className="text-link" data-testid={`drill-trail-${i}`}>{s.label}</Link> : <span className="font-semibold" aria-current="page">{s.label}</span>}
          </span>
        ))}
      </nav>
      <div className="card space-y-2 p-4">
        <p className="text-sm" data-testid="drill-summary">{d.summary || d.title}</p>
        <div className="flex flex-wrap gap-2">
          {openable && <Link to={d.path} className="btn btn-primary" data-testid="drill-open">{t('reports.drill_open')}</Link>}
          <button type="button" className="btn" onClick={back} data-testid="drill-back">{t('reports.drill_back')}</button>
        </div>
      </div>
    </div>
  );
}
