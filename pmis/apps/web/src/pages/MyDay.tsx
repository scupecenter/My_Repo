import { AlertTriangle, Bell, CalendarClock, ClipboardList, Eye, FolderKanban, Inbox, Scale, ShieldAlert, TrendingUp, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useDailyPlan } from '@/api/dailyPlan';
import { useApprovals, useMyTasks, useNotifications } from '@/api/hooks';
import { useMyDay } from '@/api/myDay';
import { useUiFeatures } from '@/api/uiFeatures';
import type { TaskSummary } from '@/api/types';

/**
 * 0.15.10040 (M5-7, v2): the "My Day" page (rebuild of #2304, with #954 and #944): the six boxes of the
 * strip with their items, plus the four PMO boxes, each box loading and failing on its own (R5-31) — one
 * source failing never drops the whole page. Menu entry: My Work > My day. Per-box show/hide toggles in
 * Settings > Screens > Interface (ui.features my_day.boxes); a disabled page shows a clear message (R5-30).
 * Every box reuses its source's own rights and region scope; the page fetches nothing new of its own.
 * PMO boxes: gate decisions (approvals of milestone tasks) and PMO approvals (approvals at the approve
 * level) read the live approvals inbox; due benefit reviews and risk escalations have no source on the
 * server yet, so their boxes say so and light up when the portfolio sources land (P5-6).
 */

export type MyDayBoxKey =
  | 'late' | 'due_today' | 'awaiting' | 'followed' | 'daily_plan' | 'inbox'
  | 'gate_decisions' | 'benefit_reviews' | 'risk_escalations' | 'pmo_approvals';

/** The seed default when the server has not sent boxes yet: the two PMO boxes with no source start hidden. */
const DEFAULT_BOXES: Record<MyDayBoxKey, boolean> = {
  late: true, due_today: true, awaiting: true, followed: true, daily_plan: true, inbox: true,
  gate_decisions: true, pmo_approvals: true, benefit_reviews: false, risk_escalations: false,
};

const BOX_ICON: Record<MyDayBoxKey, LucideIcon> = {
  late: AlertTriangle, due_today: CalendarClock, awaiting: Inbox, followed: Eye, daily_plan: ClipboardList,
  inbox: Bell, gate_decisions: FolderKanban, benefit_reviews: TrendingUp, risk_escalations: ShieldAlert, pmo_approvals: Scale,
};

const BOX_LINK: Record<MyDayBoxKey, string> = {
  late: '/my-work', due_today: '/my-work', awaiting: '/approvals', followed: '/inbox',
  daily_plan: '/my-work/daily-plan', inbox: '/inbox', gate_decisions: '/approvals',
  benefit_reviews: '/dashboard', risk_escalations: '/registers/risks', pmo_approvals: '/approvals',
};

/** Today's date in local time (YYYY-MM-DD), the same day the daily plan answers for. */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const MAX_ITEMS = 5;

function taskLabel(t: TaskSummary, ar: boolean): string {
  const name = ar && t.name_ar ? t.name_ar : t.name_en;
  return `${t.site_code} ${t.task_code} · ${name}`;
}

function Box({ boxKey, title, count, loading, error, onRetry, unavailable, children }: {
  boxKey: MyDayBoxKey; title: string; count: number | null; loading: boolean; error: boolean;
  onRetry: () => void; unavailable?: boolean; children?: ReactNode;
}) {
  const { t } = useTranslation();
  const Icon = BOX_ICON[boxKey];
  return (
    <section className="card space-y-2 p-4" data-testid={`my-day-box-${boxKey}`} aria-label={title}>
      <div className="flex items-center gap-2">
        <Icon size={18} aria-hidden />
        <h2 className="font-bold"><Link to={BOX_LINK[boxKey]} className="hover:underline">{title}</Link></h2>
        <b className="ms-auto text-lg" data-testid={`my-day-count-${boxKey}`}>{loading ? '…' : (count ?? '–')}</b>
      </div>
      {loading && <p className="text-sm text-mute">{t('myDay.loading')}</p>}
      {!loading && error && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-lateInk">
          {t('myDay.failed')}
          <button type="button" className="btn" data-testid={`my-day-retry-${boxKey}`} onClick={onRetry}>{t('myDay.retry')}</button>
        </p>
      )}
      {!loading && !error && unavailable && <p className="text-sm text-mute">{t('myDay.unavailable')}</p>}
      {!loading && !error && !unavailable && children}
    </section>
  );
}

