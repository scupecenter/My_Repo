import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { DataQualityScreen } from './DataQuality';

/** ML-05: the alert links to /admin/settings/data/quality?check=<check>; the report opens on that check. */
describe('Data quality report opened from an alert (ML-05)', () => {
  beforeEach(async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/settings/data-quality`, () => HttpResponse.json({ enabled: true, checks: ['orphan_ids'], required_site_fields: [], max_rows: 100, updated_at: null, updated_by: null, version: 1, can_edit: true })),
      http.get(`${API_BASE}/reports/data-quality`, () => HttpResponse.json({ enabled: true, max_rows: 100, checks: [] })),
    );
  });
  it('preselects the check named in the link', async () => {
    renderApp(<DataQualityScreen />, { route: '/admin/settings/data/quality?check=orphan_ids' });
    const sel = (await screen.findByTestId('dq-check')) as HTMLSelectElement;
    expect(sel.value).toBe('orphan_ids');
  });
  it('ignores an unknown check', async () => {
    renderApp(<DataQualityScreen />, { route: '/admin/settings/data/quality?check=nope' });
    const sel = (await screen.findByTestId('dq-check')) as HTMLSelectElement;
    expect(sel.value).toBe('');
  });
});
