import { AlertTriangle, CalendarClock, Gauge, HeartPulse, Radio } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useDashboard } from '@/api/dashboard';
import { ErrorState, LoadingSkeleton } from '@/components/States';

const STATUS_KEYS = ['in_progress', 'not_started', 'on_hold', 'completed'] as const;
const STATUS_TONE: Record<(typeof STATUS_KEYS)[number], string> = { in_progress: 'bg-openBg text-openInk', not_started: 'bg-lockBg text-lockInk', on_hold: 'bg-waitBg text-waitInk', completed: 'bg-doneBg text-doneInk' };

/**
 * B9 (features review 2026-11-14): the control room, a read-only wallboard over the same dashboard figures.
 * No filters and no writes; the server applies the caller's region scope, so the tiles always match what the person may see.
 */
export function ControlRoom() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const dash = useDashboard({});
  const d = dash.data;
  const pct = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 10) / 10}%`);
  return (
    <div className="space-y-4" data-testid="page-control-room">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">{t('controlRoom.title')}</h1>
        {d && <span className={`chip ${d.basis.source === 'live' ? 'bg-doneBg text-doneInk' : 'bg-waitBg text-waitInk'}`} data-testid="cr-basis">{t(`dash.basis.${d.basis.source}`, { date: d.basis.ref_date })}</span>}
        <span className="ms-auto"><Link to="/dashboard" className="btn" data-testid="cr-open-dashboard">{t('controlRoom.open_dashboard')}</Link></span>
      </div>
      <p className="text-mute">{t('controlRoom.subtitle')}</p>
      {dash.isError ? <ErrorState onRetry={() => void dash.refetch()} testid="cr-error" />
        : !d ? <LoadingSkeleton rows={4} testid="cr-loading" />
        : (<>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="cr-headline">
            <div className="card p-4" data-testid="cr-progress"><div className="flex items-center gap-2 text-sm text-mute"><Gauge size={16} />{t('controlRoom.progress')}</div><div className="mt-1 text-3xl font-bold">{pct(d.headline.project_status.progress_pct)}</div></div>
            <div className="card p-4" data-testid="cr-onair"><div className="flex items-center gap-2 text-sm text-mute"><Radio size={16} />{t('controlRoom.on_air')}</div><div className="mt-1 text-3xl font-bold">{d.headline.on_air ? `${d.headline.on_air.done ?? 0}/${d.headline.on_air.applicable ?? 0}` : '–'}</div></div>
            <div className="card p-4" data-testid="cr-late"><div className="flex items-center gap-2 text-sm text-mute"><AlertTriangle size={16} />{t('controlRoom.open_late')}</div><div className={`mt-1 text-3xl font-bold ${d.sla.totals.open_late > 0 ? 'text-lateInk' : ''}`}>{d.sla.totals.open_late}</div></div>
            <div className="card p-4" data-testid="cr-atrisk"><div className="flex items-center gap-2 text-sm text-mute"><AlertTriangle size={16} />{t('controlRoom.at_risk')}</div><div className={`mt-1 text-3xl font-bold ${d.sla.totals.open_at_risk > 0 ? 'text-waitInk' : ''}`}>{d.sla.totals.open_at_risk}</div></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="cr-regions">
            {d.regions.items.map((r) => (
              <section key={r.region_id} className="card p-4" data-testid={`cr-region-${r.region_id}`}>
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/dashboard?region_id=${r.region_id}`} className="font-bold" data-testid={`cr-region-open-${r.region_id}`}>{ar && r.region_name_ar ? r.region_name_ar : r.region_name}</Link>
                  {(r.late ?? 0) > 0 && <span className="chip bg-lateBg text-lateInk" data-testid={`cr-region-late-${r.region_id}`}>{t('controlRoom.late_chip', { n: r.late })}</span>}
                </div>
                <div className="mt-1 text-3xl font-bold" data-testid={`cr-region-progress-${r.region_id}`}>{pct(r.progress_pct)}</div>
                <div className="mt-2 flex flex-wrap gap-1 text-xs">
                  {STATUS_KEYS.map((k) => <span key={k} className={`chip ${STATUS_TONE[k]}`} data-testid={`cr-region-status-${r.region_id}-${k}`}>{t(`status.${k}`)} {r.by_overall_status[k] ?? 0}</span>)}
                </div>
                <div className="mt-2 flex flex-wrap gap-3 text-sm text-mute">
                  <span data-testid={`cr-region-sites-${r.region_id}`}>{t('controlRoom.sites', { n: r.sites_total })}</span>
                  {r.forecast_date && <span className="flex items-center gap-1"><CalendarClock size={14} />{r.forecast_date}</span>}
                  {r.health_score != null && <span className="flex items-center gap-1" data-testid={`cr-region-health-${r.region_id}`}><HeartPulse size={14} />{r.health_score}</span>}
                </div>
              </section>
            ))}
          </div>
        </>)}
    </div>
  );
}
