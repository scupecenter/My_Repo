import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyDayMeetingsBox } from '@/components/MyDayMeetingsBox';
import type { MyDayMeetings } from '@/api/myDayMeetings';

/** C5-13 (0.15.10560): the seventh My Day box — today's meetings, the meeting happening now flagged, "and N more". */
const fixture = vi.hoisted(() => ({
  meetings: {
    available: true, source: 'meetings', timezone: 'Africa/Tripoli', today: '2026-12-12',
    items: [
      { id: 'm1', title: 'Site handover', start_at: '2026-12-12T09:00:00+02:00', site_code: 'S-1', link: '/registers/meetings/records/m1', now: true },
      { id: 'm2', title: 'Weekly review', start_at: null, site_code: '', link: '/registers/meetings/records/m2', now: false },
    ],
    total: 10, more: 8,
  } as MyDayMeetings,
}));
vi.mock('@/api/myDayMeetings', () => ({ useMyDayMeetings: () => ({ data: fixture.meetings, isLoading: false, error: null }) }));

const box = () => renderApp(<Routes><Route path="/x" element={<MyDayMeetingsBox />} /></Routes>, { route: '/x' });

describe('C5-13: the meetings box', () => {
  it('lists today meetings, flags the one happening now first, and shows the remainder', async () => {
    await signIn('pm');
    box();
    const el = await screen.findByTestId('my-day-meetings-box');
    expect(el).toBeInTheDocument();
    expect(screen.getByTestId('my-day-meeting-m1')).toBeInTheDocument();
    expect(screen.getByTestId('my-day-meeting-now-m1')).toBeInTheDocument();
    expect(screen.getByTestId('my-day-meeting-m2')).toBeInTheDocument();
    expect(screen.getByTestId('my-day-meeting-time-m2').textContent?.length).toBeGreaterThan(0);
    expect(screen.getByTestId('my-day-meetings-more').textContent).toMatch(/8|٨/);
    expect(screen.getByTestId('my-day-meeting-m1')).toHaveAttribute('href', '/registers/meetings/records/m1');
  });
  it('shows the empty state when there are no meetings today', async () => {
    fixture.meetings = { ...fixture.meetings, items: [], total: 0, more: 0 };
    await signIn('pm');
    box();
    await screen.findByTestId('my-day-meetings-box');
    expect(screen.getByTestId('my-day-meetings-empty')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('my-day-meetings-more')).not.toBeInTheDocument());
  });
  it('renders nothing when no meetings source exists', async () => {
    fixture.meetings = { ...fixture.meetings, available: false, source: null, items: [], total: 0, more: 0 };
    await signIn('pm');
    box();
    await waitFor(() => expect(screen.queryByTestId('my-day-meetings-box')).not.toBeInTheDocument());
  });
});
