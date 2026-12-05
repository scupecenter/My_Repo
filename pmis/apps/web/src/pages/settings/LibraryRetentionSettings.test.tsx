import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { LibraryRetentionSettings } from './LibraryRetentionSettings';

describe('Settings, Library: retention rule per document type', () => {
  it('lists each document type with no rule by default, and the files past the rule read only', async () => {
    server.use(
      http.get(`${API_BASE}/settings/library-retention`, () => HttpResponse.json({ can_edit: true, items: [
        { doc_type_id: '00000000-0000-4000-8000-0000000000a1', code: 'NOC', name_en: 'No objection', name_ar: null, is_active: true, retain_months: null, basis: 'uploaded', version: 1 }] })),
      http.get(`${API_BASE}/library/disposal-due`, () => HttpResponse.json({ total: 0, items: [] })),
    );
    await signIn('pm');
    renderApp(<LibraryRetentionSettings />, { route: '/' });
    expect(await screen.findByTestId('lret-row-NOC')).toBeInTheDocument();
    expect(screen.getByTestId('lret-months-NOC')).toHaveValue(null);
    expect(screen.getByTestId('lret-save')).toBeDisabled();
    expect(await screen.findByTestId('lret-due-none')).toBeInTheDocument();
  });
});
