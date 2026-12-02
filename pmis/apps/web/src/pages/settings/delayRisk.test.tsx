import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** N-137 (contract 0.15.1700): the delay risk setting is off until saved, validates the form, and saves with a reason. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });

describe('delay risk settings', () => {
  it('starts off with the default weights and saves the switch with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('delay-risk-weight-milestone_open_tasks')).toHaveValue('35');
    expect(screen.getByTestId('delay-risk-enabled')).not.toBeChecked();
    expect(screen.getByTestId('delay-risk-save')).toBeDisabled();
    await u.click(screen.getByTestId('delay-risk-enabled'));
    await u.click(screen.getByTestId('delay-risk-save'));
    await u.type(await screen.findByTestId('delay-risk-dialog-reason'), 'Switch the delay risk on');
    await u.click(screen.getByTestId('delay-risk-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('delay-risk-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('delay-risk-enabled')).toBeChecked();
  }, 30_000);

  it('refuses a weight above 100 and an amber limit at or above red, with no save', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const w = await screen.findByTestId('delay-risk-weight-repeated_snags');
    await u.clear(w);
    await u.type(w, '150');
    expect(await screen.findByTestId('delay-risk-error-repeated_snags')).toBeInTheDocument();
    expect(screen.getByTestId('delay-risk-save')).toBeDisabled();
    await u.clear(w);
    await u.type(w, '20');
    expect(screen.queryByTestId('delay-risk-error-repeated_snags')).toBeNull();
    const a = screen.getByTestId('delay-risk-amber');
    await u.clear(a);
    await u.type(a, '70');
    expect(await screen.findByTestId('delay-risk-error-band')).toBeInTheDocument();
    expect(screen.getByTestId('delay-risk-save')).toBeDisabled();
  }, 30_000);
});
