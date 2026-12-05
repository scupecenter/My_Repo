import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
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
