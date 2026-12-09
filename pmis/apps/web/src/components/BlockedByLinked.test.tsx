import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { BlockedByPanel } from './InsightPanels';

const tid = '00000000-0000-4000-8000-0000000000a1';
const rec = { register_key: 'procurement', entity_id: '00000000-0000-4000-8000-0000000000b1', record_id: '00000000-0000-4000-9000-0000000000b1', state: 'in_review', title: 'PO-77' };

describe('LNK-S4 blocked-by: linked register records, information only', () => {
  it('lists the pending records under a note, even when nothing blocks the task, and does not show the blocked list', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/tasks/${tid}/blocked-by`, () => HttpResponse.json({ task_id: tid, state: 'open', blocked: false, items: [], linked_pending: [rec] })));
    renderApp(<BlockedByPanel taskId={tid} siteId="s1" />);
    const box = await screen.findByTestId('blocked-linked-pending');
    expect(box).toHaveTextContent('not blocking');
    expect(screen.getByTestId('blocked-linked-procurement')).toHaveTextContent('PO-77');
  });
  it('shows nothing when the task is free and no record is pending', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/tasks/${tid}/blocked-by`, () => HttpResponse.json({ task_id: tid, state: 'open', blocked: false, items: [], linked_pending: [] })));
    renderApp(<BlockedByPanel taskId={tid} siteId="s1" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('blocked-by')).toBeNull();
  });
  it('says when the list was cut at 50', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/tasks/${tid}/blocked-by`, () => HttpResponse.json({ task_id: tid, state: 'open', blocked: false, items: [], linked_pending: [rec], linked_pending_more: true })));
    renderApp(<BlockedByPanel taskId={tid} siteId="s1" />);
    expect(await screen.findByTestId('blocked-linked-more')).toHaveTextContent('More than 1 records');
  });
});
