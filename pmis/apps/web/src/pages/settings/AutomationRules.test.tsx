import '@testing-library/jest-dom/vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';

describe('Automation rules', () => {
  it('creates disabled by default, previews without applying, logs dry runs and guards save with reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/automation' });
    await screen.findByTestId('automation-rules');
    // off by default: only the switch and caps are shown, no editor
    expect(await screen.findByTestId('ab-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('ar-save')).not.toBeInTheDocument();
    expect(screen.getByTestId('ab-enabled')).not.toBeChecked();
    expect(screen.getByTestId('ab-max_rules_per_register')).toHaveValue(50);
    expect(screen.getByTestId('ab-max_clauses')).toHaveValue(10);
    expect(screen.getByTestId('ab-log_keep_days')).toHaveValue(90);
    await u.click(screen.getByTestId('ab-enabled'));
    expect(screen.getByTestId('ab-save')).toBeDisabled();
    await u.type(screen.getByTestId('ab-reason'), 'Start the builder');
    await u.click(screen.getByTestId('ab-save'));
    await screen.findByTestId('ar-save');
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.type(screen.getByTestId('ar-code'), 'notice_created');
    await u.type(screen.getByTestId('ar-name'), 'New issue notice');
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    await u.type(screen.getByTestId('ar-notice-title'), 'New issue');
    await u.type(screen.getByTestId('ar-body'), 'Please review');
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.type(screen.getByTestId('ar-reason'), 'Notify the creator');
    await u.click(screen.getByTestId('ar-save'));
    const row = await screen.findByTestId(/^ar-row-/);
    expect(row).toHaveTextContent('New issue notice');
    expect(row.querySelector('input[type=checkbox]')).not.toBeChecked();
    await u.click(screen.getByTestId('ar-test'));
    expect(await screen.findByTestId('ar-preview')).toHaveTextContent('Would fire for');
    await u.click(screen.getByRole('button', { name: 'Log' }));
    await waitFor(() => expect(screen.getByTestId('ar-log')).toHaveTextContent('Dry run'));
    await u.click(screen.getByRole('button', { name: 'Editor' }));
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.type(screen.getByTestId('ar-reason'), 'Retire after test');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await u.click(screen.getByRole('button', { name: 'Delete or retire' }));
    await waitFor(() => expect(screen.getByTestId('ar-name')).toHaveValue(''));
    // Journal survives retirement: rule remains disabled in the list.
    expect(screen.getByTestId(/^ar-row-/)).toHaveTextContent('New issue notice');
    vi.restoreAllMocks();
  }, 30000);

  it('has matching Arabic and English labels for every field and condition', () => {
    expect(Object.keys(en.automationRules).sort()).toEqual(Object.keys(ar.automationRules).sort());
    for (const value of Object.values(ar.automationRules)) expect(value).toBeTruthy();
    expect(ar.settings.section_workflow_automation).toBeTruthy();
  });
});
