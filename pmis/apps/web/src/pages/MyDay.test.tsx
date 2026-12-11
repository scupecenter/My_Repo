import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';

/** 0.15.10040 (M5-7, v2): the "My Day" page — six boxes plus four PMO boxes, each loading and failing on its own. */

const state = vi.hoisted(() => ({
  failBucket: null as string | null,
  failApprovals: false,
  myDayEnabled: true,
  hiddenBoxes: [] as string[],
}));

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const task = (id: string, site: string, code: string, planned: string | null, milestone = false) => ({
  id, site_id: `site-${id}`, site_code: site, task_code: code, name_en: `Task ${code}`, name_ar: null,
  stage_code: 'ST1', state: 'open', is_milestone_task: milestone, version: 1,
});

const latePage = { items: [task('t1', 'S-1', 'T1', '2026-12-01')], page: { limit: 200, next_cursor: null, total: 1 } };
const doNowPage = {
  items: [task('t2', 'S-2', 'T2', todayLocal()), task('t3', 'S-3', 'T3', '2026-12-13')],
  page: { limit: 200, next_cursor: null, total: 2 },
};
const approvalsPage = {
  items: [
    { task: task('t4', 'S-4', 'T4', null, true), level_kind: 'approve', waiting_since: '2026-12-12T08:00:00Z' },
    { task: task('t5', 'S-5', 'T5', null, false), level_kind: 'review', waiting_since: '2026-12-12T09:00:00Z' },
  ],
  page: { limit: 200, next_cursor: null, total: 2 },
};
const notifPage = {
  items: [
    { id: 'n1', kind: 'mention', title: 'You were mentioned', created_at: '2026-12-12T08:00:00Z', read_at: null },
    { id: 'n2', kind: 'task_assigned', title: 'Task assigned to you', created_at: '2026-12-12T08:00:00Z', read_at: null },
    { id: 'n3', kind: 'task_approved', title: 'Task approved', created_at: '2026-12-12T08:00:00Z', read_at: '2026-12-12T09:00:00Z' },
  ],
  page: { limit: 200, next_cursor: null, total: 3 },
  unread_count: 2,
};
const planDay = {
  date: todayLocal(), today: todayLocal(), is_workday: true, next_working_day: '2026-12-13', previous_working_day: '2026-12-11',
  my_region_ids: [1], plans: [],
  rows: [{ region_id: 1, site_id: 'site-t6', site_code: 'S-6', site_name: 'Site six', origin: 'auto', values: {}, auto: {}, overridden: {}, planned_count: 1, actual_count: 0, below_target: false, reason_missing: false, frozen: false }],
};

const errResult = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
const okResult = (data: unknown) => ({ data, isLoading: false, isError: false, refetch: vi.fn() });

vi.mock('@/api/hooks', () => ({
  useMyTasks: (bucket: string) => (state.failBucket === bucket ? errResult : okResult(bucket === 'late' ? latePage : doNowPage)),
  useApprovals: () => (state.failApprovals ? errResult : okResult(approvalsPage)),
  useNotifications: () => okResult(notifPage),
}));
vi.mock('@/api/myDay', () => ({
  useMyDay: () => okResult({ enabled: true, late: 1, due_today: 1, awaiting_my_approval: 2, followed_changed: 3, change_days: 3 }),
}));
vi.mock('@/api/dailyPlan', () => ({
  useDailyPlan: () => okResult(planDay),
}));
vi.mock('@/api/uiFeatures', () => ({
  UI_FEATURES_SEED: {},
  useUiFeaturesSetting: () => ({ data: undefined, isLoading: false, isError: false }),
  useSaveUiFeatures: () => ({ mutate: () => undefined }),
  usePollMs: () => ({ menu: 60000, presence: 30000, dataHub: 60000 }),
  useUiFeatures: () => ({
    my_day: {
      enabled: state.myDayEnabled, change_days: 3,
      boxes: {
        late: true, due_today: true, awaiting: true, followed: true, daily_plan: true, inbox: true,
        gate_decisions: true, pmo_approvals: true, benefit_reviews: true, risk_escalations: true,
        ...Object.fromEntries(state.hiddenBoxes.map((k) => [k, false])),
      },
    },
  }),
}));

