import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { FinalCheckPanel } from './FinalCheckPanel';

describe('FinalCheckPanel', () => {
  it('counts broken links and the links that can be switched on', async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/registers/links/health`, () => HttpResponse.json({ items: [
        { register_key: 'a', field_code: 'x_id', target_register: 'b', rows: 3, with_value: 3, orphan_rows: 1, empty_rows: 0, orphans: [], empties: [] },
        { register_key: 'c', field_code: 'y_id', target_register: 'b', rows: 2, with_value: 2, orphan_rows: 0, empty_rows: 0, orphans: [], empties: [] }] })),
      http.get(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ version: 1, links: [
        { from_register: 'a', field: 'x_id', enforce: true, enabled: true }, { from_register: 'c', field: 'y_id', enforce: false, enabled: true }] })),
    );
    renderApp(<FinalCheckPanel />);
    expect(await screen.findByTestId('final-check-orphans')).toHaveAttribute('data-n', '1');
    expect(screen.getByTestId('final-check-on_broken')).toHaveAttribute('data-n', '1');
    expect(screen.getByTestId('final-check-ready')).toHaveAttribute('data-n', '1');
  });
});
