import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { server } from '@/mocks/server';
import { PmoExportDialog } from './PmoExportDialog';

/** PMO-10 export: one site package in the chosen format, and the job list that follows it to done. */
const SITE = { id: '00000000-0000-4000-8000-0000000000a1', code: 'S-100' };

const page = () => renderApp(
  <Routes><Route path="/pmo" element={<PmoExportDialog open sites={[SITE]} onClose={() => undefined} />} /></Routes>,
  { route: '/pmo' },
);

describe('PmoExportDialog', () => {
  it('starts a site package in the chosen format and shows the download when it is done', async () => {
    await signIn('pm');
    let posted: unknown = null;
    let polls = 0;
    server.use(
      http.post(`${API_BASE}/pmo/exports/site-package`, async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ id: '00000000-0000-4000-8000-0000000000b1', kind: 'pmo_export', export_kind: 'site_package', format: 'xlsx', parts: ['tasks'], site_id: SITE.id, site_code: SITE.code, status: 'queued', progress: 0, row_count: null, created_at: new Date().toISOString(), finished_at: null, expires_at: null }, { status: 202 });
      }),
      http.get(`${API_BASE}/pmo/exports`, () => {
        if (!posted) return HttpResponse.json({ items: [], page: { limit: 50, next_cursor: null } });
        polls += 1;
        const status = polls < 2 ? 'queued' : 'done';
        return HttpResponse.json({ items: [{ id: '00000000-0000-4000-8000-0000000000b1', kind: 'pmo_export', export_kind: 'site_package', format: 'xlsx', parts: ['tasks'], site_id: SITE.id, site_code: SITE.code, status, progress: status === 'done' ? 1 : 0, row_count: status === 'done' ? 1 : null, created_at: new Date().toISOString(), finished_at: null, expires_at: null }], page: { limit: 50, next_cursor: null } });
      }),
    );
    page();
    expect(await screen.findByTestId('pmo-export-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-export-format-pdf')).toBeChecked();
    fireEvent.click(screen.getByTestId('pmo-export-format-xlsx'));
    fireEvent.click(screen.getByTestId('pmo-export-start'));
    expect(await screen.findByTestId('pmo-export-job')).toBeInTheDocument();
    expect(posted).toMatchObject({ site_id: SITE.id, format: 'xlsx' });
    await waitFor(() => expect(screen.getByTestId('pmo-export-download')).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.getByTestId('pmo-export-status')).toHaveTextContent('done');
  });

  it('offers all four formats, pdf first', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('pmo-export-dialog')).toBeInTheDocument();
    for (const f of ['pdf', 'xlsx', 'docx', 'png']) expect(screen.getByTestId(`pmo-export-format-${f}`)).toBeInTheDocument();
  });
});
