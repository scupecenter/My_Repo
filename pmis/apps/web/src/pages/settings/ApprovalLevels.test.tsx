import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
    expect(screen.getByTestId('levels-table').querySelectorAll('input, select, textarea, button')).toHaveLength(0);
    expect(screen.getByTestId('levels-matrix-link')).toHaveAttribute('href', '/admin/matrix');
  });

  it('turns the resolver switch on and off with a reason, and restores it', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/levels' });
    expect(await screen.findByTestId('levels-resolver-state')).toHaveTextContent('Off');
    const btn = screen.getByTestId('levels-resolver-toggle');
    expect(btn).toBeDisabled();
    await userEvent.type(screen.getByTestId('levels-resolver-reason'), 'parity check');
    await userEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('levels-resolver-state')).toHaveTextContent('On'));
    await userEvent.type(screen.getByTestId('levels-resolver-reason'), 'back to direct');
    await userEvent.click(screen.getByTestId('levels-resolver-toggle'));
    await waitFor(() => expect(screen.getByTestId('levels-resolver-state')).toHaveTextContent('Off'));
  });

  it('shows who can act for a record id and links to the delegation screen', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/levels' });
    expect(await screen.findByTestId('levels-who')).toBeInTheDocument();
    expect(screen.getByTestId('levels-who-go')).toBeDisabled();
    await userEvent.type(screen.getByTestId('levels-who-ref'), '00000000-0000-4000-8000-000000000001');
    await userEvent.click(screen.getByTestId('levels-who-go'));
    expect(await screen.findByTestId('levels-who-rule')).toHaveTextContent('Any one');
    expect(screen.getByTestId('levels-delegation-link')).toHaveAttribute('href', '/admin/delegation');
    expect(screen.getByTestId('levels-rule-editor')).toBeInTheDocument();
  });
});
