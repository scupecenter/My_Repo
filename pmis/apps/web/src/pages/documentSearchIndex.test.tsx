import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Item 12 (contract 0.15.104): Settings > Documents > Search index, read only counts for a System Admin. */
const counts = { indexed: 12, empty: 1, unsupported: 3, too_large: 0, failed: 2, pending: 4, last_extracted_at: '2026-11-27T01:00:00Z' };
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
  });
});

/** ENG-14 (contract 0.15.1463): the OCR counts and the OCR switch on the same page. Off by default. */
describe('Settings > Documents > Search index > OCR', () => {
  const ocr = { ...counts, ocr: 7, ocr_pending: 3, ocr_none: 1, ocr_settings: { enabled: false, langs: 'ara+eng', max_pages: 20, max_mb: 25, batch: 5, version: 0, updated_at: null, updated_by: null } };
  it('shows the OCR counts, the state off and the limits', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json(ocr)));
    await signIn('pm');
    open();
    expect(await screen.findByTestId('ocr-card')).toBeInTheDocument();
    expect(screen.getByTestId('dsi-ocr')).toHaveTextContent('7');
    expect(screen.getByTestId('dsi-ocr_pending')).toHaveTextContent('3');
    expect(screen.getByTestId('ocr-state')).toHaveTextContent('OFF');
    expect(screen.getByTestId('ocr-limits')).toHaveTextContent('ara+eng');
  });
  it('shows no OCR card when the server sends no OCR settings, and renders in Arabic', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json(counts)));
    await signIn('pm');
    open();
    await screen.findByTestId('settings-document-search-index');
    expect(screen.queryByTestId('ocr-card')).not.toBeInTheDocument();
  });
  it('renders the card in Arabic', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json(ocr)));
    await signIn('pm');
    open('ar');
    expect(await screen.findByText('التعرف الضوئي معطّل.')).toBeInTheDocument();
  });
});
