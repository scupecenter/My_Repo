import { AlertTriangle, CalendarClock, Eye, Inbox, TowerControl } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMyDay } from '@/api/myDay';
import { useMyDayPmo } from '@/api/pmoTail';
import { useUiFeatures } from '@/api/uiFeatures';

/**
 * 0.15.850 (N-076): the "My day" strip at the top of My Work (the landing page): late, due today, awaiting my approval and
 * followed sites changed, each a link to its screen. On/off and the change window are Settings > Screens > Interface (my_day).
 */
export function MyDayStrip() {
  const { t } = useTranslation();
  const on = useUiFeatures().my_day?.enabled !== false;
  const q = useMyDay(on);
  const pmo = useMyDayPmo();
  if (!on || !q.data) return null;
  const d = q.data;
  const items = [
    { icon: AlertTriangle, key: 'late', n: d.late, to: '/my-work', tone: d.late > 0 ? 'text-lateInk' : 'text-mute' },
    { icon: CalendarClock, key: 'due_today', n: d.due_today, to: '/my-work', tone: d.due_today > 0 ? 'text-waitInk' : 'text-mute' },
    { icon: Inbox, key: 'awaiting', n: d.awaiting_my_approval, to: '/approvals', tone: d.awaiting_my_approval > 0 ? 'text-accentText' : 'text-mute' },
    { icon: Eye, key: 'followed', n: d.followed_changed, to: '/inbox', tone: 'text-mute' },
  ] as const;
  return (
    <nav className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label={t('myDay.title')} data-testid="my-day-strip">
      {items.map(({ icon: Icon, key, n, to, tone }) => (
        <Link key={key} to={to} data-testid={`my-day-${key}`} className="card flex items-center gap-2 p-3 hover:bg-hover">
          <Icon size={18} className={tone} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-sm">{t(`myDay.${key}`, key === 'followed' ? { count: d.change_days } : {})}</span>
          <b className={`text-lg ${tone}`}>{n}</b>
        </Link>
      ))}
      {/* DOM-19: my due reviews, my overdue risk responses, my tower
          exceptions; on error show not available, never 0. */}
      <Link to="/pmo/benefits" data-testid="my-day-benefit-reviews" className="card flex items-center gap-2 p-3 hover:bg-hover">
        <CalendarClock size={18} aria-hidden /><span className="min-w-0 flex-1 truncate text-sm">{t('pmoTail.benefit_reviews')}</span>
        <b className="text-lg">{pmo.isError || !pmo.data ? t('pmoTail.not_available') : ((pmo.data.benefit_reviews as { count?: number })?.count ?? 0)}</b>
      </Link>
      <Link to="/pmo/risks" data-testid="my-day-risk-escalations" className="card flex items-center gap-2 p-3 hover:bg-hover">
        <AlertTriangle size={18} aria-hidden /><span className="min-w-0 flex-1 truncate text-sm">{t('pmoTail.risk_escalations')}</span>
        <b className="text-lg">{pmo.isError || !pmo.data ? t('pmoTail.not_available') : (pmo.data.risk_count as number ?? 0)}</b>
      </Link>
      <Link to="/pmo/control" data-testid="my-day-tower-exceptions" className="card flex items-center gap-2 p-3 hover:bg-hover">
        <TowerControl size={18} aria-hidden /><span className="min-w-0 flex-1 truncate text-sm">{t('pmoTail.tower_exceptions')}</span>
        <b className="text-lg">{pmo.isError || !pmo.data ? t('pmoTail.not_available') : (pmo.data.tower_count as number ?? 0)}</b>
      </Link>
    </nav>
  );
}
