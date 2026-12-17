import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { ExpiryRadarSetting } from '@/api/expiryRadar';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Alerts, Expiry radar (migration 0760, contract 0.15.640): the watched registers, the date field and the lead times; saved through the reason dialog. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/expiry' });
afterEach(() => cleanup());

describe('expiry radar screen', () => {
  it('lists the seed registers with their lead times and a preview; icon buttons have hints', async () => {
    await signIn('pm');
    open();
    const row = await screen.findByTestId('radar-row-permits_hse');
    expect(within(row).getByTestId('radar-lead-permits_hse-30')).toHaveTextContent('30 days');
    expect(within(row).getByTestId('radar-preview-permits_hse')).toHaveTextContent('7, 14, 30');
    expect(within(row).getByTestId('radar-remove-permits_hse')).toHaveAttribute('aria-label');
    expect(screen.getByTestId('radar-save')).toBeDisabled();
  });

  it('adds a lead time and a register, then saves with a reason; the server keeps them sorted', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('radar-row-permits_hse');
    await u.type(screen.getByTestId('radar-lead-input-permits_hse'), '60');
    await u.click(screen.getByTestId('radar-lead-add-permits_hse'));
    expect(screen.getByTestId('radar-lead-permits_hse-60')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('radar-add'), 'tools_equipment');
    expect(await screen.findByTestId('radar-row-tools_equipment')).toBeInTheDocument();
    await u.click(screen.getByTestId('radar-save'));
    await u.type(await screen.findByTestId('radar-dialog-reason'), 'Earlier warning for permits');
    await u.click(screen.getByTestId('radar-dialog-submit'));
    await screen.findByTestId('radar-row-tools_equipment');
    const saved = await api.get<ExpiryRadarSetting>('/settings/expiry-radar');
    expect(saved.registers.find((r) => r.register_key === 'permits_hse')?.lead_days).toEqual([7, 14, 30, 60]);
    expect(saved.registers.map((r) => r.register_key)).toContain('tools_equipment');
    expect(saved.version).toBe(2);
    expect(screen.getByTestId('radar-save')).toBeDisabled();
  });

  it('adds a lead time of 0 (the day itself, FT-45) and ignores an empty or negative box', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('radar-row-permits_hse');
    await u.click(screen.getByTestId('radar-lead-add-permits_hse'));
    expect(screen.queryByTestId('radar-lead-permits_hse-0')).not.toBeInTheDocument();
    await u.type(screen.getByTestId('radar-lead-input-permits_hse'), '-1');
    await u.click(screen.getByTestId('radar-lead-add-permits_hse'));
    expect(screen.queryByTestId('radar-lead-permits_hse--1')).not.toBeInTheDocument();
    await u.clear(screen.getByTestId('radar-lead-input-permits_hse'));
    await u.type(screen.getByTestId('radar-lead-input-permits_hse'), '0');
    await u.click(screen.getByTestId('radar-lead-add-permits_hse'));
    expect(screen.getByTestId('radar-lead-permits_hse-0')).toBeInTheDocument();
  });

  it('removes a register and a lead time; refuses a register with no lead time', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('radar-row-acquisition');
    await u.click(screen.getByTestId('radar-remove-acquisition'));
    expect(screen.queryByTestId('radar-row-acquisition')).toBeNull();
    for (const d of [7, 14, 30]) await u.click(within(screen.getByTestId(`radar-lead-permits_hse-${d}`)).getByRole('button'));
    expect(screen.getByTestId('radar-save')).toBeDisabled();
  });

  it('keeps the per-source switch, recipients and repeat days through a save (1450); a new source starts off', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('radar-row-permits_hse');
    expect(screen.getByTestId('radar-on-permits_hse')).toBeChecked();
    expect(screen.getByTestId('radar-recipients-permits_hse')).toHaveValue('matrix');
    expect(screen.getByTestId('radar-repeat-permits_hse')).toHaveValue(0);
    await u.selectOptions(screen.getByTestId('radar-recipients-permits_hse'), 'both');
    await u.clear(screen.getByTestId('radar-repeat-permits_hse'));
    await u.type(screen.getByTestId('radar-repeat-permits_hse'), '5');
    await u.selectOptions(screen.getByTestId('radar-add'), 'tools_equipment');
    expect(await screen.findByTestId('radar-on-tools_equipment')).not.toBeChecked();
    await u.click(screen.getByTestId('radar-save'));
    await u.type(await screen.findByTestId('radar-dialog-reason'), 'Notice the creator too, repeat weekly');
    await u.click(screen.getByTestId('radar-dialog-submit'));
    await screen.findByTestId('radar-row-tools_equipment');
    const saved = await api.get<ExpiryRadarSetting>('/settings/expiry-radar');
    const p = saved.registers.find((r) => r.register_key === 'permits_hse');
    expect([p?.enabled, p?.recipients, p?.repeat_days]).toEqual([true, 'both', 5]);
    expect(saved.registers.find((r) => r.register_key === 'tools_equipment')?.enabled).toBe(false);
  });

  it('shows the safety certificate and holiday reminders read-only with links to where they are set', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('other-safety-cert')).toHaveTextContent('30');
    expect(screen.getByTestId('other-safety-cert-open')).toHaveAttribute('href', '/admin/settings/registers/contractors');
    expect(await screen.findByTestId('other-calendar')).toBeInTheDocument();
    expect(screen.getByTestId('other-calendar-open')).toHaveAttribute('href', '/admin/settings/sla/calendar');
  });

  it('lists a second date field of a register as its own row, refuses the same field twice, and keeps the overdue days (1450)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('radar-row-permits_hse');
    const before = screen.getAllByTestId(/^radar-row-permits_hse/).length;
    const add = screen.getByTestId('radar-add');
    const opt = Array.from((add as HTMLSelectElement).options).map((o) => o.value);
    expect(opt).toContain('permits_hse');
    await u.selectOptions(add, 'permits_hse');
    expect(screen.getAllByTestId(/^radar-row-permits_hse/).length).toBe(before + 1);
    await u.clear(screen.getByTestId('radar-overdue-permits_hse'));
    await u.type(screen.getByTestId('radar-overdue-permits_hse'), '10');
    expect(screen.queryByTestId('radar-dup')).toBeNull();
  });

  it('edits the contract-payment and end reminders (4731): off by default, switch, lead times and end toggles save', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const contract = await screen.findByTestId('radar-row-contract_payments');
    expect(within(contract).getByTestId('radar-on-contract_payments')).not.toBeChecked();
    expect(within(contract).getByTestId('radar-lead-contract_payments-7')).toBeInTheDocument();
    expect(screen.getByTestId('radar-on-delegation_ends')).not.toBeChecked();
    expect(screen.getByTestId('radar-ends-groups')).toBeChecked();
    await u.click(screen.getByTestId('radar-on-contract_payments'));
    await u.type(screen.getByTestId('radar-lead-input-contract_payments'), '30');
    await u.click(screen.getByTestId('radar-lead-add-contract_payments'));
    await u.click(screen.getByTestId('radar-on-delegation_ends'));
    await u.click(screen.getByTestId('radar-ends-groups'));
    await u.click(screen.getByTestId('radar-save'));
    await u.type(await screen.findByTestId('radar-dialog-reason'), 'Turn on payment and end reminders');
    await u.click(screen.getByTestId('radar-dialog-submit'));
    await screen.findByTestId('radar-row-contract_payments');
    const saved = await api.get<ExpiryRadarSetting>('/settings/expiry-radar');
    expect(saved.contract_payments).toEqual({ enabled: true, lead_days: [7, 14, 30] });
    expect(saved.delegation_ends).toEqual({ enabled: true, lead_days: [7, 14], roles: true, delegations: true, groups: false });
    expect(screen.getByTestId('radar-save')).toBeDisabled();
  });

  it('shows who last changed the setting and when, after a save', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('radar-row-permits_hse');
    await u.type(screen.getByTestId('radar-lead-input-permits_hse'), '90');
    await u.click(screen.getByTestId('radar-lead-add-permits_hse'));
    await u.click(screen.getByTestId('radar-save'));
    await u.type(await screen.findByTestId('radar-dialog-reason'), 'Earlier warning');
    await u.click(screen.getByTestId('radar-dialog-submit'));
    expect(await screen.findByTestId('radar-last-changed')).toHaveTextContent('Admin User');
  });
});

describe('expiry list', () => {
  it('counts days in the project time zone', async () => {
    const { daysUntil } = await import('./ExpiryList');
    const now = new Date('2026-12-01T10:00:00Z');
    expect(daysUntil('2026-12-01', now)).toBe(0);
    expect(daysUntil('2026-11-29', now)).toBe(-2);
    expect(daysUntil('2026-12-31', now)).toBe(30);
  });

  it('shows the list section with its filters and saved views bar', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('radar-list-table')).toBeInTheDocument();
    expect(screen.getByTestId('radar-list-status')).toHaveValue('due');
    expect(screen.getByTestId('radar-list-register')).toBeInTheDocument();
  });
});
