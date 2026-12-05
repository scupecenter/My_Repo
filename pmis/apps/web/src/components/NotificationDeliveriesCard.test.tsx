import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { NotificationDeliveriesCard } from './NotificationDeliveriesCard';

/** U-04 (contract 0.15.4430): the read-only delivery status card. */
const body = {
  counts: [{ channel: 'mail', status: 'failed', count: 2 }, { channel: 'in_app', status: 'sent', count: 7 }],
  items: [{ id: 'a1', notification_id: 'n1', kind: 'assigned', title: 'Task assigned', user: { display_name: 'Sara' }, channel: 'mail', status: 'failed', attempts: 3, next_attempt_at: null, last_error: 'SMTP refused', created_at: '2026-12-03T01:00:00Z', updated_at: '2026-12-03T01:05:00Z' }],
};

describe('NotificationDeliveriesCard', () => {
  it('shows counts per channel and the rows with their last error, in English and Arabic', async () => {
    server.use(http.get(`${API_BASE}/admin/notification-deliveries`, () => HttpResponse.json(body)));
    await signIn('pm');
    const en = renderApp(<NotificationDeliveriesCard />, { route: '/x' });
    expect(await screen.findByTestId('ndl-card')).toBeInTheDocument();
    expect(screen.getByTestId('ndl-row-mail')).toHaveTextContent('2');
    expect(screen.getByTestId('ndl-row-in_app')).toHaveTextContent('7');
    expect(screen.getByTestId('ndl-item')).toHaveTextContent('SMTP refused');
    expect(screen.getByTestId('ndl-item')).toHaveTextContent('Sara');
    en.unmount();
    renderApp(<NotificationDeliveriesCard />, { route: '/x', locale: 'ar' });
    expect(await screen.findByTestId('ndl-card')).toHaveTextContent('هل وصل الإشعار؟');
  });

  it('says so when there are no rows', async () => {
    server.use(http.get(`${API_BASE}/admin/notification-deliveries`, () => HttpResponse.json({ counts: [], items: [] })));
    await signIn('pm');
    renderApp(<NotificationDeliveriesCard />, { route: '/x' });
    expect(await screen.findByTestId('ndl-empty')).toBeInTheDocument();
  });
});
