import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Registers, Shared templates (WH-26): copy a shared template to mine, share one of mine, rename and hide a shared one, each write with a reason. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/shared-tpl' });

const setup = async () => {
  await signIn('pm');
  const sec = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { body: { sections: { shared_templates: { enabled: true } }, reason: 'Turn on' }, headers: { 'If-Match': String(sec.version) } });
  await api.post('/record-templates/shared', { body: { register_key: 'procurement', name: 'Std PR', record_type: 'pr', data: { note: 'x' }, reason: 'Standard request' } });
  await api.post('/record-templates', { body: { register_key: 'procurement', name: 'Mine PR', record_type: 'pr', data: { note: 'y' } } });
};

describe('Settings, shared templates', () => {
  it('lists shared and my templates for the picked register and copies a shared one to mine', async () => {
    const u = userEvent.setup();
    await setup();
    page();
    await u.click(await screen.findByTestId('st-reg-procurement'));
    expect(await screen.findByTestId('st-shared-Std PR')).toHaveTextContent('Std PR (pr)');
    expect(screen.getByTestId('st-mine-Mine PR')).toHaveTextContent('Mine PR (pr)');
    await u.click(screen.getByTestId('st-copy-Std PR'));
    await waitFor(() => expect(screen.getByTestId('st-mine-Std PR')).toBeTruthy());
  });

  it('shares one of my templates with a reason', async () => {
    const u = userEvent.setup();
    await setup();
    page();
    await u.click(await screen.findByTestId('st-reg-procurement'));
    await u.click(await screen.findByTestId('st-share-Mine PR'));
    await u.type(await screen.findByTestId('st-share-dialog-reason'), 'Useful for everyone');
    await u.click(screen.getByTestId('st-share-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('st-shared-Mine PR')).toBeTruthy());
  });

  it('renames and hides a shared template, each with a reason', async () => {
    const u = userEvent.setup();
    await setup();
    page();
    await u.click(await screen.findByTestId('st-reg-procurement'));
    await u.click(await screen.findByTestId('st-rename-Std PR'));
    const name = await screen.findByTestId('st-rename-name');
    await u.clear(name);
    await u.type(name, 'Std PR v2');
    await u.type(screen.getByTestId('st-rename-dialog-reason'), 'Clearer name');
    await u.click(screen.getByTestId('st-rename-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('st-shared-Std PR v2')).toBeTruthy());
    await u.click(screen.getByTestId('st-hide-Std PR v2'));
    await u.type(await screen.findByTestId('st-hide-dialog-reason'), 'Not needed');
    await u.click(screen.getByTestId('st-hide-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('st-shared-empty')).toBeTruthy());
  });
});
