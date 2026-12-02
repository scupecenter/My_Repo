import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { AnnouncementAnalytics } from './AnnouncementAnalytics';

/** Settings > Connect > Announcements (GAP-5, migration 3903, contract 0.15.3903): read and answer rates per announcement. */
describe('Settings, Connect, Announcement read analytics (GAP-5)', () => {
  it('lists each announcement with its read and answer rates', async () => {
    await signIn('pm');
    renderApp(<AnnouncementAnalytics />);
    expect(await screen.findByTestId('page-announcement-analytics')).toBeInTheDocument();
    const rows = await api.get<{ items: { id: string; title: string; recipient_count: number; read_count: number; agree_count: number; disagree_count: number }[] }>('/announcements');
    expect(rows.items.length).toBeGreaterThan(0);
    for (const a of rows.items) {
      const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
      expect(await screen.findByTestId(`annset-rates-${a.id}`))
        .toHaveTextContent(`Read ${pct(a.read_count, a.recipient_count)}% · answered ${pct(a.agree_count + a.disagree_count, a.recipient_count)}%`);
    }
  });
});
