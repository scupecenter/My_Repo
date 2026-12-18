import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { DashboardSettings } from './settings/DashboardSettings';

describe('Settings > Dashboard: default card width and headings (DB-R)', () => {
  it('toggles a card to half width, shows its arrows and takes a heading', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    const w = await screen.findByTestId('dsettings-width-pmo-ops_approvals');
    expect(w).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('dsettings-left-pmo-ops_approvals')).toBeNull();
    await userEvent.click(w);
    expect(screen.getByTestId('dsettings-width-pmo-ops_approvals')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('dsettings-left-pmo-ops_approvals')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('dsettings-section-pmo-ops_approvals'), 'Field');
    expect(screen.getByTestId('dsettings-section-pmo-ops_approvals')).toHaveValue('Field');
    await userEvent.click(screen.getByTestId('dsettings-width-pmo-ops_approvals'));
    expect(screen.queryByTestId('dsettings-left-pmo-ops_approvals')).toBeNull();
  }, 30_000);
});
