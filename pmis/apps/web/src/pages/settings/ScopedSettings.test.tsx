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
  it('the Effective tab shows the value a key resolves to and the layer it comes from', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('scoped-empty');
    await u.click(screen.getByTestId('scoped-add'));
    await u.type(await screen.findByTestId('scoped-key'), 'ui.effective_demo');
    await u.type(screen.getByTestId('scoped-value'), '"from-system"');
    await u.type(screen.getByTestId('scoped-dialog-reason'), 'Default for all');
    await u.click(screen.getByTestId('scoped-dialog-submit'));
    await screen.findByTestId('scoped-row-ui.effective_demo');
    await waitFor(() => expect(screen.getByTestId('scoped-effective-ui.effective_demo')).toHaveTextContent('System'));
    await u.click(screen.getByTestId('scoped-tab-effective'));
    expect(screen.getByTestId('effective-need-key')).toBeInTheDocument();
    await u.type(screen.getByTestId('effective-key'), 'ui.effective_demo');
    expect(await screen.findByTestId('effective-value')).toHaveTextContent('from-system');
    expect(screen.getByTestId('effective-scope')).toHaveTextContent('System');
    await u.clear(screen.getByTestId('effective-key'));
    await u.type(screen.getByTestId('effective-key'), 'ui.nothing_here');
    await screen.findByTestId('effective-none');
    expect(screen.queryByTestId('scoped-add')).not.toBeInTheDocument();
  }, T);
});
