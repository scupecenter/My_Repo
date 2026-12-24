import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { PmoRegisterTemplates } from './PmoRegisterTemplates';

/**
 * C3-8 (0.15.10423): the admin screen lists the shipped risks template as the default, creates a custom template
 * with two starter rows, and makes it the new default. A shipped template cannot be hidden.
 */
const page = () => renderApp(<Routes><Route path="/admin/settings/registers/pmo-templates" element={<PmoRegisterTemplates />} /></Routes>, { route: '/admin/settings/registers/pmo-templates' });

describe('pmo register templates admin', () => {
  it('creates a custom template and sets it as the default', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    const row = await screen.findByTestId('pmo-template-row-c38a0000-0000-4000-8000-000000000001');
    expect(within(row).getByTestId('pmo-template-default-c38a0000-0000-4000-8000-000000000001')).toBeInTheDocument();
    expect(within(row).queryByTestId('pmo-template-archive-c38a0000-0000-4000-8000-000000000001')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('pmo-templates-add'));
    const form = await screen.findByTestId('pmo-template-form');
    await u.type(within(form).getByTestId('pmo-template-name-en'), 'Weekly risk review');
    await u.type(await within(form).findByTestId('pmo-template-cell-0-risk_id'), 'RISK-W01');
    await u.type(within(form).getByTestId('pmo-template-cell-0-risk_statement'), 'Weekly review of the open risks');
    await u.type(within(form).getByTestId('pmo-template-cell-0-probability'), '2');
    await u.type(within(form).getByTestId('pmo-template-cell-0-impact'), '3');
    await u.click(within(form).getByTestId('pmo-template-row-add'));
    await u.type(within(form).getByTestId('pmo-template-cell-1-risk_id'), 'RISK-W02');
    await u.type(within(form).getByTestId('pmo-template-cell-1-risk_statement'), 'Follow up the mitigation actions');
    await u.type(within(form).getByTestId('pmo-template-reason'), 'weekly review template');
    await u.click(within(form).getByTestId('pmo-template-form-save'));
    await waitFor(() => expect(screen.getByText('Weekly risk review')).toBeInTheDocument());
    const created = screen.getByText('Weekly risk review').closest('tr')!;
    const id = created.getAttribute('data-testid')!.replace('pmo-template-row-', '');
    await u.click(screen.getByTestId(`pmo-template-default-btn-${id}`));
    const confirm = await screen.findByTestId('pmo-template-confirm');
    await u.type(within(confirm).getByTestId('pmo-template-confirm-reason'), 'make it the default');
    await u.click(within(confirm).getByTestId('pmo-template-confirm-submit'));
    await waitFor(() => expect(within(created).getByTestId(`pmo-template-default-${id}`)).toBeInTheDocument());
    expect(within(row).queryByTestId('pmo-template-default-c38a0000-0000-4000-8000-000000000001')).not.toBeInTheDocument();
  });
});

describe('content library settings', () => {
  it('starts off with every kind shown and can be activated', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    const enabled = await screen.findByTestId('content-library-enabled');
    expect(enabled).not.toBeChecked();
    expect(screen.getByTestId('content-library-kind-prompt')).toBeChecked();
    expect(screen.getByTestId('content-library-kind-mistake')).toBeChecked();
    expect(screen.getByTestId('content-library-save')).toBeDisabled();
    await u.click(enabled);
    await u.click(screen.getByTestId('content-library-save'));
    await u.type(await screen.findByTestId('content-library-dialog-reason'), 'activate the content library');
    await u.click(screen.getByTestId('content-library-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('content-library-enabled')).toBeChecked());
    await waitFor(() => expect(screen.getByTestId('content-library-save')).toBeDisabled());
  });
});
