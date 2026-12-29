import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Contract 0.15.98: Settings > Registers > Recycle bin. */
const page = (opts: { locale?: 'en' | 'ar' } = {}) =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/recycle', ...opts });

describe('Settings, Recycle bin', () => {
  it('lists the voided records, filters, shows a blocked one without a button and restores one with a reason', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-recycle-bin')).toBeInTheDocument();
    const a1 = '00000000-0000-4000-8000-0000000000a1', a2 = '00000000-0000-4000-8000-0000000000a2';
    expect(await screen.findByTestId(`rb-row-${a1}`)).toHaveTextContent('Entered on the wrong site');
    expect(screen.getByTestId(`rb-blocked-${a2}`)).toHaveTextContent('The site already has another record');
    expect(screen.queryByTestId(`rb-restore-${a2}`)).toBeNull();
    fireEvent.change(screen.getByTestId('rb-register'), { target: { value: 'gecol' } });
    expect(screen.queryByTestId(`rb-row-${a1}`)).toBeNull();
    fireEvent.change(screen.getByTestId('rb-register'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId(`rb-restore-${a1}`));
    expect(await screen.findByTestId('rb-restore-dialog')).toBeInTheDocument();
  });

  it('lists the withdrawn document files, read only, under the records', async () => {
    await signIn('pm');
    page();
    const row = await screen.findByTestId('rb-doc-00000000-0000-4000-8000-0000000000d1');
    expect(row).toHaveTextContent('site-survey-v2.pdf');
    expect(row).toHaveTextContent('TR101');
    fireEvent.click(screen.getByTestId('rb-doc-restore-00000000-0000-4000-8000-0000000000d1'));
    expect(await screen.findByTestId('rb-doc-restore-dialog')).toBeInTheDocument();
  });

  it('lists the merged-away sites read only, with a link to the kept site and no restore', async () => {
    await signIn('pm');
    page();
    const row = await screen.findByTestId('rb-site-00000000-0000-4000-8000-0000000000e1');
    expect(row).toHaveTextContent('TR199');
    expect(screen.getByTestId('rb-site-kept-00000000-0000-4000-8000-0000000000e1')).toHaveAttribute('href', '/sites/00000000-0000-4000-8000-0000000000e2');
    expect(row.querySelector('button')).toBeNull();
  });

  it('lists the recently removed items with counts and links, read only', async () => {
    await signIn('pm');
    page();
    const row = await screen.findByTestId('rb-removed-user-00000000-0000-4000-8000-0000000000f1');
    expect(row).toHaveTextContent('Removed Person');
    expect(row.querySelector('a')).toHaveAttribute('href', '/admin/users/00000000-0000-4000-8000-0000000000f1');
    expect(screen.getByTestId('rb-removed-counts')).toHaveTextContent('Users: 1');
    expect(screen.getByTestId('rb-removed-matrix_cell-00000000-0000-4000-8000-0000000000f2')).toHaveTextContent('Duplicate row');
    expect(row.querySelector('button')).toBeNull();
  });

  it('is in Arabic too', async () => {
    await signIn('pm');
    page({ locale: 'ar' });
    expect(await screen.findByTestId('page-recycle-bin')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('settings-section-registers-recycle')).toHaveTextContent(ar.settings.section_registers_recycle));
  });
});
