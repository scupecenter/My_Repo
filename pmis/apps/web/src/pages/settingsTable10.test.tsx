import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { resetCompanies } from '@/mocks/handlers.companies';
import { renderApp, signIn } from '@/test/utils';
import { CompaniesOnboarding } from './CompaniesOnboarding';
import { ContractorsReports } from './ContractorsReports';
import { SettingsRoutes } from './settings/Settings';

/** FR-12 slice 2 batch 10: the table kit grows group header rows and dynamic columns (notification matrix); more screens on the shared table. */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Shared table, batch 10', () => {
  it('shows the notification policy matrix as grouped table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/alerts/policy');
    const row = await screen.findByTestId('np-row-task_submitted_review');
    expect(row).toHaveAttribute('role', 'row');
    expect(row).toHaveAttribute('data-locked', 'false');
    expect(screen.getByTestId('npm-body')).toContainElement(row);
    expect(screen.getByTestId('npm-group-approvals')).toBeInTheDocument();
  });

  it('lists the company score ranking as table rows', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports />} /></Routes>, { route: '/reports/contractors' });
    const row = await screen.findByTestId('rank-Delta Build');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('rank-body')).toContainElement(row);
  });

  it('lists the onboarding companies as table rows with the pick column', async () => {
    await signIn('pm');
    resetCompanies();
    renderApp(<CompaniesOnboarding />);
    const row = await screen.findByTestId('company-row-5b0c1d4e-0000-4000-8000-000000000001');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('companies-body')).toContainElement(row);
    expect(screen.getByTestId('companies-search')).toBeInTheDocument();
    expect(screen.getByTestId('company-pick-5b0c1d4e-0000-4000-8000-000000000001')).toBeInTheDocument();
  });

  it('lists the scope mismatch rows on the shared table', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports section="mismatch" />} /></Routes>, { route: '/reports/contractors' });
    const row = await screen.findByTestId('cr-mismatch-TRP-0012');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('cr-mismatch-table-body')).toContainElement(row);
  });
});
