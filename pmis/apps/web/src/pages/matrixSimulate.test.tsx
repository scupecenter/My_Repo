import userEvent from '@testing-library/user-event';
import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Contract 0.15.100: Settings > Workflow > Who approves?, read only. */
const page = (opts: { locale?: 'en' | 'ar' } = {}) =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/simulate', ...opts });

describe('Settings, Who approves?', () => {
  it('shows holders and the admin-path fallback for a chosen register and writes nothing', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-matrix-simulate')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('ms-site-search'), { target: { value: 'S' } });
    await userEvent.click(screen.getByTestId('ms-site'));
    await userEvent.click((await screen.findAllByRole('option'))[0]!);
    await userEvent.click(screen.getByTestId('ms-kind'));
    await userEvent.click(await screen.findByTestId('ms-kind-opt-register'));
    await userEvent.click(screen.getByTestId('ms-code'));
    await userEvent.click((await screen.findAllByRole('option'))[0]!);
    expect(await screen.findByTestId('ms-holders-L1')).toHaveTextContent('Sara Ali');
    expect(screen.getByTestId('ms-nobody-L2')).toBeInTheDocument();
    expect(screen.getByTestId('ms-fallback-L2')).toHaveTextContent('system_admin');
    expect(screen.getByTestId('ms-open-coverage')).toHaveAttribute('href', '/admin/settings/workflow/coverage');
    expect(screen.getByTestId('page-matrix-simulate').querySelectorAll('button')).toHaveLength(0);
  });

  it('is in Arabic too', async () => {
    await signIn('pm');
    page({ locale: 'ar' });
    expect(await screen.findByTestId('settings-section-workflow-simulate')).toHaveTextContent(ar.settings.section_workflow_simulate);
  });
});
