import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ExportSchedulesScreen } from './settings/ExportSchedules';
import { ContractorsReports } from './ContractorsReports';
import { CompanyScoreRanking } from './CompanyScoreRanking';

/** Reports/exports audit: every read shows its loading and error state instead of a blank or misleading section. */
describe('reports and exports screens: states', () => {
  it('the unattended-export switch shows an error state (not "off" with hidden controls) when its read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/exports/unattended`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<ExportSchedulesScreen />);
    await screen.findByTestId('es-switch-state-error');
  });

  it('the team/scope mismatch section shows an error state (not a blank card) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/reports/team-scope-mismatch`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<ContractorsReports section="mismatch" />);
    await screen.findByTestId('cr-mismatch-loading-error');
  });

  it('the contractors completeness section shows an error state (not a blank card) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/reports/contractors-completeness`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<ContractorsReports section="complete" />);
    await screen.findByTestId('cr-completeness-loading-error');
  });

  it('the company score ranking shows an error state (not a blank card) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/reports/company-score`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<CompanyScoreRanking />);
    await screen.findByTestId('cr-score-loading-error');
  });
});
