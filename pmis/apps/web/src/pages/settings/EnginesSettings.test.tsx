import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Engine unification G (contract 0.15.10900): Settings > Data > Engines edits the import/export/template switches. */
const T = 30_000;
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/engines' });

describe('Engines settings (Settings > Data)', () => {
  it('starts at the migrated defaults and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('engines-settings-import-enabled')).toBeChecked();
    expect(screen.getByTestId('engines-settings-import-paste_max_rows')).toHaveValue(5000);
    expect(screen.getByTestId('engines-settings-export-retention_days')).toHaveValue(7);
    expect(screen.getByTestId('engines-settings-templates-sanitize_html')).toBeChecked();
    expect(screen.getByTestId('engines-settings-save')).toBeDisabled();
    await u.click(screen.getByTestId('engines-settings-export-notify_on_done'));
    await u.click(screen.getByTestId('engines-settings-save'));
    await u.type(await screen.findByTestId('engines-settings-dialog-reason'), 'Quieter exports');
    await u.click(screen.getByTestId('engines-settings-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('engines-settings-export-notify_on_done')).not.toBeChecked());
    const cfg = await api.get<{ export: { notify_on_done: boolean }; version: number }>('/engines/settings');
    expect(cfg.export.notify_on_done).toBe(false);
    expect(cfg.version).toBeGreaterThan(0);
  }, T);
});
