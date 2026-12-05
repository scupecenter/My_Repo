import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Gap 30: the end events check on Settings > SLA rules: all four events listed, and a broken one is called out. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/sla' });
const API = '/api/v1';

describe('SLA end events check', () => {
  it('lists the four end events and says they all resolve', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('sla-end-health')).toHaveTextContent('Every end event still resolves');
    for (const ref of ['gecol.installation_finish', 'hlc.installation_date', 'hlc.in_service_date', 'task.layout_submitted_date']) {
      expect(screen.getByTestId(`sla-end-state-${ref}`)).toHaveTextContent('OK');
    }
  }, 30_000);

  it('calls out an end event whose field is gone', async () => {
    server.use(http.get(`*${API}/settings/sla-end-events`, () => HttpResponse.json({ items: [
      { ref: 'hlc.installation_date', register: 'hlc', field: 'installation_date', state: 'field_missing', rules: 2, rule_set_rows: 3 },
    ] })));
    await signIn('pm');
    page();
    expect(await screen.findByTestId('sla-end-state-hlc.installation_date')).toHaveTextContent('Field is gone');
    expect(screen.getByTestId('sla-end-health')).toHaveTextContent('1 end event(s) no longer resolve');
  }, 30_000);
});
