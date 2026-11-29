import { AlertTriangle, AtSign, CalendarClock, ClipboardList, Eye, Inbox } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useApprovals, useMyTasks, useNotifications } from '@/api/hooks';
import { useDailyPlan } from '@/api/dailyPlan';
import { useMyDay } from '@/api/myDay';
import { useUiFeatures } from '@/api/uiFeatures';
import type { Notification, TaskSummary } from '@/api/types';
import { MyDayStrip } from '@/components/MyDayStrip';
import { TaskDrawer } from '@/components/TaskDrawer';
import { localToday } from '@/lib/dailyPlan';

const SHOWN = 8;

function Block({ id, icon: Icon, title, count, to, children }: { id: string; icon: typeof Inbox; title: string; count: number; to: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section className="card space-y-2 p-4" data-testid={`my-day-block-${id}`} aria-label={title}>
      <header className="flex items-center gap-2">
        <Icon size={18} aria-hidden />
        <h2 className="flex-1 font-bold">{title}</h2>
        <b data-testid={`my-day-count-${id}`}>{count}</b>
        <Link to={to} className="text-sm text-accentText hover:underline" data-testid={`my-day-open-${id}`}>{t('myDay.open_all')}</Link>
      </header>
      {children}
    </section>
  );
}

/**
 * R2-10: the My day page. One screen for what needs me today, built from the sources that already exist: the counts of the My day strip (GET /me/day),
 * my late tasks and tasks due today (My Work), what waits for my approval (Approvals) and the sites of today's Daily Plan in my regions.
 * Each block links to its full screen. It reads with the caller's own rights and region scope; it changes nothing. On/off follows
 * Settings > Screens > Interface > My day (the same switch as the strip).
 */