export function MyDay() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const feats = useUiFeatures();
  const on = feats.my_day?.enabled !== false;
  const boxes = feats.my_day?.boxes;
  const today = localToday();

  const lateQ = useMyTasks('late');
  const doNowQ = useMyTasks('do_now');
  const approvalsQ = useApprovals('all', '');
  const dayQ = useMyDay(on);
  const planQ = useDailyPlan(on ? today : null);
  const notifQ = useNotifications(on);

  const show = (k: MyDayBoxKey) => (boxes?.[k] ?? DEFAULT_BOXES[k]) === true;

  if (!on) {
    return (
      <div className="space-y-4" data-testid="page-my-day">
        <h1 className="text-2xl font-bold">{t('myDay.title')}</h1>
        <p role="status" className="card p-4" data-testid="my-day-disabled">{t('myDay.disabled')}</p>
      </div>
    );
  }

  const late = lateQ.data?.items ?? [];
  const dueToday = (doNowQ.data?.items ?? []).filter((x) => x.planned_date === today);
  const approvals = approvalsQ.data?.items ?? [];
  const gates = approvals.filter((a) => a.task.is_milestone_task);
  const pmoApprovals = approvals.filter((a) => a.level_kind === 'approve');
  const unread = (notifQ.data?.items ?? []).filter((n) => !n.read_at);
  const planRows = planQ.data?.rows ?? [];
  const day = dayQ.data;

  const list = <T,>(items: T[], render: (x: T) => ReactNode) => (
    <>
      {items.length === 0 ? (
        <p className="text-sm text-mute">{t('myDay.empty')}</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {items.slice(0, MAX_ITEMS).map((x, i) => <li key={i} className="truncate">{render(x)}</li>)}
          {items.length > MAX_ITEMS && <li className="text-mute">{t('myDay.and_more', { count: items.length - MAX_ITEMS })}</li>}
        </ul>
      )}
    </>
  );

  return (
    <div className="space-y-4" data-testid="page-my-day">
      <h1 className="text-2xl font-bold">{t('myDay.title')}</h1>
      <div className="grid gap-4 md:grid-cols-2">
        {show('late') && (
          <Box boxKey="late" title={t('myDay.late')} count={lateQ.data?.page?.total ?? late.length} loading={lateQ.isLoading} error={lateQ.isError} onRetry={() => void lateQ.refetch()}>
            {list(late, (x) => taskLabel(x, ar))}
          </Box>
        )}
        {show('due_today') && (
          <Box boxKey="due_today" title={t('myDay.due_today')} count={dueToday.length} loading={doNowQ.isLoading} error={doNowQ.isError} onRetry={() => void doNowQ.refetch()}>
            {list(dueToday, (x) => taskLabel(x, ar))}
          </Box>
        )}
        {show('awaiting') && (
          <Box boxKey="awaiting" title={t('myDay.awaiting')} count={approvalsQ.data?.page?.total ?? approvals.length} loading={approvalsQ.isLoading} error={approvalsQ.isError} onRetry={() => void approvalsQ.refetch()}>
            {list(approvals, (a) => taskLabel(a.task, ar))}
          </Box>
        )}
        {show('followed') && (
          <Box boxKey="followed" title={t('myDay.followed_title')} count={day?.followed_changed ?? 0} loading={dayQ.isLoading} error={dayQ.isError} onRetry={() => void dayQ.refetch()}>
            {day && <p className="text-sm">{t('myDay.followed_line', { count: day.followed_changed, days: day.change_days })}</p>}
          </Box>
        )}
        {show('daily_plan') && (
          <Box boxKey="daily_plan" title={t('myDay.daily_plan')} count={planRows.length} loading={planQ.isLoading} error={planQ.isError} onRetry={() => void planQ.refetch()}>
            {list(planRows, (r) => `${r.site_code}${r.site_name ? ` · ${r.site_name}` : ''}`)}
          </Box>
        )}
        {show('inbox') && (
          <Box boxKey="inbox" title={t('myDay.inbox')} count={notifQ.data?.unread_count ?? unread.length} loading={notifQ.isLoading} error={notifQ.isError} onRetry={() => void notifQ.refetch()}>
            {list(unread, (n) => n.title)}
          </Box>
        )}
        {show('gate_decisions') && (
          <Box boxKey="gate_decisions" title={t('myDay.gate_decisions')} count={gates.length} loading={approvalsQ.isLoading} error={approvalsQ.isError} onRetry={() => void approvalsQ.refetch()}>
            {list(gates, (a) => taskLabel(a.task, ar))}
          </Box>
        )}
        {show('pmo_approvals') && (
          <Box boxKey="pmo_approvals" title={t('myDay.pmo_approvals')} count={pmoApprovals.length} loading={approvalsQ.isLoading} error={approvalsQ.isError} onRetry={() => void approvalsQ.refetch()}>
            {list(pmoApprovals, (a) => taskLabel(a.task, ar))}
          </Box>
        )}
        {show('benefit_reviews') && (
          <Box boxKey="benefit_reviews" title={t('myDay.benefit_reviews')} count={null} loading={false} error={false} onRetry={() => undefined} unavailable />
        )}
        {show('risk_escalations') && (
          <Box boxKey="risk_escalations" title={t('myDay.risk_escalations')} count={null} loading={false} error={false} onRetry={() => undefined} unavailable />
        )}
      </div>
    </div>
  );
}
