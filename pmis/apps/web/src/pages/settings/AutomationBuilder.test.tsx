import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Alerts, Automation builder (0.15.8024): a starter rule is listed OFF, the preview writes nothing, a switch and the new-rule form. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/automations' });

describe('Settings, automation builder', () => {
  it('lists the starter rule as off and shows its preview', async () => {
    await signIn('pm');
    page();
    const card = await screen.findByTestId('ab-rule-late-approval');
    expect(screen.getByTestId('ab-state-late-approval')).toHaveTextContent('Off');
    expect(card).toHaveTextContent('Starter');
    await userEvent.click(screen.getByTestId('ab-pre-late-approval'));
    await waitFor(() => expect(screen.getByTestId('ab-pre-out-late-approval')).toHaveTextContent('3'));
    await userEvent.click(screen.getByTestId('ab-log-late-approval'));
    await waitFor(() => expect(screen.getByTestId('ab-log-out-late-approval')).toBeTruthy());
  });
  it('opens the new-rule form with the trigger list', async () => {
    await signIn('pm');
    page();
    await userEvent.click(await screen.findByTestId('ab-new'));
    expect(await screen.findByTestId('ab-dialog')).toBeTruthy();
    expect(screen.getByTestId('ab-trigger')).toBeTruthy();
  });
  it('shows the PM draft fields and hides the notification fields when that action is chosen', async () => {
    await signIn('pm');
    page();
    await userEvent.click(await screen.findByTestId('ab-new'));
    await screen.findByTestId('ab-dialog');
    expect(screen.getByTestId('ab-audience')).toBeTruthy();
    await userEvent.selectOptions(screen.getByTestId('ab-action'), 'pm_draft');
    expect(screen.getByTestId('ab-schedule')).toBeTruthy();
    expect(screen.getByTestId('ab-create-as')).toBeTruthy();
    expect(screen.queryByTestId('ab-audience')).toBeNull();
  });
});
