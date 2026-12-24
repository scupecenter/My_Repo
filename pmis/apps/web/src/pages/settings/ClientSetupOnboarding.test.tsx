import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SETTINGS_TABS, SettingsRoutes } from './Settings';

/** Settings, Client Setup (contract 0.15.10870): the first tab, the migration / import preview and the commercial checklist. */
const page = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings, Client Setup labels', () => {
  it('is the first tab, with all six sections, and is labelled in English and Arabic', () => {
    expect(SETTINGS_TABS[0].key).toBe('client-setup');
    expect(SETTINGS_TABS[0].sections.map((s) => s.key)).toEqual(['branding', 'trial', 'import', 'checklist', 'day0', 'footer']);
    expect(en.settings['tab_client-setup']).toBe('Client Setup');
    expect(ar.settings['tab_client-setup']).toBe('إعداد العميل');
    for (const key of ['index_client-setup', 'section_client-setup_branding', 'section_client-setup_trial', 'section_client-setup_import', 'section_client-setup_checklist', 'section_client-setup_day0'] as const) {
      expect(en.settings[key]).toBeTruthy();
      expect(ar.settings[key]).toBeTruthy();
    }
    expect(Object.keys(en.clientSetup).sort()).toEqual(Object.keys(ar.clientSetup).sort());
  });
});

describe('Settings, Client Setup, commercial checklist', () => {
  it('lists the default steps with progress and saves a step through the reason dialog', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page('/admin/settings/client-setup/checklist');
    expect(await screen.findByTestId('settings-tab-client-setup')).toHaveTextContent('Client Setup');
    expect(await screen.findByTestId('client-setup-checklist-step-installation')).toHaveTextContent('Installation');
    expect(screen.getByTestId('client-setup-checklist-step-go_live')).toHaveTextContent('Go-live');
    expect(screen.getByTestId('client-setup-checklist-progress')).toHaveTextContent('of 9 steps done');
    await pickSelect(u, screen.getByTestId('client-setup-checklist-status-training'), 'done');
    await u.click(screen.getByTestId('client-setup-checklist-save-training'));
    await u.type(await screen.findByTestId('client-setup-checklist-step-dialog-training-reason'), 'Training delivered');
    await u.click(screen.getByTestId('client-setup-checklist-step-dialog-training-submit'));
    await waitFor(() => expect(screen.getByTestId('client-setup-checklist-progress')).toHaveTextContent('1 of 9 steps done'));
  });
});

describe('Settings, Client Setup, migration / import', () => {
  it('enables the feature, previews a CSV file with its counts, then applies it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page('/admin/settings/client-setup/import');
    expect(await screen.findByTestId('client-setup-import-disabled')).toBeInTheDocument();
    await u.click(screen.getByTestId('client-setup-import-enabled'));
    await u.click(screen.getByTestId('client-setup-import-settings-save'));
    await u.type(await screen.findByTestId('client-setup-import-settings-dialog-reason'), 'Onboard the client data');
    await u.click(screen.getByTestId('client-setup-import-settings-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('client-setup-import-disabled')).toBeNull());

    await u.type(screen.getByTestId('client-setup-import-source-name'), 'Previous system');
    const csv = 'site_code,name\nS1,Alpha\nS2,\n';
    await u.upload(screen.getByTestId('client-setup-import-file'), new File([csv], 'sites.csv', { type: 'text/csv' }));
    // the file columns are detected and matched to the fields of the same name
    await waitFor(() => expect(screen.getByTestId('client-setup-import-map-site_code')).toHaveValue('site_code'));
    expect(screen.getByTestId('client-setup-import-map-name')).toHaveValue('name');
    await u.click(screen.getByTestId('client-setup-import-preview'));
    await u.type(await screen.findByTestId('client-setup-import-preview-dialog-reason'), 'Check the client sites');
    await u.click(screen.getByTestId('client-setup-import-preview-dialog-submit'));
    const counts = await screen.findByTestId('client-setup-import-counts');
    expect(counts).toHaveTextContent('2 rows');
    expect(counts).toHaveTextContent('1 to create');
    expect(counts).toHaveTextContent('1 with errors');
    expect(screen.getByTestId('client-setup-import-row-2')).toHaveTextContent('name is required');

    await u.click(screen.getByTestId('client-setup-import-apply'));
    await u.type(await screen.findByTestId('client-setup-import-apply-dialog-reason'), 'Load the client sites');
    await u.click(screen.getByTestId('client-setup-import-apply-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('client-setup-import-run-status')).toHaveTextContent('Applied'));
    expect(screen.getByTestId('client-setup-import-undo')).toBeInTheDocument();
  });
});
