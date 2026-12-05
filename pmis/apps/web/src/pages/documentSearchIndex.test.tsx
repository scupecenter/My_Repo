import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Item 12 (contract 0.15.104) and the OCR settings union (0.15.5068): Settings > Documents > Search index for a System Admin. */
const settings = { enabled: false, langs: 'eng+ara', max_pages: 20, max_mb: 25, batch: 20, dpi: 200, version: 0, updated_at: null as string | null, updated_by: null as string | null };
const counts = { indexed: 12, empty: 1, unsupported: 3, too_large: 0, failed: 2, pending: 4, last_extracted_at: '2026-11-27T01:00:00Z', ocr: 1, ocr_none: 0, ocr_pending: 2, ocr_settings: settings };
const open = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/search', locale });

describe('Settings > Documents > Search index', () => {
  it('shows the counts, the OCR counts and limits, and the note about how files are read', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json(counts)));
    await signIn('pm');
    open();
    expect(await screen.findByTestId('settings-document-search-index')).toBeInTheDocument();
    expect(screen.getByTestId('dsi-indexed')).toHaveTextContent('12');
    expect(screen.getByTestId('dsi-pending')).toHaveTextContent('4');
    expect(screen.getByTestId('dsi-failed')).toHaveTextContent('2');
    expect(screen.getByTestId('dsi-ocr')).toHaveTextContent('1');
    expect(screen.getByTestId('dsi-ocr_pending')).toHaveTextContent('2');
    expect(screen.getByTestId('dsi-ocr_none')).toHaveTextContent('0');
    expect(screen.getByTestId('ocr-state')).toHaveTextContent('OCR is off.');
    expect(screen.getByTestId('ocr-limits')).toHaveTextContent('eng+ara');
    expect(screen.getByText(/virus scan/)).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json(counts)));
    await signIn('pm');
    open('ar');
    expect(await screen.findByText('فهرس البحث في المستندات')).toBeInTheDocument();
    expect(screen.getByTestId('ocr-state')).toHaveTextContent('التعرف الضوئي متوقف.');
  });

  it('turns OCR on through the reason dialog with If-Match (0.15.5068)', async () => {
    let s = { ...settings };
    let seen: { body: { enabled?: boolean; reason: string }; ifMatch: string | null } | null = null;
    server.use(
      http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json({ ...counts, ocr: s.enabled ? 2 : 1, ocr_pending: s.enabled ? 1 : 2, ocr_settings: s })),
      http.put(`${API_BASE}/admin/document-search-index/ocr`, async ({ request }) => {
        seen = { body: (await request.json()) as { enabled?: boolean; reason: string }, ifMatch: request.headers.get('If-Match') };
        s = { ...s, ...seen.body, version: s.version + 1, updated_at: '2026-12-05T08:00:00Z' };
        return HttpResponse.json(s);
      }),
    );
    const u = userEvent.setup();
    await signIn('pm');
    open();
    expect(await screen.findByTestId('ocr-state')).toHaveTextContent('OCR is off.');
    await u.click(screen.getByTestId('ocr-toggle'));
    await u.type(await screen.findByTestId('ocr-toggle-dialog-reason'), 'read the scanned delivery notes');
    await u.click(screen.getByTestId('ocr-toggle-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('ocr-state')).toHaveTextContent('OCR is on.'));
    expect(seen).toEqual({ body: { enabled: true, reason: 'read the scanned delivery notes' }, ifMatch: '"0"' });
  });

  it('edits the OCR limits through the limits dialog (0.15.5068)', async () => {
    let s = { ...settings };
    let seen: { body: Record<string, unknown>; ifMatch: string | null } | null = null;
    server.use(
      http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json({ ...counts, ocr_settings: s })),
      http.put(`${API_BASE}/admin/document-search-index/ocr`, async ({ request }) => {
        seen = { body: (await request.json()) as Record<string, unknown>, ifMatch: request.headers.get('If-Match') };
        s = { ...s, ...seen.body, version: s.version + 1, updated_at: '2026-12-05T08:00:00Z' };
        return HttpResponse.json(s);
      }),
    );
    const u = userEvent.setup();
    await signIn('pm');
    open();
    await u.click(await screen.findByTestId('ocr-edit'));
    const langs = await screen.findByTestId('ocr-langs');
    await u.clear(langs);
    await u.type(langs, 'ara');
    const mb = screen.getByTestId('ocr-mb');
    await u.clear(mb);
    await u.type(mb, '40');
    await u.type(screen.getByTestId('ocr-edit-dialog-reason'), 'smaller files, Arabic first');
    await u.click(screen.getByTestId('ocr-edit-dialog-submit'));
    expect(await screen.findByTestId('ocr-limits')).toHaveTextContent('ara');
    expect(seen).toEqual({ body: { langs: 'ara', max_pages: 20, max_mb: 40, batch: 20, reason: 'smaller files, Arabic first' }, ifMatch: '"0"' });
  });
});
