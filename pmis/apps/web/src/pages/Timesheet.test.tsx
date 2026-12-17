import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';
import { inEditWindow, weekDays, weekStartOf } from '@/api/timeTracking';
import { SettingsRoutes } from './settings/Settings';
import { Timesheet } from './Timesheet';

const turnOn = (extra: Record<string, unknown> = {}) =>
  api.get<{ sections: Record<string, unknown>; version: number }>('/settings/ui-features').then((cur) =>
    api.put('/settings/ui-features', { version: cur.version, body: { sections: { ...cur.sections, time_tracking: { enabled: true, allow_timer: true, billable_flag: false, require_note: false, max_hours_per_day: 12, week_start: 'sat', lock_days: 7, edit_days: 14, ...extra } }, reason: 'test' } }));

describe('week helpers', () => {
  it('finds the first day of the week for each week start, without time zone drift', () => {
    expect(weekStartOf('2026-12-02', 'sat')).toBe('2026-11-28');
    expect(weekStartOf('2026-12-02', 'sun')).toBe('2026-11-29');
    expect(weekStartOf('2026-12-02', 'mon')).toBe('2026-11-30');
    expect(weekDays('2026-11-28')).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  });
});

describe('edit window helper', () => {
  it('counts today and the days before it, and 0 means no limit', () => {
    expect(inEditWindow('2026-12-05', 14, '2026-12-05')).toBe(true);
    expect(inEditWindow('2026-11-21', 14, '2026-12-05')).toBe(true);
    expect(inEditWindow('2026-11-20', 14, '2026-12-05')).toBe(false);
    expect(inEditWindow('2020-01-01', 0, '2026-12-05')).toBe(true);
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

  it('voids an own entry: the hours leave the week, a hint says what it does, and a day outside the window is read only', async () => {
    await signIn('pm');
    await turnOn({ edit_days: 1 });
    renderApp(<Timesheet />, { route: '/my-work/timesheet' });
    const grid = await screen.findByTestId('tt-grid', {}, { timeout: 10_000 });
    const today = new Date().toISOString().slice(0, 10);
    const cells = Array.from(grid.querySelectorAll('input[data-testid^="tt-cell-"]')) as HTMLInputElement[];
    const open = cells.find((c) => c.getAttribute('data-testid')!.endsWith(today))!;
    fireEvent.change(open, { target: { value: '2' } });
    fireEvent.blur(open);
    await waitFor(() => expect(screen.getByTestId('tt-total')).toHaveTextContent('2:00'));
    const btn = grid.querySelector('button[data-testid^="tt-void-"]') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.title).not.toBe('');
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('tt-total')).toHaveTextContent('0:00'));
    expect(grid.querySelector('button[data-testid^="tt-void-"]')).toBeNull();
    expect(screen.getByTestId('tt-window-note')).toBeInTheDocument();
    // a day older than the window is read only and says why
    const old = cells.find((c) => c.disabled);
    if (old) expect(old.title).not.toBe('');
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
