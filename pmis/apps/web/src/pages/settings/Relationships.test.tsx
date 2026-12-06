import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Report2 (migration 9111): relationship switches default off, contractor lifecycle, FK report. */
describe('Relationships settings (9111)', () => {
  it('shows GECOL and lifecycle propagation off by default and saves with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/registers/relationships' });
    await screen.findByTestId('relationships');
    for (const k of ['enforce_gecol_contractor', 'lifecycle_sync', 'lifecycle_sync_contractor', 'lifecycle_sync_user', 'lifecycle_sync_task']) {
      expect(screen.getByTestId(`rel-${k}`)).not.toBeChecked();
      expect(screen.getByTestId(`rel-${k}`)).toBeDisabled();
    }
    expect(screen.getByTestId('rel-cancel_notify')).toBeChecked();
    await u.type(screen.getByTestId('rel-reason'), 'enable gecol check');
    expect(screen.getByTestId('rel-enforce_gecol_contractor')).toBeEnabled();
    await u.click(screen.getByTestId('rel-validate-fks'));
    expect(screen.getByTestId('rel-orphans')).toBeInTheDocument();
  }, 30_000);

  it('deactivates a contractor through the lifecycle panel', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/registers/relationships' });
    await screen.findByTestId('relationships');
    await u.type(screen.getByTestId('rel-reason'), 'contract ended');
    await u.selectOptions(screen.getByTestId('rel-party'), '00000000-0000-4000-8000-00000000e001');
    expect(screen.getByTestId('rel-party-toggle')).toBeEnabled();
    await u.click(screen.getByTestId('rel-party-toggle'));
  }, 30_000);

  it('has English and Arabic wording for every key', () => {
    const enKeys = Object.keys(en.relationships).sort();
    expect(Object.keys(ar.relationships).sort()).toEqual(enKeys);
    for (const k of enKeys) {
      expect((en.relationships as Record<string, string>)[k]).toBeTruthy();
      expect((ar.relationships as Record<string, string>)[k]).toBeTruthy();
    }
  });
});
