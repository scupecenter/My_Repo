import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Unified Document & Template Engine (12703): Settings > Data > Document engine edits the complete switches. */
const T = 30_000;
const open = () => renderApp(
  <Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
  { route: '/admin/settings/data/document-engine' },
);

describe('Document engine settings (Settings > Data)', () => {
  it('starts at the defaults and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('document-engine-set-enabled')).toBeChecked();
    expect(screen.getByTestId('document-engine-set-import_enabled')).toBeChecked();
    expect(screen.getByTestId('document-engine-set-max_preview_rows')).toHaveValue(200);
    expect(screen.getByTestId('document-engine-settings-save')).toBeDisabled();
    await u.click(screen.getByTestId('document-engine-set-notify_on_done'));
    await u.click(screen.getByTestId('document-engine-settings-save'));
    await u.type(await screen.findByTestId('document-engine-settings-dialog-reason'), 'Quieter exports');
    await u.click(screen.getByTestId('document-engine-settings-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('document-engine-set-notify_on_done')).not.toBeChecked());
    const reg = await api.get<{ items: { key: string; current_value: { notify_on_done: boolean }; value_version: number }[] }>('/settings/registry');
    const item = reg.items.find((i) => i.key === 'document_engine')!;
    expect(item.current_value.notify_on_done).toBe(false);
    expect(item.value_version).toBeGreaterThan(0);
  }, T);
});
