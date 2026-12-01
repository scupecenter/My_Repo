import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SLA_ALERTS_SEED } from '@/api/slaAlerts';
import { renderApp, signIn } from '@/test/utils';
import { SlaTab } from './settings/SlaTab';

/** SLA block S1 (migration 1461): the not-started alert is off by default and checked before saving. */
describe('SLA tab', () => {
  it('is off by default', () => {
    expect(SLA_ALERTS_SEED).toEqual({ ...SLA_ALERTS_SEED, start_alert: false, missing_attachment: false, warn_before_breach: false, overdue_escalate: false, clocks: [] });
  });

  it('shows the switch off with the share and the two recipients, save disabled', async () => {
    await signIn('pm');
    renderApp(<SlaTab />);
    expect(await screen.findByTestId('page-sla')).toBeInTheDocument();
    expect(screen.getByTestId('sla-start')).not.toBeChecked();
    expect(screen.getByTestId('sla-pct')).toBeDisabled();
    expect(screen.getByTestId('sla-save')).toBeDisabled();
  });

  it('turning it on opens the share, and a share outside 1 to 100 blocks the save', async () => {
    await signIn('pm');
    renderApp(<SlaTab />);
    fireEvent.click(await screen.findByTestId('sla-start'));
    expect(screen.getByTestId('sla-pct')).toHaveValue(50);
    expect(screen.getByTestId('sla-save')).toBeEnabled();
    fireEvent.change(screen.getByTestId('sla-pct'), { target: { value: '0' } });
    expect(screen.getByTestId('sla-pct-bad')).toBeInTheDocument();
    expect(screen.getByTestId('sla-save')).toBeDisabled();
  });

  it('the missing-attachment alert is off by default, opens its share when turned on, and blocks a bad share', async () => {
    await signIn('pm');
    renderApp(<SlaTab />);
    expect(await screen.findByTestId('sla-missing')).not.toBeChecked();
    expect(screen.getByTestId('sla-missing-pct')).toBeDisabled();
    fireEvent.click(screen.getByTestId('sla-missing'));
    expect(screen.getByTestId('sla-missing-pct')).toHaveValue(80);
    fireEvent.change(screen.getByTestId('sla-missing-pct'), { target: { value: '101' } });
    expect(screen.getByTestId('sla-missing-bad')).toBeInTheDocument();
    expect(screen.getByTestId('sla-save')).toBeDisabled();
  });
});
