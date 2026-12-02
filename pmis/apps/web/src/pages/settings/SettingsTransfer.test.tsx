import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Data, Export / import (0.15.2783, item 24): export downloads the bundle, import previews the diff, then confirm + reason applies it. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/transfer' });

const bundle = {
  kind: 'pmis-settings-bundle',
  version: 1,
  exported_at: '2026-12-03T00:00:00Z',
  settings: [
    { key: 'dashboard.snapshot_weekday', value: 1 }, // unchanged in the mock store
    { key: 'tasks.idle_alert', value: { enabled: true, days: 3 } }, // changed
    { key: 'brand.new_setting', value: { on: false } }, // added
    { key: 'security.locks', value: { after_failures: 9 } }, // excluded, value never shown
  ],
};

function upload(file = new File([JSON.stringify(bundle)], 'bundle.json', { type: 'application/json' })) {
  return userEvent.upload(screen.getByTestId('tr-file'), file);
}

afterEach(() => {
  delete (URL as unknown as Record<string, unknown>).createObjectURL;
  delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
});

describe('Settings, transfer', () => {
  it('exports the bundle as a file', async () => {
    const u = userEvent.setup();
    const created = vi.fn(() => 'blob:settings');
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('tr-export'));
    expect(created).toHaveBeenCalled();
  });

  it('previews the per-key diff, the excluded key without its value', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await upload();
    await u.click(screen.getByTestId('tr-preview'));
    expect(await screen.findByTestId('tr-status-tasks.idle_alert')).toHaveTextContent('Changed');
    expect(screen.queryByTestId('tr-status-dashboard.snapshot_weekday')).not.toBeInTheDocument(); // unchanged rows are not listed
    expect(screen.getByTestId('tr-status-brand.new_setting')).toHaveTextContent('Added');
    expect(screen.getByTestId('tr-status-security.locks')).toHaveTextContent('Excluded');
    expect(screen.getByTestId('tr-row-security.locks')).not.toHaveTextContent('after_failures');
    expect(screen.getByTestId('tr-import')).toBeDisabled(); // no confirm yet
  });

  it('imports after the confirm and the reason, audited', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await upload();
    await u.click(screen.getByTestId('tr-preview'));
    await u.click(await screen.findByTestId('tr-confirm'));
    expect(screen.getByTestId('tr-import')).toBeEnabled();
    await u.click(screen.getByTestId('tr-import'));
    await u.type(await screen.findByTestId('tr-dialog-reason'), 'Move test settings to production');
    await u.click(screen.getByTestId('tr-dialog-submit'));
    expect(await screen.findByTestId('tr-counts')).toHaveTextContent('1 changed');
  });

  it('a non-bundle file is refused with a field error', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await upload(new File([JSON.stringify({ hello: 1 })], 'x.json', { type: 'application/json' }));
    await u.click(screen.getByTestId('tr-preview'));
    expect(await screen.findByTestId('tr-preview-error')).toBeInTheDocument();
  });
});
