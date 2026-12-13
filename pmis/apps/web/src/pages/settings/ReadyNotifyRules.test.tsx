import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { ReadyNotifyRulesScreen } from './ReadyNotifyRules';

describe('ready notice rules (4216)', () => {
  it('shows the Optical fiber rule on and a proposal off, switches the proposal on with a reason, and saves a new version', async () => {
    await signIn('pm');
    renderApp(<ReadyNotifyRulesScreen />);
    expect(await screen.findByTestId('ready-rule-0')).toBeInTheDocument();
    expect(screen.getByTestId('ready-enabled-0')).toBeChecked();
    expect(screen.getByTestId('ready-enabled-1')).not.toBeChecked();
    expect(screen.getByTestId('ready-save')).toBeDisabled();
    await userEvent.click(screen.getByTestId('ready-enabled-1'));
    await userEvent.click(screen.getByTestId('ready-save'));
    const dlg = await screen.findByTestId('ready-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Warehouse can start');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('ready-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('ready-notify-version').textContent).toMatch(/1/));
    const saved = await api.get<{ rules: { key: string; enabled: boolean }[] }>('/settings/ready-notify');
    expect(saved.rules.find((r) => r.key === 'procurement_warehouse_ready')?.enabled).toBe(true);
  });

  it('refuses a rule that names the same register twice', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number; rules: Record<string, unknown>[] }>('/settings/ready-notify');
    await expect(api.put('/settings/ready-notify', { version: cur.version, body: { reason: 'Bad rule', rules: [{ ...cur.rules[0], target_register: 'procurement' }] } })).rejects.toMatchObject({ status: 422 });
  });
});
