import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './RegisterColumns';

/** DAY1-50 phase 1 (contract 0.15.1876): the delete dialog of a register column shows what depends on the column before the reason is typed. */
describe('register column delete dependency report', () => {
  it('lists the dependents of the column in the delete dialog', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    server.use(
      http.get(`${API_BASE}/registers/grid_power/fields/request_date/impact`, () =>
        HttpResponse.json({
          code: 'request_date',
          is_system: false,
          system_reason: null,
          usage: { records_with_value: 3, records_missing_value: 0, records_current: 3 },
          required_missing: null,
          delete_mode: 'deactivate',
          conversion: null,
          dependencies: {
            computed_columns: ['lead_days'],
            derive_rules: ['grid_power_procurement_pr_no'],
            link_triggers: ['pr_no -> survey_date'],
            in_template: true,
          },
        }),
      ),
    );
    renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=grid_power' });
    await u.click(await screen.findByTestId('regcols-delete-request_date'));
    expect(await screen.findByTestId('column-delete-deps')).toBeInTheDocument();
    expect(screen.getByTestId('column-delete-dep-computed')).toHaveTextContent('lead_days');
    expect(screen.getByTestId('column-delete-dep-derive')).toHaveTextContent('grid_power_procurement_pr_no');
    expect(screen.getByTestId('column-delete-dep-triggers')).toHaveTextContent('pr_no -> survey_date');
    expect(screen.getByTestId('column-delete-dep-template')).toBeInTheDocument();
  });
});
