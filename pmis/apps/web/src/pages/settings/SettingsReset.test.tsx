import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { RESET_COUNTDOWN_SECONDS, formatResetValue, isResetReasonOk, isResettableSection, toSectionId } from './SettingsReset';

describe('Settings reset (C2-3, migration 10340)', () => {
  it('names the resettable sections as they travel in the URL', () => {
    expect(toSectionId('data', 'values')).toBe('data-values');
    expect(toSectionId('workflow', 'idle')).toBe('workflow-idle');
    expect(isResettableSection('data', 'values')).toBe(true);
    expect(isResettableSection('alerts', 'policy')).toBe(true);
    expect(isResettableSection('screens', 'interface')).toBe(true);
    expect(isResettableSection('workflow', 'idle')).toBe(true);
    expect(isResettableSection('workflow', 'editor')).toBe(false);
    expect(isResettableSection('data', 'reset')).toBe(false);
    expect(isResettableSection('security', 'dlp')).toBe(false);
  });

  it('a reason is mandatory, at least 3 characters; values render as short JSON', () => {
    expect(isResetReasonOk('')).toBe(false);
    expect(isResetReasonOk('no')).toBe(false);
    expect(isResetReasonOk('Why')).toBe(true);
    expect(isResetReasonOk('  Why  ')).toBe(true);
    expect(formatResetValue(72)).toBe('72');
    expect(formatResetValue(true)).toBe('true');
    expect(formatResetValue([1, 5, 15])).toBe('[1,5,15]');
    expect(formatResetValue({ enabled: true, version: 0 })).toBe('{"enabled":true,"version":0}');
    expect(RESET_COUNTDOWN_SECONDS).toBe(5);
  });

  it('shows the reset button on a resettable section and not on any other', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/idle' });
    expect(await screen.findByTestId('settings-reset-section-workflow-idle')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-reset-section-workflow-editor')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('settings-reset-section-workflow-idle'));
    expect(await screen.findByTestId('settings-reset-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('settings-reset-reason')).toBeInTheDocument();
    expect(screen.getByTestId('settings-reset-arm')).toBeDisabled();
    await u.type(screen.getByTestId('settings-reset-reason'), 'Why');
    expect(screen.getByTestId('settings-reset-reason')).toHaveValue('Why');
  }, 30_000);

  it('the defaults page is a route of the data tab', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/defaults' });
    await waitFor(() => {
      expect(screen.queryByTestId('settings-defaults') ?? screen.queryByTestId('settings-defaults-error')).toBeInTheDocument();
    }, { timeout: 8000 });
  }, 30_000);
});
