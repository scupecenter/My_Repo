import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE, ApiError } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** ENG-3 (contract 0.15.1445): comments in the global search is a Settings option under Documents, Search, off by default, with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/search' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('comments in search option', () => {
  it('is off by default, saves with a reason and moves the version', async () => {
    server.use(http.get(`${API_BASE}/admin/document-search-index`, () => HttpResponse.json({ indexed: 1, empty: 0, unsupported: 0, too_large: 0, failed: 0, pending: 0, last_extracted_at: null })));
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const box = await screen.findByTestId('search-comments-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('search-comments-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('search-comments-save'));
    await u.type(await screen.findByTestId('search-comments-dialog-reason'), 'People look for comments');
    await u.click(screen.getByTestId('search-comments-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('search-comments-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('search-comments-enabled')).toBeChecked();
  }, 30_000);

  it('the server refuses a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/documents/search-comments');
    expect(await errCode(api.put('/settings/documents/search-comments', { version: cur.version, body: { enabled: false, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/documents/search-comments', { version: cur.version + 5, body: { enabled: false, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
