import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Contract 0.15.84: Settings > Data > Grid power / Optical fiber counts, read only. */
const page = (opts: { locale?: 'en' | 'ar' } = {}) =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/counts', ...opts });

describe('Settings, Grid power / Optical fiber counts', () => {
  it('shows the counts of the Grid power, Optical fiber and Procurement records and has no button that changes data', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-grid-power-optical-fiber-counts')).toBeInTheDocument();
    expect(await screen.findByTestId('settings-section-data-counts')).toHaveTextContent('Grid power / Optical fiber counts');
    expect(await screen.findByTestId('ghc-grid-power-total')).toHaveTextContent('5');
    expect(screen.getByTestId('ghc-grid-power-pr')).toHaveTextContent('3');
    expect(screen.getByTestId('ghc-optical-fiber-linked')).toHaveTextContent('2');
    expect(screen.getByTestId('ghc-optical-fiber-notlinked')).toHaveTextContent('2');
    expect(screen.getByTestId('ghc-sites-grid-power')).toHaveTextContent('5');
    expect(within(screen.getByTestId('ghc-procurement')).getByText('OPTICAL_FIBER')).toBeInTheDocument();
    expect(within(screen.getByTestId('page-grid-power-optical-fiber-counts')).queryAllByRole('button')).toHaveLength(0);
  });

  it('is in Arabic too', async () => {
    await signIn('pm');
    page({ locale: 'ar' });
    expect(await screen.findByTestId('ghc-grid-power-total')).toBeInTheDocument();
    expect(await screen.findByTestId('settings-section-data-counts')).toHaveTextContent(ar.settings.section_data_counts);
  });
});