import { MyDay } from './MyDay';

const renderPage = () => renderApp(<Routes><Route path="/my-work/my-day" element={<MyDay />} /></Routes>, { route: '/my-work/my-day' });

describe('M5-7: the My Day page', () => {
  it('shows the six boxes and the four PMO boxes with the counts of their sources', async () => {
    await signIn('pm');
    renderPage();
    for (const k of ['late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations']) {
      expect(await screen.findByTestId(`my-day-box-${k}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('my-day-count-late')).toHaveTextContent('1');
    expect(screen.getByTestId('my-day-count-due_today')).toHaveTextContent('1');
    expect(screen.getByTestId('my-day-count-awaiting')).toHaveTextContent('2');
    expect(screen.getByTestId('my-day-count-followed')).toHaveTextContent('3');
    expect(screen.getByTestId('my-day-count-daily_plan')).toHaveTextContent('1');
    expect(screen.getByTestId('my-day-count-inbox')).toHaveTextContent('2');
    expect(screen.getByTestId('my-day-count-gate_decisions')).toHaveTextContent('1');
    expect(screen.getByTestId('my-day-count-pmo_approvals')).toHaveTextContent('1');
    expect(screen.getByText('S-1 T1 · Task T1')).toBeInTheDocument();
    expect(screen.getAllByText('S-4 T4 · Task T4')).toHaveLength(3);
    expect(screen.queryByText('S-3 T3 · Task T3')).not.toBeInTheDocument();
    expect(screen.getByText('S-6 · Site six')).toBeInTheDocument();
    expect(screen.getByText('You were mentioned')).toBeInTheDocument();
    expect(screen.queryByText('Task approved')).not.toBeInTheDocument();
  });

  it('one failing source drops only its own box (R5-31)', async () => {
    state.failBucket = 'late';
    try {
      await signIn('pm');
      renderPage();
      const late = await screen.findByTestId('my-day-box-late');
      expect(within(late).getByRole('alert')).toBeInTheDocument();
      expect(within(late).getByTestId('my-day-retry-late')).toBeInTheDocument();
      expect(screen.getByTestId('my-day-box-due_today')).toBeInTheDocument();
      expect(screen.getByTestId('my-day-count-due_today')).toHaveTextContent('1');
    } finally {
      state.failBucket = null;
    }
  });

  it('a failing approvals source drops its three boxes and nothing else (R5-31)', async () => {
    state.failApprovals = true;
    try {
      await signIn('pm');
      renderPage();
      for (const k of ['awaiting', 'gate_decisions', 'pmo_approvals']) {
        expect(within(await screen.findByTestId(`my-day-box-${k}`)).getByRole('alert')).toBeInTheDocument();
      }
      expect(screen.getByTestId('my-day-box-late')).toBeInTheDocument();
      expect(screen.getByTestId('my-day-count-late')).toHaveTextContent('1');
    } finally {
      state.failApprovals = false;
    }
  });

  it('a hidden box does not render', async () => {
    state.hiddenBoxes = ['inbox', 'risk_escalations'];
    try {
      await signIn('pm');
      renderPage();
      expect(await screen.findByTestId('my-day-box-late')).toBeInTheDocument();
      expect(screen.queryByTestId('my-day-box-inbox')).not.toBeInTheDocument();
      expect(screen.queryByTestId('my-day-box-risk_escalations')).not.toBeInTheDocument();
    } finally {
      state.hiddenBoxes = [];
    }
  });

  it('a disabled page shows a clear message, not an empty page (R5-30)', async () => {
    state.myDayEnabled = false;
    try {
      await signIn('pm');
      renderPage();
      expect(await screen.findByTestId('my-day-disabled')).toBeInTheDocument();
      expect(screen.queryByTestId('my-day-box-late')).not.toBeInTheDocument();
    } finally {
      state.myDayEnabled = true;
    }
  });
});
