import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { optimisticRemove } from '@/api/hooks';
import { SiteDocuments } from '@/components/SiteDocuments';
import { Announcements } from './Announcements';
import { Approvals } from './Approvals';
import { MyWork } from './MyWork';
import { Warehouse } from './Warehouse';

const row = (n: number) => ({
  id: `99000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Notice ${n}`, created_at: `2026-11-${String(30 - (n % 28)).padStart(2, '0')}T10:00:00Z`,
  created_by: { id: 'u1', display_name: 'Sender' }, recipient_count: 1, agree_count: 0, disagree_count: 0, pending_count: 1, audience_all: true,
});

describe('lists read in pages (200 at a time)', () => {
  it('Announcements asks for 200, shows the count of the total and loads the next page on request, keeping the first rows', async () => {
    const calls: { limit: string | null; cursor: string | null }[] = [];
    server.use(http.get(`${API_BASE}/announcements`, ({ request }) => {
      const u = new URL(request.url);
      calls.push({ limit: u.searchParams.get('limit'), cursor: u.searchParams.get('cursor') });
      const second = u.searchParams.get('cursor') === 'c2';
      return HttpResponse.json({ items: second ? [row(3)] : [row(1), row(2)], page: { limit: 200, next_cursor: second ? null : 'c2', total: 3 } });
    }));
    await signIn('pm');
    renderApp(<Announcements />);
    await screen.findByTestId(`ann-row-${row(1).id}`);
    expect(calls[0]).toEqual({ limit: '200', cursor: null });
    expect(screen.getByTestId('load-more-count')).toHaveTextContent('Showing 2 of 3');
    expect(screen.queryByTestId(`ann-row-${row(3).id}`)).toBeNull();
    await userEvent.click(screen.getByTestId('load-more'));
    await screen.findByTestId(`ann-row-${row(3).id}`);
    expect(calls[1]).toEqual({ limit: '200', cursor: 'c2' });
    expect(within(screen.getByTestId('ann-list')).getAllByRole('row')).toHaveLength(3);
    await waitFor(() => expect(screen.queryByTestId('load-more')).toBeNull());
    expect(screen.getByTestId('load-more-count')).toHaveTextContent('Showing 3 of 3');
  });

  it('shows no button when the whole list fits in one page, keeps the count, and says "more available" when the server sends no total', async () => {
    server.use(http.get(`${API_BASE}/announcements`, () => HttpResponse.json({ items: [row(1)], page: { limit: 200, next_cursor: null } })));
    await signIn('pm');
    const a = renderApp(<Announcements />);
    await screen.findByTestId(`ann-row-${row(1).id}`);
    expect(screen.queryByTestId('load-more')).toBeNull();
    expect(screen.getByTestId('load-more-count')).toHaveTextContent('Showing all 1');
    a.unmount();
    server.use(http.get(`${API_BASE}/announcements`, () => HttpResponse.json({ items: [row(1)], page: { limit: 200, next_cursor: 'c2' } })));
    renderApp(<Announcements />);
    expect(await screen.findByTestId('load-more-count')).toHaveTextContent('Showing 1. More are available.');
  });

  it('a failed next page keeps the rows already shown, says so, and retries the same cursor', async () => {
    let fail = true;
    server.use(http.get(`${API_BASE}/announcements`, ({ request }) => {
      const second = new URL(request.url).searchParams.get('cursor') === 'c2';
      if (second && fail) return HttpResponse.json({ type: 'x', title: 'boom', status: 500, code: 'unknown' }, { status: 500, headers: { 'Content-Type': 'application/problem+json' } });
      return HttpResponse.json({ items: second ? [row(2)] : [row(1)], page: { limit: 200, next_cursor: second ? null : 'c2', total: 2 } });
    }));
    await signIn('pm');
    renderApp(<Announcements />);
    await screen.findByTestId(`ann-row-${row(1).id}`);
    await userEvent.click(screen.getByTestId('load-more'));
    expect(await screen.findByTestId('load-more-error')).toBeInTheDocument();
    expect(screen.getByTestId(`ann-row-${row(1).id}`)).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByTestId('load-more'));
    await screen.findByTestId(`ann-row-${row(2).id}`);
    await waitFor(() => expect(screen.queryByTestId('load-more')).toBeNull());
    expect(screen.getByTestId('load-more-count')).toHaveTextContent('Showing 2 of 2');
    expect(screen.queryByTestId('load-more-error')).toBeNull();
  });

  it('the site Documents table uses its own single Load more control and keeps the rows already shown', async () => {
    const item = (n: number) => ({
      file: { id: `f${n}`, slot_id: 's', file_group_id: 'g', version: 1, is_current: true, original_name: `file${n}.pdf`, download_name: `file${n}.pdf`, ext: 'pdf', mime_type: 'application/pdf', size_bytes: 1, sha256: 'x', uploaded_by: null, uploaded_at: '2026-11-01T00:00:00Z', approved_date: null },
      slot_id: 's', slot_status: 'approved', candidate_label: null, doc_code: 'A1', doc_name_en: 'Doc', doc_name_ar: null, kind: 'scanned_document', task_id: null, task_code: null, task_name: null, stage_code: null, stage_name: null,
      site_id: 'x', site_code: 'S1', site_name: null, region_id: 1, register_key: null, register_entity_id: null,
    });
    server.use(http.get(`${API_BASE}/documents`, ({ request }) => {
      const second = new URL(request.url).searchParams.get('cursor') === 'c2';
      return HttpResponse.json({ items: second ? [item(2)] : [item(1)], page: { limit: 200, next_cursor: second ? null : 'c2' } });
    }));
    await signIn('pm');
    renderApp(<SiteDocuments siteId="x" stages={[]} />);
    await screen.findByTestId('doc-row-f1');
    expect(screen.getAllByTestId('docs-table-more')).toHaveLength(1);
    expect(screen.queryByTestId('docs-load-more')).toBeNull();
    expect(screen.getByTestId('docs-more-note')).toHaveTextContent('Showing 1. More are available.');
    await userEvent.click(screen.getByTestId('docs-table-more'));
    await screen.findByTestId('doc-row-f2');
    expect(screen.getByTestId('doc-row-f1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('docs-table-more')).toBeNull());
    expect(screen.queryByTestId('docs-more-note')).toBeNull();
    expect(screen.getByTestId('docs-table-count')).toHaveTextContent('2');
  });
});

describe('My Work, Approvals and the warehouse lists read in pages too', () => {
  const task = (n: number) => ({ id: `t${n}`, site_code: `S${n}`, task_code: `T-${n}`, name_en: `Task ${n}`, name_ar: null, sla: null, ball_in_court: null, last_return_note: null });
  const approval = (n: number) => ({ task: { ...task(n), version: 1 }, level_kind: 'approve', submitted_by: { id: 'u1', display_name: 'Sender' } });

  it('a My Work bucket pages with its own Load more and keeps the final count', async () => {
    server.use(http.get(`${API_BASE}/me/tasks`, ({ request }) => {
      const u = new URL(request.url);
      if (u.searchParams.get('bucket') !== 'do_now') return HttpResponse.json({ items: [], page: { limit: 200, next_cursor: null }, counts: { total: 0, filtered: 0 } });
      const second = u.searchParams.get('cursor') === 'c2';
      const items = second ? [task(3)] : [task(1), task(2)];
      return HttpResponse.json({ items, page: { limit: 200, next_cursor: second ? null : 'c2' }, counts: { total: 3, filtered: 3 } });
    }));
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work' });
    await screen.findByTestId('task-card-open-t1');
    expect(screen.getByTestId('my-work-more-do_now-count')).toHaveTextContent('Showing 2 of 3');
    await userEvent.click(screen.getByTestId('my-work-more-do_now'));
    await screen.findByTestId('task-card-open-t3');
    expect(screen.getByTestId('task-card-open-t1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('my-work-more-do_now')).toBeNull());
    expect(screen.getByTestId('my-work-more-do_now-count')).toHaveTextContent('Showing 3 of 3');
    expect(screen.getByTestId('my-work-count-do_now')).toHaveTextContent('3');
  });

  it('the approvals inbox pages with Load more, the toolbar count stays on the server counts', async () => {
    server.use(http.get(`${API_BASE}/approvals`, ({ request }) => {
      const second = new URL(request.url).searchParams.get('cursor') === 'c2';
      const items = second ? [approval(3)] : [approval(1), approval(2)];
      return HttpResponse.json({ items, page: { limit: 200, next_cursor: second ? null : 'c2' }, counts: { total: 3, filtered: 3 } });
    }));
    await signIn('pm');
    renderApp(<Approvals />, { route: '/approvals' });
    await screen.findByTestId('approval-row-t1');
    expect(screen.getByTestId('approvals-more-count')).toHaveTextContent('Showing 2 of 3');
    expect(screen.getByTestId('approvals-count-text')).toHaveTextContent(/^3 tasks$/);
    await userEvent.click(screen.getByTestId('approvals-more'));
    await screen.findByTestId('approval-row-t3');
    expect(screen.getByTestId('approval-row-t1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('approvals-more')).toBeNull());
    expect(screen.getByTestId('approvals-more-count')).toHaveTextContent('Showing 3 of 3');
    expect(screen.getByTestId('approvals-count-text')).toHaveTextContent(/^3 tasks$/);
  });

  it('the warehouse items table pages through its one StandardTable Load more control', async () => {
    const item = (n: number) => ({ id: `wi${n}`, code: `IT-${n}`, name_en: `Item ${n}`, name_ar: null, uom: 'pcs', is_active: true, serial_tracked: false, category: null, version: 1, deletable: true });
    server.use(http.get(`${API_BASE}/warehouse/items`, ({ request }) => {
      const second = new URL(request.url).searchParams.get('cursor') === 'c2';
      return HttpResponse.json({ items: second ? [item(3)] : [item(1), item(2)], page: { limit: 200, next_cursor: second ? null : 'c2', total: 3 } });
    }));
    await signIn('pm');
    renderApp(<Warehouse />, { route: '/warehouse' });
    await screen.findByTestId('wh-item-IT-1');
    expect(screen.getAllByTestId('wh-item-table-more')).toHaveLength(1);
    expect(screen.getByTestId('wh-item-table-count')).toHaveTextContent('3');
    await userEvent.click(screen.getByTestId('wh-item-table-more'));
    await screen.findByTestId('wh-item-IT-3');
    expect(screen.getByTestId('wh-item-IT-1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('wh-item-table-more')).toBeNull());
    expect(screen.getByTestId('wh-item-table-count')).toHaveTextContent('3');
  });

  it('optimisticRemove drops a decided task from every cached page and rolls back', () => {
    const qc = new QueryClient();
    const pageOf = (items: object[]) => ({ items, page: { limit: 200, next_cursor: null }, counts: { total: items.length, filtered: items.length } });
    qc.setQueryData(['approvals', 'all'], { pages: [pageOf([approval(1), approval(2)]), pageOf([approval(3)])], pageParams: [undefined, 'c2'] });
    qc.setQueryData(['my-work', 'do_now'], { pages: [pageOf([task(1), task(9)])], pageParams: [undefined] });
    const rollback = optimisticRemove(qc, ['t1']);
    const inbox = qc.getQueryData<{ pages: { items: { task: { id: string } }[] }[] }>(['approvals', 'all'])!;
    expect(inbox.pages.flatMap((p) => p.items.map((i) => i.task.id))).toEqual(['t2', 't3']);
    const mine = qc.getQueryData<{ pages: { items: { id: string }[] }[] }>(['my-work', 'do_now'])!;
    expect(mine.pages[0]!.items.map((i) => i.id)).toEqual(['t9']);
    rollback();
    const back = qc.getQueryData<{ pages: { items: { task: { id: string } }[] }[] }>(['approvals', 'all'])!;
    expect(back.pages.flatMap((p) => p.items.map((i) => i.task.id))).toEqual(['t1', 't2', 't3']);
  });
});
