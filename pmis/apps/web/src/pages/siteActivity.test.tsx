import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

/** Site Master Activity tab: the Audit Log rows of the site through the existing endpoint (server scope rules decide the content). */
describe('Site Activity tab', () => {
  it('opens for an auditor and shows a stream, an empty state or a notice, never an error', async () => {
    await signIn('auditor');
    renderApp(<SiteAt />, { route: `/sites/${siteIdOf(2)}?tab=activity` });
    expect(await screen.findByTestId('site-section-activity')).toHaveAttribute('aria-selected', 'true');
    await screen.findByTestId(/site-activity(-empty|-forbidden)?$/);
    expect(screen.queryByTestId('site-activity-error')).toBeNull();
  });
});

describe('LNK-S1 merged site timeline', () => {
  it('shows snags and documents with the audit rows, filters by kind, and names a source that is not readable', async () => {
    const { http, HttpResponse } = await import('msw');
    const { server } = await import('@/mocks/server');
    const { API_BASE } = await import('@/api/client');
    const { fireEvent } = await import('@testing-library/react');
    await signIn('auditor');
    const sid = siteIdOf(2);
    server.use(
      http.get(`${API_BASE}/audit-log`, () => HttpResponse.json({ type: 'about:blank', title: 'Forbidden', status: 403, code: 'forbidden' }, { status: 403 })),
      http.get(`${API_BASE}/sites/${sid}/snags`, () => HttpResponse.json({ items: [{ id: '00000000-0000-4000-8000-000000000001', site_id: sid, site_code: 'X', snag_type: { name_en: 'Paint' }, title: 'Cable tray', state: 'closed', raised_at: '2026-11-30T08:00:00Z', closed_at: '2026-12-02T09:00:00Z' }], open_count: 0 })),
      http.get(`${API_BASE}/documents`, () => HttpResponse.json({ items: [{ file: { id: 'f1', original_name: 'layout.pdf', uploaded_at: '2026-12-01T12:00:00Z' }, slot_id: 's', doc_code: 'D' }], page: { limit: 200, next_cursor: null } })),
    );
    renderApp(<SiteAt />, { route: `/sites/${sid}?tab=activity` });
    const items = await screen.findAllByTestId('site-timeline-item');
    expect(items.map((i) => i.getAttribute('data-kind'))).toEqual(['snag_closed', 'document', 'snag_raised']);
    expect(screen.getByTestId('site-timeline-missing')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('site-timeline-kind-document'));
    expect(screen.getAllByTestId('site-timeline-item')).toHaveLength(1);
  });

  it('says when a source failed for another reason than permission, and when snags or documents hit the 200 cut', async () => {
    const { http, HttpResponse } = await import('msw');
    const { server } = await import('@/mocks/server');
    const { API_BASE } = await import('@/api/client');
    await signIn('auditor');
    const sid = siteIdOf(2);
    const snag = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, site_id: sid, site_code: 'X', snag_type: { name_en: 'Paint' }, title: `S${i}`, state: 'open', raised_at: '2026-11-30T08:00:00Z', closed_at: null });
    server.use(
      http.get(`${API_BASE}/audit-log`, () => HttpResponse.json({ type: 'about:blank', title: 'Server error', status: 500, code: 'internal' }, { status: 500 })),
      http.get(`${API_BASE}/sites/${sid}/snags`, () => HttpResponse.json({ items: Array.from({ length: 200 }, (_, i) => snag(i + 1)), open_count: 200 })),
      http.get(`${API_BASE}/documents`, () => HttpResponse.json({ type: 'about:blank', title: 'Forbidden', status: 403, code: 'forbidden' }, { status: 403 })),
    );
    renderApp(<SiteAt />, { route: `/sites/${sid}?tab=activity` });
    expect(await screen.findByTestId('site-timeline-failed')).toHaveTextContent('audit log');
    expect(screen.getByTestId('site-timeline-retry')).toBeInTheDocument();
    expect(screen.getByTestId('site-timeline-missing')).toHaveTextContent('documents');
    expect(screen.getByTestId('site-timeline-cut')).toHaveTextContent('200');
    expect(screen.getByTestId('site-timeline-cut')).toHaveTextContent('snags');
  });
});
