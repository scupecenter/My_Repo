import { AlertTriangle, CalendarClock, Eye, Inbox } from 'lucide-react';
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
      {/* PMO-20: benefit reviews due + my overdue risk responses, live sources. */}
      <Link to="/pmo/benefits" data-testid="my-day-benefit-reviews" className="card flex items-center gap-2 p-3 hover:bg-hover">
        <CalendarClock size={18} aria-hidden /><span className="min-w-0 flex-1 truncate text-sm">{t('pmoTail.benefit_reviews')}</span>
        <b className="text-lg">{Array.isArray((pmo.data?.benefit_reviews as { items?: unknown[] })?.items) ? ((pmo.data?.benefit_reviews as { items: unknown[] }).items.length) : 0}</b>
      </Link>
      <Link to="/pmo/risks" data-testid="my-day-risk-escalations" className="card flex items-center gap-2 p-3 hover:bg-hover">
        <AlertTriangle size={18} aria-hidden /><span className="min-w-0 flex-1 truncate text-sm">{t('pmoTail.risk_escalations')}</span>
        <b className="text-lg">{Array.isArray(pmo.data?.risk_escalations) ? (pmo.data.risk_escalations as unknown[]).length : 0}</b>
      </Link>
    </nav>
  );
}
