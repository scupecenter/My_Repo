import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Approval levels (FR-7 phase 1, 0.15.1172): one read-only view of the two fixed levels and the matrix rules in use. */
describe('Approval levels', () => {
  it('shows the two levels and the rule counts of the tasks and each register, read only', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/levels' });
    expect(await screen.findByTestId('page-approval-levels')).toBeInTheDocument();
    expect(screen.getByTestId('levels-level-1')).toHaveTextContent('Data Entry');
    expect(screen.getByTestId('levels-level-2')).toHaveTextContent('Reviewer and Approver');
    expect(screen.getByTestId('levels-approve-task')).toHaveTextContent('All members: 1');
    expect(screen.getByTestId('levels-row-reg-procurement')).toHaveTextContent('Procurement');
    expect(screen.getByTestId('levels-approve-reg-procurement')).toHaveTextContent('All members: 1');
    expect(screen.getByTestId('page-approval-levels').querySelectorAll('input, select, textarea, button')).toHaveLength(0);
    expect(screen.getByTestId('levels-matrix-link')).toHaveAttribute('href', '/admin/matrix');
  });
});
