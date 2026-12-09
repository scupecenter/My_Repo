import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** G9 (migration 4218): the analysis group AN can be ticked per scope in Settings > Team / scope match. */
describe('team / scope match, analysis group (4218)', () => {
  it('shows an AN group column with a checkbox on every scope, including STA and ST', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/team-scope' });
    expect(await screen.findByTestId('tsm-grid')).toBeInTheDocument();
    expect(screen.getByTestId('tsm-group-col-AN')).toBeInTheDocument();
    for (const s of ['STA', 'ST']) expect(screen.getByTestId(`tsm-group-${s}-AN`)).not.toBeChecked();
  });
});