export function MyDay() {
  const { t, i18n } = useTranslation();
  const feat = useUiFeatures();
  const on = feat.my_day?.enabled !== false;
  const day = useMyDay(on);
  const today = localToday();
  const late = useMyTasks('late');
  const doNow = useMyTasks('do_now');
  const approvals = useApprovals('all', '');
  const plan = useDailyPlan(today);
  const shows = (b: string) => (feat.my_day?.blocks as Record<string, boolean> | undefined)?.[b] !== false;
  const inbox = useNotifications(on);
  const unread = (inbox.data?.items ?? []).filter((n) => !n.read_at);
  const mentions = unread.filter((n) => n.kind === 'mention');
  const follows = unread.filter((n) => n.kind === 'followed_change');
  const [open, setOpen] = useState<string | null>(null);
  if (!on) return <p className="card p-4 text-mute" data-testid="my-day-off">{t('myDay.page_off')}</p>;
  const name = (x: TaskSummary) => (i18n.language === 'ar' && x.name_ar ? x.name_ar : x.name_en);
  const dueToday = (doNow.data?.items ?? []).filter((x) => x.sla?.due_date === today);
  const mine = plan.data?.my_region_ids ?? [];
  const planRows = (plan.data?.rows ?? []).filter((r) => mine.includes(r.region_id));
  const taskList = (id: string, items: TaskSummary[]) => items.length === 0
    ? <p className="text-sm text-mute" data-testid={`my-day-empty-${id}`}>{t('myDay.nothing')}</p>
    : (
      <ul className="space-y-1">
        {items.slice(0, SHOWN).map((x) => (
          <li key={x.id}>
            <button type="button" className="flex w-full items-center gap-2 rounded-md p-1 text-start text-sm hover:bg-hover" data-testid={`my-day-task-${x.id}`} onClick={() => setOpen(x.id)}>
              <b className="mono">{x.site_code}</b><span className="mono text-mute">{x.task_code}</span><span className="min-w-0 flex-1 truncate">{name(x)}</span>
            </button>
          </li>
        ))}
        {items.length > SHOWN && <li className="text-xs text-mute">{t('myDay.more', { count: items.length - SHOWN })}</li>}
      </ul>
    );
  const noteList = (id: string, items: Notification[]) => items.length === 0
    ? <p className="text-sm text-mute" data-testid={`my-day-empty-${id}`}>{t('myDay.nothing')}</p>
    : (
      <ul className="space-y-1">
        {items.slice(0, SHOWN).map((n) => (
          <li key={n.id}>
            <Link className="flex items-center gap-2 rounded-md p-1 text-sm hover:bg-hover" to={n.link ?? '/inbox'} data-testid={`my-day-note-${n.id}`}><span className="min-w-0 flex-1 truncate">{n.title}</span></Link>
          </li>
        ))}
        {items.length > SHOWN && <li className="text-xs text-mute">{t('myDay.more', { count: items.length - SHOWN })}</li>}
      </ul>
    );
  return (
    <div className="space-y-4" data-testid="page-my-day">
      <header className="space-y-1">
        <h1 className="text-xl font-bold">{t('myDay.title')}</h1>
        <p className="text-sm text-mute">{t('myDay.page_note', { date: today })}</p>
      </header>
      <MyDayStrip pageLink={false} />
      <div className="grid gap-4 lg:grid-cols-2">
        {shows('late') && <Block id="late" icon={AlertTriangle} title={t('myDay.late')} count={day.data?.late ?? late.data?.items.length ?? 0} to="/my-work">{taskList('late', late.data?.items ?? [])}</Block>}
        {shows('due_today') && <Block id="due_today" icon={CalendarClock} title={t('myDay.due_today')} count={day.data?.due_today ?? dueToday.length} to="/my-work">{taskList('due_today', dueToday)}</Block>}
        {shows('awaiting') && <Block id="awaiting" icon={Inbox} title={t('myDay.awaiting')} count={day.data?.awaiting_my_approval ?? approvals.data?.items.length ?? 0} to="/approvals">
          {(approvals.data?.items ?? []).length === 0
            ? <p className="text-sm text-mute" data-testid="my-day-empty-awaiting">{t('myDay.nothing')}</p>
            : (
              <ul className="space-y-1">
                {(approvals.data?.items ?? []).slice(0, SHOWN).map((a) => (
                  <li key={`${a.task.id}-${a.level_kind}`}>
                    <button type="button" className="flex w-full items-center gap-2 rounded-md p-1 text-start text-sm hover:bg-hover" data-testid={`my-day-approval-${a.task.id}`} onClick={() => setOpen(a.task.id)}>
                      <b className="mono">{a.task.site_code}</b><span className="mono text-mute">{a.task.task_code}</span><span className="min-w-0 flex-1 truncate">{name(a.task)}</span>
                      <span className="chip">{t(a.level_kind === 'approve' ? 'myDay.approve' : 'myDay.review')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </Block>}
        {shows('mentions') && <Block id="mentions" icon={AtSign} title={t('myDay.mentions')} count={mentions.length} to="/inbox">{noteList('mentions', mentions)}</Block>}
        {shows('followups') && <Block id="followups" icon={Eye} title={t('myDay.followups')} count={follows.length} to="/inbox">{noteList('followups', follows)}</Block>}
        {shows('plan') && <Block id="plan" icon={ClipboardList} title={t('myDay.plan')} count={planRows.length} to="/my-work/daily-plan">
          {planRows.length === 0
            ? <p className="text-sm text-mute" data-testid="my-day-empty-plan">{t('myDay.nothing')}</p>
            : (
              <ul className="flex flex-wrap gap-2" data-testid="my-day-plan-sites">
                {planRows.slice(0, 24).map((r) => <li key={`${r.region_id}-${r.site_id}`}><Link className="chip mono" to={`/sites/${r.site_id}`}>{r.site_code}</Link></li>)}
              </ul>
            )}
        </Block>}
      </div>
      <TaskDrawer taskId={open} onClose={() => setOpen(null)} />
    </div>
  );
}
