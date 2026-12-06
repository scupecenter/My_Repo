import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** SL-2 gap items: Security > Limits and Security > Alerts save through the shell's sticky bar; test ids stay, the in-page Save hides in the shell. */
const open = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('SL-2: limits and alerts on the shell bar', () => {
  it('Limits: one Save, in the bar; Discard puts the typed value back', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/security/limits');
    expect(await screen.findByTestId('page-ops-limits')).toBeInTheDocument();
    expect(screen.getAllByTestId('oplimits-save')).toHaveLength(1);
    expect(screen.getByTestId('settings-bar').contains(screen.getByTestId('oplimits-save'))).toBe(true);
    expect(screen.getByTestId('oplimits-save')).toBeDisabled();
    await u.clear(screen.getByTestId('oplimits-stepup_seconds'));
    await u.type(screen.getByTestId('oplimits-stepup_seconds'), '120');
    expect(screen.getByTestId('oplimits-save')).toBeEnabled();
    await u.click(screen.getByTestId('settings-bar-discard'));
    expect(screen.getByTestId('oplimits-stepup_seconds')).toHaveValue('300');
    expect(screen.getByTestId('oplimits-save')).toBeDisabled();
  });

  it('Limits: the bar Save still opens the audited reason dialog', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/security/limits');
    expect(await screen.findByTestId('page-ops-limits')).toBeInTheDocument();
    await u.clear(screen.getByTestId('oplimits-stepup_seconds'));
    await u.type(screen.getByTestId('oplimits-stepup_seconds'), '120');
    await u.click(screen.getByTestId('oplimits-save'));
    expect(await screen.findByTestId('oplimits-dialog')).toBeInTheDocument();
  });

  it('Alerts: one Save, in the bar; Discard puts the severity back', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/security/alerts');
    expect(await screen.findByTestId('alert-rules')).toBeInTheDocument();
    expect(screen.getAllByTestId('rules-save')).toHaveLength(1);
    expect(screen.getByTestId('settings-bar').contains(screen.getByTestId('rules-save'))).toBe(true);
    expect(screen.getByTestId('rules-save')).toBeDisabled();
    await u.selectOptions(screen.getByTestId('rules-floor'), 'high');
    expect(screen.getByTestId('rules-save')).toBeEnabled();
    await u.click(screen.getByTestId('settings-bar-discard'));
    expect(screen.getByTestId('rules-floor')).toHaveValue('low');
    expect(screen.getByTestId('rules-save')).toBeDisabled();
  });

  it('Alerts: the weakening warning still shows for a lowered protection', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/security/alerts');
    expect(await screen.findByTestId('alert-rules')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('rules-sev-backup_missing'), 'low');
    expect(screen.getByTestId('rules-weaker')).toBeInTheDocument();
    expect(screen.getByTestId('rules-save')).toBeEnabled();
  });
});
