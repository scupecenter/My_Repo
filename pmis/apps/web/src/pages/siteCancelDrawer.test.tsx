import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { recId } from '@/mocks/registersData';
import { server } from '@/mocks/server';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { RegisterRecordPage } from './Register';

// SC-1: a Cancellation Change Control shows the open work of its site (display only); another change type shows nothing.
const open = async (changeType: string, locale: 'en' | 'ar') => {
  await signIn('pm');
  const url = `${API_BASE}/registers/change_control/records/${recId(1)}`;
  const base = await (await fetch(`${API_BASE}/registers/procurement/records/${recId(1)}`, { credentials: 'include' })).json() as Record<string, unknown>;
  server.use(http.get(url, () => HttpResponse.json({ ...base, register_key: 'change_control', site_id: siteIdOf(2), state: 'entry', data: { change_type: changeType } })));
  renderApp(<Routes><Route path="/registers/:key/records/:id" element={<RegisterRecordPage />} /></Routes>, { route: `/registers/change_control/records/${recId(1)}`, locale });
};

describe('Cancellation approval warning (SC-1)', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: open work is shown for a Cancellation`, async () => {
      await open('Cancellation', locale);
      expect(await screen.findByTestId('cancel-impact', {}, { timeout: 10_000 })).toBeInTheDocument();
      expect(screen.getByTestId('cancel-impact-tasks')).toHaveTextContent('4');
    }, 30_000);
  }
  it('no warning for another change type', async () => {
    await open('Scope', 'en');
    await new Promise((r) => setTimeout(r, 1500));
    expect(screen.queryByTestId('cancel-impact')).toBeNull();
  }, 30_000);
});
