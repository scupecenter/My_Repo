import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Screens, Number format (contract 0.15.4732, settings deep review item 22): defaults are the former screen behavior;
 * an admin saves with a reason and a step-up; without the edit right the card is read-only. */
const page = (opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/numbers', ...opts });

describe('Settings, Number format', () => {
  it('shows the defaults and saves a change with a reason after the step-up', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-number-format')).toBeInTheDocument();
    expect(screen.getByTestId('number-format-grouping')).toBeChecked();
    expect(screen.getByTestId('number-format-arabic-digits')).not.toBeChecked();
    expect(screen.getByTestId('number-format-na-label')).toHaveValue('');
    expect(screen.getByTestId('number-format-save')).toBeDisabled();
    await u.click(screen.getByTestId('number-format-arabic-digits'));
    await u.type(screen.getByTestId('number-format-na-label'), 'لا يوجد');
    await u.click(screen.getByTestId('number-format-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('number-format-dialog-reason'), 'Arabic digits for the whole organization');
    await u.click(screen.getByTestId('number-format-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('number-format-dialog')).toBeNull());
    expect(screen.getByTestId('number-format-arabic-digits')).toBeChecked();
    expect(screen.getByTestId('number-format-na-label')).toHaveValue('لا يوجد');
    const got = await api.get<{ arabic_digits: boolean; na_label: string; version: number }>('/settings/display-numbers');
    expect(got.arabic_digits).toBe(true);
    expect(got.na_label).toBe('لا يوجد');
    expect(got.version).toBe(2);
  });

  it('keeps the save button off while the not-available word is too long', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('page-number-format');
    await u.type(screen.getByTestId('number-format-na-label'), 'this word is far too long for it');
    expect(screen.getByTestId('number-format-save')).toBeDisabled();
  });

  it('is read-only without the settings edit right', async () => {
    await signIn('engineer');
    page();
    expect(await screen.findByTestId('page-number-format')).toBeInTheDocument();
    expect(screen.getByTestId('number-format-grouping')).toBeDisabled();
    expect(screen.getByTestId('number-format-na-label')).toBeDisabled();
    expect(screen.queryByTestId('number-format-save')).toBeNull();
  });
});
