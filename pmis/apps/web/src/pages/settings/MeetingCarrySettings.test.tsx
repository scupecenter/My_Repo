import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { MeetingCarryPanel, RecurrenceChip } from '@/components/MeetingCarry';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Item 29 (contract 0.15.6021): the carry-over switch (off by default), the Carry open actions button and the Recurrence of chip. */
const T = 30_000;
const state = (over: Record<string, unknown> = {}) => ({ enabled: true, can_carry: true, previous: { id: 'p-1', title: 'Weekly', meeting_date: '2026-11-20' }, open_count: 2, carried_count: 0, carried_to: [], ...over });

describe('Carry open actions (Settings > Registers)', () => {
  it('is off by default and is switched on with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/meeting-carry' });
    const box = await screen.findByTestId('meeting-carry-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('meeting-carry-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('meeting-carry-save'));
    await u.type(await screen.findByTestId('meeting-carry-dialog-reason'), 'Weekly meetings carry their open actions');
    await u.click(screen.getByTestId('meeting-carry-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean; version: number }>('/settings/meeting-carry-over')).enabled).toBe(true));
  }, T);
});

describe('Carry open actions button and Recurrence of chip', () => {
  it('shows the button only while the switch is on and calls the carry', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    let posted = 0;
    server.use(
      http.get(`${API_BASE}/registers/meetings/records/:id/carry-state`, () => HttpResponse.json(state())),
      http.post(`${API_BASE}/registers/meetings/records/:id/carry-actions`, () => { posted += 1; return HttpResponse.json({ carried: 2, skipped: 0, previous_entity_id: 'e-1' }); }),
    );
    renderApp(<MeetingCarryPanel recordId="m-2" state="entry" />);
    await u.click(await screen.findByTestId('meeting-carry-run'));
    await waitFor(() => expect(posted).toBe(1));
    expect(screen.getByTestId('meeting-carry-info')).toHaveTextContent('Weekly');
  }, T);

  it('shows nothing when the switch is off, and the not-available answer when the database grant is missing', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    server.use(http.get(`${API_BASE}/registers/meetings/records/:id/carry-state`, () => HttpResponse.json(state({ enabled: false, can_carry: false }))));
    const off = renderApp(<MeetingCarryPanel recordId="m-3" state="entry" />);
    await waitFor(() => expect(screen.queryByTestId('meeting-carry')).toBeNull());
    off.unmount();
    server.use(
      http.get(`${API_BASE}/registers/meetings/records/:id/carry-state`, () => HttpResponse.json(state())),
      http.post(`${API_BASE}/registers/meetings/records/:id/carry-actions`, () => HttpResponse.json({ type: 'about:blank', title: 'Action not allowed', status: 403, code: 'action_forbidden', detail: 'Carrying open actions is not available yet.' }, { status: 403, headers: { 'Content-Type': 'application/problem+json' } })),
    );
    renderApp(<MeetingCarryPanel recordId="m-4" state="entry" />);
    await u.click(await screen.findByTestId('meeting-carry-run'));
    expect(await screen.findByTestId('meeting-carry-fail')).toBeInTheDocument();
  }, T);

  it('shows the chip with a link to the earlier record, and nothing when empty', () => {
    const { unmount } = renderApp(<RecurrenceChip registerKey="meetings" of={{ id: '11111111-2222-3333-4444-555555555555', state: 'approved' }} />);
    expect(screen.getByTestId('reg-recurrence-link')).toHaveAttribute('href', '/registers/meetings/records/11111111-2222-3333-4444-555555555555');
    unmount();
    renderApp(<RecurrenceChip registerKey="meetings" of={null} />);
    expect(screen.queryByTestId('reg-recurrence')).toBeNull();
  });
});
