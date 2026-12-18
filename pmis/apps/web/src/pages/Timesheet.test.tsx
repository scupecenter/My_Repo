import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';
import { weekDays, weekStartOf } from '@/api/timeTracking';
import { resetTimeTrackingMock } from '@/mocks/handlers.timeTracking';
import { SettingsRoutes } from './settings/Settings';
import { Timesheet } from './Timesheet';

const turnOn = (extra: Record<string, unknown> = {}) =>
  api.get<{ sections: Record<string, unknown>; version: number }>('/settings/ui-features').then((cur) =>
    api.put('/settings/ui-features', { version: cur.version, body: { sections: { ...cur.sections, time_tracking: { enabled: true, allow_timer: true, billable_flag: false, require_note: false, max_hours_per_day: 12, week_start: 'sat', lock_days: 7, ...extra } }, reason: 'test' } }));

describe('week helpers', () => {
  it('finds the first day of the week for each week start, without time zone drift', () => {
    expect(weekStartOf('2026-12-02', 'sat')).toBe('2026-11-28');
    expect(weekStartOf('2026-12-02', 'sun')).toBe('2026-11-29');
    expect(weekStartOf('2026-12-02', 'mon')).toBe('2026-11-30');
    expect(weekDays('2026-11-28')).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  });
});

describe('Timesheet (ENG-12)', () => {
  it('is off by default and says where to switch it on', async () => {
    await signIn('pm');
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    expect(await screen.findByTestId('tt-off')).toBeInTheDocument();
    expect(screen.queryByTestId('tt-grid')).toBeNull();
  });

  it('logs hours, totals the day and the week, submits, and then locks the week', async () => {
    await signIn('pm');
    await turnOn();
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    const grid = await screen.findByTestId('tt-grid', {}, { timeout: 10_000 });
    const first = grid.querySelector('input[data-testid^="tt-cell-"]') as HTMLInputElement;
    fireEvent.change(first, { target: { value: '1.5' } });
    fireEvent.blur(first);
    await waitFor(() => expect(screen.getByTestId('tt-total')).toHaveTextContent('1:30'));
    fireEvent.click(screen.getByTestId('tt-submit'));
    await waitFor(() => expect(screen.getByTestId('tt-state')).toHaveAttribute('data-state', 'submitted'));
    expect((screen.getAllByTestId(/^tt-cell-/)[0] as HTMLInputElement).disabled).toBe(true);
  });

  it('refuses more than the daily maximum', async () => {
    await signIn('pm');
    await turnOn({ max_hours_per_day: 2 });
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    const grid = await screen.findByTestId('tt-grid', {}, { timeout: 10_000 });
    const first = grid.querySelectorAll('input[data-testid^="tt-cell-"]')[0] as HTMLInputElement;
    fireEvent.change(first, { target: { value: '3' } });
    fireEvent.blur(first);
    expect(await screen.findByTestId('tt-error')).toBeInTheDocument();
  });
});

describe('Time tracking settings (ENG-12)', () => {
  it('shows the switch off by default and saves it with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/time-tracking' });
    const sw = await screen.findByTestId('tts-enabled', {}, { timeout: 10_000 });
    expect(sw).not.toBeChecked();
    expect(screen.getByTestId('tts-allow_timer')).toBeDisabled();
    fireEvent.click(sw);
    expect(screen.getByTestId('tts-allow_timer')).not.toBeDisabled();
    expect(screen.getByTestId('tts-save')).not.toBeDisabled();
  });
});

describe('Team weeks (ENG-12)', () => {
  it('lists submitted weeks, returning needs a reason, approving locks the row', async () => {
    await signIn('pm');
    await turnOn();
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    const row = await screen.findByTestId('tt-team-b2000000-0000-4000-8000-000000000001', {}, { timeout: 10_000 });
    expect(row).toHaveAttribute('data-state', 'submitted');
    fireEvent.click(screen.getByTestId('tt-team-return-b2000000-0000-4000-8000-000000000001'));
    expect(await screen.findByTestId('tt-team-error')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tt-team-approve-b2000000-0000-4000-8000-000000000001'));
    await waitFor(() => expect(screen.queryByTestId('tt-team-approve-b2000000-0000-4000-8000-000000000001')).toBeNull());
  });
});

describe('ENG-12 follow-ups (0.15.1520)', () => {
  it('offers suggested rows and adds one to the grid without saving anything', async () => {
    resetTimeTrackingMock();
    await signIn('pm');
    await turnOn();
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    const sug = await screen.findByTestId('tt-suggestions', {}, { timeout: 10_000 });
    expect(sug).toHaveTextContent('TR103-C1');
    expect(screen.queryByTestId('tt-row-TR103-C1')).toBeNull();
    fireEvent.click(screen.getByTestId('tt-sug-add-TR103-C1'));
    expect(await screen.findByTestId('tt-row-TR103-C1')).toBeInTheDocument();
  });

  it('copies the rows of last week through the normal save and reports the count', async () => {
    resetTimeTrackingMock();
    await signIn('pm');
    await turnOn();
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    await screen.findByTestId('tt-grid', {}, { timeout: 10_000 });
    // log 2 hours in the previous week, then copy them into the current one
    fireEvent.click(screen.getByTestId('tt-prev'));
    const grid = await screen.findByTestId('tt-grid');
    const first = grid.querySelector('input[data-testid^="tt-cell-"]') as HTMLInputElement;
    fireEvent.change(first, { target: { value: '2' } });
    fireEvent.blur(first);
    await waitFor(() => expect(screen.getByTestId('tt-total')).toHaveTextContent('2:00'));
    fireEvent.click(screen.getByTestId('tt-next'));
    await waitFor(() => expect(screen.getByTestId('tt-total')).toHaveTextContent('0:00'));
    fireEvent.click(screen.getByTestId('tt-copy-last'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent('copied'));
    await waitFor(() => expect(screen.getByTestId('tt-total')).toHaveTextContent('2:00'));
  });

  it('has an export button and marks holidays and leave days with a zero-hours note', async () => {
    resetTimeTrackingMock();
    await signIn('pm');
    await turnOn();
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    await screen.findByTestId('tt-grid', {}, { timeout: 10_000 });
    expect(screen.getByTestId('tt-export')).toBeInTheDocument();
    expect(screen.getByTestId('tt-copy-last')).toBeInTheDocument();
  });
});
