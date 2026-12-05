import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SLA_ALERTS_SEED } from '@/api/slaAlerts';
import { renderApp, signIn } from '@/test/utils';
import { SlaTab } from './settings/SlaTab';

const SLA_LABELS = { register: 'Register key', from: 'Start date field', to: 'Required field', days: 'Working days' };

/** SLA block S1 (migration 1560): the not-started alert is off by default and checked before saving. */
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

  it('the warning switch is off by default, opens its share (80) when turned on, and blocks a bad share', async () => {
    await signIn('pm');
    renderApp(<SlaTab />);
    expect(await screen.findByTestId('sla-warn')).not.toBeChecked();
    expect(screen.getByTestId('sla-warn-pct')).toBeDisabled();
    fireEvent.click(screen.getByTestId('sla-warn'));
    expect(screen.getByTestId('sla-warn-pct')).toHaveValue(80);
    expect(screen.getByTestId('sla-save')).toBeEnabled();
    fireEvent.change(screen.getByTestId('sla-warn-pct'), { target: { value: '150' } });
    expect(screen.getByTestId('sla-warn-bad')).toBeInTheDocument();
    expect(screen.getByTestId('sla-save')).toBeDisabled();
  });

  it('the overdue escalation is off by default, opens its days (1) when turned on, and blocks 0 days', async () => {
    await signIn('pm');
    renderApp(<SlaTab />);
    expect(await screen.findByTestId('sla-overdue')).not.toBeChecked();
    expect(screen.getByTestId('sla-overdue-days')).toBeDisabled();
    fireEvent.click(screen.getByTestId('sla-overdue'));
    expect(screen.getByTestId('sla-overdue-days')).toHaveValue(1);
    fireEvent.change(screen.getByTestId('sla-overdue-days'), { target: { value: '0' } });
    expect(screen.getByTestId('sla-overdue-bad')).toBeInTheDocument();
    expect(screen.getByTestId('sla-save')).toBeDisabled();
  });

  it('a clock is added empty and blocks the save until its register and fields are filled, and it can be removed', async () => {
    await signIn('pm');
    renderApp(<SlaTab />);
    expect(await screen.findByTestId('page-sla')).toBeInTheDocument();
    expect(screen.queryByTestId('sla-clock-0')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sla-clock-add'));
    expect(screen.getByTestId('sla-clock-0')).toBeInTheDocument();
    expect(screen.getByTestId('sla-clock-bad')).toBeInTheDocument();
    expect(screen.getByTestId('sla-save')).toBeDisabled();
    fireEvent.change(screen.getByLabelText(SLA_LABELS.register), { target: { value: 'issues' } });
    fireEvent.change(screen.getByLabelText(SLA_LABELS.from), { target: { value: 'raised_on' } });
    fireEvent.change(screen.getByLabelText(SLA_LABELS.to), { target: { value: 'closed_on' } });
    expect(screen.queryByTestId('sla-clock-bad')).not.toBeInTheDocument();
    expect(screen.getByTestId('sla-save')).toBeEnabled();
    fireEvent.change(screen.getByLabelText(SLA_LABELS.days), { target: { value: '400' } });
    expect(screen.getByTestId('sla-clock-bad')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sla-clock-del-0'));
    expect(screen.queryByTestId('sla-clock-0')).not.toBeInTheDocument();
  });
});

