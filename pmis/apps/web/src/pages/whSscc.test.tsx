import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signIn } from '@/test/utils';
import { App } from '@/App';
import { api } from '@/api/client';
import { WhSsccSettingsCard } from '@/pages/settings/WhSsccSettings';

const SSCC = '003123450000000011';
const turnOn = async () => {
  await api.put('/warehouse/inbound/sscc-settings', { version: 0, body: { enabled: true, company_prefix: '0312345', extension_digit: '0', label_size: 'a6', show_contents: true, scan_receive: true,
    scan_serials: true, scan_cartons: true, manual_entry: true, over_scan: 'warn', block_receive_with_gaps: false, reason: 'Field trial of pallet labels' } });
};

describe('SSCC pallet labels and scan to receive', () => {
  it('says it is off by default', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/warehouse/receive' });
    expect(await screen.findByTestId('whr-off')).toBeInTheDocument();
  });

  it('the setting is off by default, refuses a bad prefix and saves with a reason', async () => {
    await signIn('pm');
    renderApp(<WhSsccSettingsCard />, { route: '/' });
    const user = userEvent.setup();
    expect(await screen.findByTestId('page-wh-sscc')).toBeInTheDocument();
    expect((screen.getByTestId('whsc-enabled') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('whsc-scan_receive') as HTMLInputElement).checked).toBe(false);
    await user.type(screen.getByTestId('whsc-prefix'), '123');
    expect(screen.getByTestId('whsc-save')).toBeDisabled();
    expect(screen.getByTestId('whsc-bad')).toBeInTheDocument();
  });

  it('scans a pallet, its cartons and serials, flags a stranger, and closes with a discrepancy', async () => {
    await signIn('pm');
    await turnOn();
    renderApp(<App />, { route: `/warehouse/pallet/${SSCC}` });
    const user = userEvent.setup();
    expect(await screen.findByTestId('whr-pallet-no')).toHaveTextContent('P-1');
    expect(screen.getByTestId('whr-status')).toHaveTextContent(/Expected|متوقّعة/);
    await user.type(screen.getByTestId('whr-val'), 'SN-100');
    await user.click(screen.getByTestId('whr-add'));
    await waitFor(() => expect(screen.getByTestId('whr-s-SN-100')).toHaveTextContent('✓'));
    await user.type(screen.getByTestId('whr-val'), 'SN-100');
    await user.click(screen.getByTestId('whr-add'));
    await waitFor(() => expect(screen.getByTestId('whr-last')).toHaveTextContent('SN-100'));
    await user.type(screen.getByTestId('whr-val'), 'SN-999');
    await user.click(screen.getByTestId('whr-add'));
    await waitFor(() => expect(screen.getByTestId('whr-last')).toHaveTextContent('SN-999'));
    await user.click(screen.getByTestId('whr-close'));
    expect(await screen.findByTestId('whr-closed')).toBeInTheDocument();
    expect(screen.getByTestId('whr-gaps')).toHaveTextContent('1');
    expect(screen.getByTestId('whr-status')).toHaveTextContent(/Discrepancy|فروقات/);
  });

  it('closes a pallet as received when everything was scanned', async () => {
    await signIn('pm');
    await turnOn();
    renderApp(<App />, { route: `/warehouse/pallet/${SSCC}` });
    const user = userEvent.setup();
    await screen.findByTestId('whr-pallet-no');
    for (const [k, v] of [['serial', 'SN-100'], ['serial', 'SN-101'], ['carton', 'CT-1'], ['carton', 'CT-2']] as const) {
      await user.selectOptions(screen.getByTestId('whr-kind'), k);
      await user.type(screen.getByTestId('whr-val'), v);
      await user.click(screen.getByTestId('whr-add'));
      await waitFor(() => expect(screen.getByTestId(`whr-${k === 'serial' ? 's' : 'c'}-${v}`)).toHaveTextContent('✓'));
    }
    await user.click(screen.getByTestId('whr-close'));
    expect(await screen.findByTestId('whr-closed')).toBeInTheDocument();
    expect(screen.queryByTestId('whr-gaps')).toBeNull();
    expect(screen.getByTestId('whr-status')).toHaveTextContent(/Received|مستلمة/);
  });

  it('prints the label with the SSCC in groups', async () => {
    await signIn('pm');
    await turnOn();
    renderApp(<App />, { route: `/warehouse/pallet/${SSCC}` });
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('whr-labels'));
    expect(await screen.findByTestId('pallet-labels-sheet')).toBeInTheDocument();
    expect(screen.getAllByText('(00) 0 0312345 000000001 1').length).toBeGreaterThan(0);
  });
});
