import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { TimeEntry, TimeTrackingSettings } from '@/api/types';
import { MyTimesheet } from '@/pages/Timesheet';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const REASON = 'Time tracking for the field teams';
const TASK = '11111111-1111-4111-8111-111111111111';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Time tracking (N-056, 0830): off by default; a System Admin turns it on with a reason and a step-up; a person adds time and runs a timer on their own sheet. */
describe('Time tracking', () => {
  it('the settings section turns it on (reason, step-up) and the timesheet then works', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/time' });
    await screen.findByTestId('page-time-tracking');
    expect(screen.getByTestId('time-save')).toBeDisabled();
    await u.click(screen.getByTestId('time-enabled'));
    await u.click(screen.getByTestId('time-save'));
    await u.type(await screen.findByTestId('time-dialog-reason'), REASON);
    await u.click(screen.getByTestId('time-dialog-submit'));
    await waitFor(async () => expect((await api.get<TimeTrackingSettings>('/settings/time-tracking')).enabled).toBe(true));
    unmount();

    // by hand, then the timer; one timer at a time; the day total is checked
    const added = await api.post<TimeEntry>('/time-entries', { body: { task_id: TASK, work_date: today(), minutes: 90, note: 'site visit' } });
    expect(added).toMatchObject({ minutes: 90, source: 'manual', running: false });
    await expect(api.post('/time-entries', { body: { task_id: TASK, work_date: today(), minutes: 900 } })).rejects.toMatchObject({ status: 422 });
    await api.post('/time-entries/start', { body: { task_id: TASK, work_date: today() } });
    await expect(api.post('/time-entries/start', { body: { task_id: TASK, work_date: today() } })).rejects.toMatchObject({ status: 409 });
    const stopped = await api.post<TimeEntry>('/time-entries/stop', { body: {} });
    expect(stopped.minutes).toBeGreaterThanOrEqual(1);
    const hidden = await api.post<TimeEntry>(`/time-entries/${added.id}/void`, { body: {} });
    expect(hidden.id).toBe(added.id);
    const list = await api.get<{ items: TimeEntry[] }>('/time-entries', { query: { from: today(), to: today() } });
    expect(list.items.map((e) => e.id)).not.toContain(added.id);
  });

  it('the timesheet shows the week grid and a total for an added entry', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const before = await api.get<TimeTrackingSettings>('/settings/time-tracking');
    if (!before.enabled) { await api.post('/__mock/step-up'); await api.put('/settings/time-tracking', { version: before.version, body: { enabled: true, edit_days: 14, max_day_minutes: 960, reason: REASON } }); }
    await api.post('/time-entries', { body: { task_id: TASK, work_date: today(), minutes: 30 } });
    renderApp(<MyTimesheet />, { route: '/timesheet' });
    await screen.findByTestId('page-timesheet');
    expect(await screen.findByTestId('week-grid')).toBeInTheDocument();
    expect(screen.getByTestId('week-total')).toBeInTheDocument();
    expect(screen.getByTestId('timer-start')).toBeDisabled();
    await u.click(screen.getByTestId('week-prev'));
    expect(await screen.findByTestId('week-range')).toBeInTheDocument();
  });

  it('is listed under the Workflow tab', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow' });
    expect(await screen.findByTestId('settings-section-workflow-time')).toBeInTheDocument();
  });
});
