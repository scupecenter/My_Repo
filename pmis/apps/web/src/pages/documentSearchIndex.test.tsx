import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Item 12 (contract 0.15.104) and the OCR switch (0.15.892): Settings > Documents > Search index for a System Admin. */
const counts = { indexed: 12, empty: 1, unsupported: 3, too_large: 0, failed: 2, pending: 4, last_extracted_at: '2026-11-27T01:00:00Z', ocr_enabled: false, ocr_version: 0, ocr_done: 1, ocr_pending: 2 };
const open = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/search', locale });

describe('Settings > Documents > Search index', () => {
  it('shows the counts and the note about how files are read', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json(counts)));
    await signIn('pm');
    open();
    expect(await screen.findByTestId('settings-document-search-index')).toBeInTheDocument();
    expect(screen.getByTestId('dsi-indexed')).toHaveTextContent('12');
    expect(screen.getByTestId('dsi-pending')).toHaveTextContent('4');
    expect(screen.getByTestId('dsi-failed')).toHaveTextContent('2');
    expect(screen.getByText(/virus scan/)).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json(counts)));
    await signIn('pm');
    open('ar');
    expect(await screen.findByText('فهرس البحث في المستندات')).toBeInTheDocument();
    expect(screen.getByTestId('dsi-ocr-state')).toHaveTextContent('التعرف الضوئي متوقف');
  });

  it('turns OCR on through the reason dialog with If-Match (0.15.892)', async () => {
    let on = false;
    let version = 0;
    let seen: { body: { enabled: boolean; reason: string }; ifMatch: string | null } | null = null;
    server.use(
      http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json({ ...counts, ocr_enabled: on, ocr_version: version, ocr_done: on ? 2 : 1, ocr_pending: on ? 1 : 2 })),
      http.put(`${API_BASE}/admin/document-search-index/ocr-enabled`, async ({ request }) => {
        seen = { body: (await request.json()) as { enabled: boolean; reason: string }, ifMatch: request.headers.get('If-Match') };
        on = seen.body.enabled;
        version += 1;
        return HttpResponse.json({ enabled: on, version, updated_at: '2026-11-29T08:00:00Z', updated_by: null });
      }),
    );
    const u = userEvent.setup();
    await signIn('pm');
    open();
    expect(await screen.findByTestId('dsi-ocr-state')).toHaveTextContent('OCR is off.');
    expect(screen.getByTestId('dsi-ocr-pending')).toHaveTextContent('2');
    await u.click(screen.getByTestId('dsi-ocr-change'));
    await u.type(await screen.findByTestId('dsi-ocr-dialog-reason'), 'read the scanned delivery notes');
    await u.click(screen.getByTestId('dsi-ocr-dialog-submit'));
    expect(await screen.findByTestId('dsi-ocr-state')).toHaveTextContent('OCR is on.');
    expect(screen.getByTestId('dsi-ocr-done')).toHaveTextContent('2');
    expect(seen).toEqual({ body: { enabled: true, reason: 'read the scanned delivery notes' }, ifMatch: '"0"' });
  });
});

/** Contract 0.15.8036: the OCR options (languages, pages, size, files per run) on main's OCR card. */
describe('Settings > Documents > Search index > OCR options', () => {
  it('shows the options in force and saves a change with a reason and If-Match', async () => {
    let opts = { langs: 'eng+ara', max_pages: 20, max_mb: 15, batch: 20 };
    let seen: { body: Record<string, unknown>; ifMatch: string | null } | null = null;
    server.use(
      http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json({ ...counts, ocr_enabled: false, ocr_version: 3, ocr_done: 1, ocr_pending: 2, ocr_options: opts })),
      http.put(`${API_BASE}/admin/document-search-index/ocr-options`, async ({ request }) => {
        seen = { body: (await request.json()) as Record<string, unknown>, ifMatch: request.headers.get('If-Match') };
        opts = { langs: String(seen.body.langs), max_pages: Number(seen.body.max_pages), max_mb: Number(seen.body.max_mb), batch: Number(seen.body.batch) };
        return HttpResponse.json({ enabled: false, version: 4, updated_at: '2026-12-05T08:00:00Z', updated_by: null, ocr_options: opts });
      }),
    );
    const u = userEvent.setup();
    await signIn('pm');
    open();
    expect(await screen.findByTestId('dsi-ocr-limits')).toHaveTextContent('eng+ara');
    await u.click(screen.getByTestId('dsi-ocr-edit'));
    const pages = await screen.findByTestId('dsi-ocr-pages');
    await u.clear(pages);
    await u.type(pages, '5');
    await u.type(screen.getByTestId('dsi-ocr-edit-dialog-reason'), 'shorter reads for speed');
    await u.click(screen.getByTestId('dsi-ocr-edit-dialog-submit'));
    await vi.waitFor(() => expect(seen).not.toBeNull());
    expect(seen).toEqual({ body: { langs: 'eng+ara', max_pages: 5, max_mb: 15, batch: 20, reason: 'shorter reads for speed' }, ifMatch: '"3"' });
  });
});
