import { describe, expect, it } from 'vitest';
import { deliveryStatus, enqueueOffline, filterThreadsBySearch, flushOfflineQueue, type OfflineMessage } from './connectChat';

describe('connect chat core helpers', () => {
  it('derives sent/delivered/read from persisted stamps', () => {
    expect(deliveryStatus([])).toBe('sent');
    expect(deliveryStatus([{ delivered_at: '2026-01-01T00:00:00Z', read_at: null }])).toBe('delivered');
    expect(deliveryStatus([{ delivered_at: '2026-01-01T00:00:00Z', read_at: '2026-01-01T00:01:00Z' }])).toBe('read');
  });
  it('searches conversation title and participant names', () => {
    const rows = [
      { subject: 'Site Alpha', other: { display_name: 'Sara' }, participants: [{ display_name: 'Omar' }] },
      { subject: 'Budget', other: { display_name: 'Lina' }, participants: [] },
    ];
    expect(filterThreadsBySearch(rows, 'alpha')).toHaveLength(1);
    expect(filterThreadsBySearch(rows, 'omar')).toHaveLength(1);
    expect(filterThreadsBySearch(rows, 'lina')).toHaveLength(1);
    expect(filterThreadsBySearch(rows, '')).toHaveLength(2);
  });
  it('offline queue dedupes by client id and flushes once', async () => {
    const msg: OfflineMessage = { client_message_id: 'c1', thread_id: 't1', body: 'hi', queued_at: '2026-01-01T00:00:00Z' };
    let q = enqueueOffline([], msg);
    q = enqueueOffline(q, msg);
    expect(q).toHaveLength(1);
    const sent: string[] = [];
    const left = await flushOfflineQueue(q, async (m) => { sent.push(m.client_message_id); });
    expect(sent).toEqual(['c1']);
    expect(left).toEqual([]);
    const failed = await flushOfflineQueue(q, async () => { throw new Error('offline'); });
    expect(failed).toHaveLength(1);
  });
});
