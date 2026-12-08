import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** P-18 (contract 0.15.9152): the settings lists screen. */
const T = 30_000;
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/scoped' });

describe('Settings lists (Settings > Data)', () => {
  it('adds a system value with a reason, edits it, and deletes it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('scoped-empty');
    await u.click(screen.getByTestId('scoped-add'));
    await u.type(await screen.findByTestId('scoped-key'), 'ui.density');
    await u.type(screen.getByTestId('scoped-value'), '"compact"');
    await u.type(screen.getByTestId('scoped-dialog-reason'), 'Default for all');
    await u.click(screen.getByTestId('scoped-dialog-submit'));
    const row = await screen.findByTestId('scoped-row-ui.density');
    expect(row).toHaveTextContent('compact');
    await u.click(screen.getByTestId('scoped-edit-ui.density'));
    const v = await screen.findByTestId('scoped-value');
    await u.clear(v);
    await u.type(v, 'not json');
    expect(await screen.findByTestId('scoped-value-invalid')).toBeInTheDocument();
    await u.clear(v);
    await u.type(v, '"roomy"');
    await u.type(screen.getByTestId('scoped-dialog-reason'), 'Changed default');
    await u.click(screen.getByTestId('scoped-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('scoped-row-ui.density')).toHaveTextContent('roomy'));
    await u.click(screen.getByTestId('scoped-delete-ui.density'));
    await u.type(await screen.findByTestId('scoped-drop-dialog-reason'), 'No longer needed');
    await u.click(screen.getByTestId('scoped-drop-dialog-submit'));
    await screen.findByTestId('scoped-empty');
  }, T);

  it('a project list asks for its owner first, and the global list is read only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('scoped-tab-project'));
    expect(screen.getByTestId('scoped-need-owner')).toBeInTheDocument();
    await u.type(screen.getByTestId('scoped-owner'), 'P-100');
    await screen.findByTestId('scoped-empty');
    await u.click(screen.getByTestId('scoped-tab-global'));
    await screen.findByTestId('scoped-global-note');
    await screen.findByTestId('scoped-table');
    expect(screen.queryByTestId('scoped-add')).not.toBeInTheDocument();
  }, T);

  it('shows the value that applies for a key and the layer it comes from', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('scoped-empty');
    await u.click(screen.getByTestId('scoped-add'));
    await u.type(await screen.findByTestId('scoped-key'), 'ui.eff_probe');
    await u.type(screen.getByTestId('scoped-value'), '"from-system"');
    await u.type(screen.getByTestId('scoped-dialog-reason'), 'Default for all');
    await u.click(screen.getByTestId('scoped-dialog-submit'));
    await screen.findByTestId('scoped-row-ui.eff_probe');
    await u.type(screen.getByTestId('scoped-eff-key'), 'ui.eff_probe');
    expect(await screen.findByTestId('scoped-eff-result')).toHaveTextContent('from-system');
    expect(screen.getByTestId('scoped-eff-layer')).toHaveTextContent(/System|النظام/);
    await u.clear(screen.getByTestId('scoped-eff-key'));
    await u.type(screen.getByTestId('scoped-eff-key'), 'ui.no_such_key');
    expect(await screen.findByTestId('scoped-eff-none')).toBeInTheDocument();
  }, T);

  it('marks a security-guarding key as locked, and refuses it for a user', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('scoped-add');
    await u.click(screen.getByTestId('scoped-add'));
    await u.type(await screen.findByTestId('scoped-key'), 'security.signin_block');
    await u.type(screen.getByTestId('scoped-value'), 'true');
    await u.type(screen.getByTestId('scoped-dialog-reason'), 'System default');
    await u.click(screen.getByTestId('scoped-dialog-submit'));
    await screen.findByTestId('scoped-row-security.signin_block');
    expect(screen.getByTestId('scoped-locked-security.signin_block')).toBeInTheDocument();
    await u.type(screen.getByTestId('scoped-eff-key'), 'security.signin_block');
    expect(await screen.findByTestId('scoped-eff-locked')).toBeInTheDocument();
    await u.click(screen.getByTestId('scoped-tab-user'));
    await u.type(screen.getByTestId('scoped-owner'), '00000000-0000-4000-8000-000000000001');
    await screen.findByTestId('scoped-empty');
    await u.click(screen.getByTestId('scoped-add'));
    await u.type(await screen.findByTestId('scoped-key'), 'security.signin_block');
    await u.type(screen.getByTestId('scoped-value'), 'false');
    await u.type(screen.getByTestId('scoped-dialog-reason'), 'Try a user value');
    await u.click(screen.getByTestId('scoped-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('scoped-row-security.signin_block')).not.toBeInTheDocument());
    expect(screen.getByTestId('scoped-dialog')).toBeInTheDocument();
  }, T);
});
