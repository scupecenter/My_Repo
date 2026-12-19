import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { itemInvalid } from './SystemValues';
import { SettingsRoutes } from './Settings';

/** SETTINGS-GAP A (contract 0.15.2785): the timing numbers. Defaults are the values the database used before. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/values' });

describe('System values, timing (Settings > Data)', () => {
  it('starts at the former values and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const f = await screen.findByTestId('sv-invitations_expiry_hours');
    expect(f).toHaveValue(72);
    expect(screen.getByTestId('sv-drafts_retention_days')).toHaveValue(30);
    expect(screen.getByTestId('sv-dashboard_snapshot_catchup_days')).toHaveValue(7);
    expect(screen.getByTestId('sv-mail_retry_minutes')).toHaveValue('1, 5, 15, 60, 240');
    expect(screen.getByTestId('sv-timing-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '900');
    expect(screen.getByTestId('sv-timing-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('sv-timing-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '48');
    const m = screen.getByTestId('sv-mail_retry_minutes');
    await u.clear(m);
    await u.type(m, '2, 10');
    await u.click(screen.getByTestId('sv-timing-save'));
    await u.type(await screen.findByTestId('sv-timing-dialog-reason'), 'Shorter invitation window');
    await u.click(screen.getByTestId('sv-timing-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sv-invitations_expiry_hours')).toHaveValue(48));
    const cfg = await api.get<{ version: number; items: { key: string; value: unknown; is_set: boolean }[] }>('/settings/system-values/timing');
    expect(cfg.version).toBeGreaterThan(0);
    expect(cfg.items.find((i) => i.key === 'mail.retry_minutes')).toMatchObject({ value: [2, 10], is_set: true });
    expect(cfg.items.find((i) => i.key === 'drafts.retention_days')).toMatchObject({ value: 30, is_set: false });
  }, T);

  it('the server refuses an unknown key, a value out of range, a missing reason and an unknown group', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/system-values/timing');
    const put = (values: unknown, reason = 'test') => api.put('/settings/system-values/timing', { version: cur.version, body: { values, reason } });
    expect(await errCode(put({ 'invitations.expiry_hours': 0 }))).toBe('422:validation_failed');
    expect(await errCode(put({ 'mail.retry_minutes': [] }))).toBe('422:validation_failed');
    expect(await errCode(put({ 'no.such_key': 1 }))).toBe('422:validation_failed');
    expect(await errCode(put({ 'drafts.retention_days': 10 }, ''))).toBe('422:validation_failed');
    expect(await errCode(api.get('/settings/system-values/nope'))).toBe('404:not_found');
  }, T);

  it('calc switches: defaults, a bad code is refused, a list and a switch save', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const manual = await screen.findByTestId('sv-calc_milestone_manual');
    expect(manual).toHaveValue('MS4');
    expect(screen.getByTestId('sv-calc_baseline_include_d1')).toBeChecked();
    expect(screen.getByTestId('sv-calc_milestone_ge_gate')).toHaveValue('');
    expect(screen.getByTestId('sv-calc_gate_lock_exempt_tasks')).toHaveValue('C1, C2, C3, C4, D1, B14, B15, D18, E2, E3');
    await u.clear(manual);
    await u.type(manual, 'ms4, X9');
    expect(screen.getByTestId('sv-calc-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('sv-calc-save')).toBeDisabled();
    await u.clear(manual);
    await u.type(manual, 'ms4, ms6');
    await u.click(screen.getByTestId('sv-calc_baseline_include_d1'));
    await u.click(screen.getByTestId('sv-calc-save'));
    await u.type(await screen.findByTestId('sv-calc-dialog-reason'), 'MS6 is pre-filled too');
    await u.click(screen.getByTestId('sv-calc-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sv-calc_baseline_include_d1')).not.toBeChecked());
    const cfg = await api.get<{ items: { key: string; value: unknown }[] }>('/settings/system-values/calc');
    expect(cfg.items.find((i) => i.key === 'calc.milestone_manual')!.value).toEqual(['MS4', 'MS6']);
  }, T);

  it('logs lists: defaults, a bare wildcard is refused, a list saves', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const keys = await screen.findByTestId('sv-logs_field_changes_ignore_keys');
    expect(keys).toHaveValue('version, version_no, updated_at, created_at, changed_at, etag, hash, prev_hash, *_hash, via, batch_id, batch_row_id, level_round, path_frozen');
    expect(screen.getByTestId('sv-logs_field_changes_ignore_actions')).toHaveValue('%.read, %download%, %export%, %integrity%, local_sign_in%, %_locked');
    const acts = screen.getByTestId('sv-logs_field_changes_ignore_actions');
    await u.clear(acts);
    await u.type(acts, '%');
    expect(screen.getByTestId('sv-logs-invalid')).toBeInTheDocument();
    await u.clear(acts);
    await u.type(acts, '%.READ, %preview%');
    expect(screen.queryByTestId('sv-logs-invalid')).toBeNull();
    await u.click(screen.getByTestId('sv-logs-save'));
    await u.type(await screen.findByTestId('sv-logs-dialog-reason'), 'Preview is noise');
    await u.click(screen.getByTestId('sv-logs-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sv-logs-save')).toBeDisabled());
    const cfg = await api.get<{ items: { key: string; value: unknown }[] }>('/settings/system-values/logs');
    expect(cfg.items.find((i) => i.key === 'logs.field_changes.ignore_actions')!.value).toEqual(['%.read', '%preview%']);
  }, T);

  it('misc: factors and the warehouse name', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const f = await screen.findByTestId('sv-dashboard_health_approved_factors');
    expect(f).toHaveValue('D, I');
    const w = screen.getByTestId('sv-warehouse_central_name');
    expect(w).toHaveValue('Central Warehouse');
    await u.clear(f);
    await u.type(f, 'd, i, z');
    expect(screen.getByTestId('sv-misc-invalid')).toBeInTheDocument();
    await u.clear(f);
    await u.type(f, 'd, i, p');
    await u.clear(w);
    expect(screen.getByTestId('sv-misc-save')).toBeDisabled();
    await u.type(w, 'Tripoli Central Store');
    await u.click(screen.getByTestId('sv-misc-save'));
    await u.type(await screen.findByTestId('sv-misc-dialog-reason'), 'P approved, new store name');
    await u.click(screen.getByTestId('sv-misc-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sv-misc-save')).toBeDisabled());
    const cfg = await api.get<{ items: { key: string; value: unknown }[] }>('/settings/system-values/misc');
    expect(cfg.items.find((i) => i.key === 'dashboard.health_approved_factors')!.value).toEqual(['D', 'I', 'P']);
    expect(cfg.items.find((i) => i.key === 'warehouse.central_name')!.value).toBe('Tripoli Central Store');
  }, T);

  it('dash windows: defaults and a save', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const f = await screen.findByTestId('sv-dashboard_ops_stale_days');
    expect(f).toHaveValue(30);
    expect(screen.getByTestId('sv-dashboard_ops_due_soon_days')).toHaveValue(7);
    expect(screen.getByTestId('sv-dashboard_curve_default_weeks')).toHaveValue(12);
    expect(screen.getByTestId('sv-dashboard_curve_max_weeks')).toHaveValue(26);
    expect(screen.getByTestId('sv-exports_weekly_pack_scurve_weeks')).toHaveValue(26);
    expect(screen.getByTestId('sv-exports_weekly_pack_top_risks')).toHaveValue(10);
    await u.clear(f);
    await u.type(f, '400');
    expect(screen.getByTestId('sv-dash-invalid')).toBeInTheDocument();
    await u.clear(f);
    await u.type(f, '45');
    await u.click(screen.getByTestId('sv-dash-save'));
    await u.type(await screen.findByTestId('sv-dash-dialog-reason'), 'Slower register rhythm');
    await u.click(screen.getByTestId('sv-dash-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sv-dash-save')).toBeDisabled());
    const cfg = await api.get<{ items: { key: string; value: unknown }[] }>('/settings/system-values/dash');
    expect(cfg.items.find((i) => i.key === 'dashboard.ops_stale_days')!.value).toBe(45);
  }, T);

  it('checks values against the limits of the key', () => {
    const it = { key: 'x', kind: 'int', min: 1, max: 5, default: 2, value: 2, is_set: false } as const;
    expect(itemInvalid(it, 5)).toBe(false);
    expect(itemInvalid(it, 6)).toBe(true);
    expect(itemInvalid(it, NaN)).toBe(true);
    const l = { key: 'y', kind: 'int_list', min: 1, max: 9, min_items: 1, max_items: 2, default: [1], value: [1], is_set: false } as const;
    expect(itemInvalid(l, [1, 9])).toBe(false);
    expect(itemInvalid(l, [])).toBe(true);
    expect(itemInvalid(l, [1, 2, 3])).toBe(true);
    expect(itemInvalid(l, [0])).toBe(true);
    const c = { key: 'z', kind: 'text_list', pattern: '^MS[0-9]+$', min_items: 0, max_items: 3, default: [], value: [], is_set: false } as const;
    expect(itemInvalid(c, [])).toBe(false);
    expect(itemInvalid(c, ['MS1', 'MS2'])).toBe(false);
    expect(itemInvalid(c, ['MS1', 'MS1'])).toBe(true);
    expect(itemInvalid(c, ['X'])).toBe(true);
    const t = { key: 't', kind: 'text', min_len: 1, max_len: 5, default: 'a', value: 'a', is_set: false } as const;
    expect(itemInvalid(t, 'abc')).toBe(false);
    expect(itemInvalid(t, '   ')).toBe(true);
    expect(itemInvalid(t, 'abcdef')).toBe(true);
  });
});

describe('System values enum kind', () => {
  it('checks an enum value against the listed values', () => {
    const it = { key: 'example.choice', kind: 'enum' as const, values: ['alpha', 'beta'], default: 'alpha', value: 'alpha', is_set: false };
    expect(itemInvalid(it, 'beta')).toBe(false);
    expect(itemInvalid(it, 'gamma')).toBe(true);
  });
});

describe('System values, benefit owner after closure (0.15.9929)', () => {
  it('shows the pmo owner settings off by default and saves activating them with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const required = await screen.findByTestId('sv-pmo_benefit_owner_after_closure_required');
    expect(required).not.toBeChecked();
    expect(screen.getByTestId('sv-pmo_benefit_post_closure_review_months')).toHaveValue(24);
    expect(screen.getByTestId('sv-pmo-save')).toBeDisabled();
    await u.click(required);
    await u.click(screen.getByTestId('sv-pmo-save'));
    await u.type(await screen.findByTestId('sv-pmo-dialog-reason'), 'require an owner after closure');
    await u.click(screen.getByTestId('sv-pmo-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sv-pmo_benefit_owner_after_closure_required')).toBeChecked());
    const cfg = await api.get<{ items: { key: string; value: unknown; is_set: boolean }[] }>('/settings/system-values/pmo');
    expect(cfg.items.find((i) => i.key === 'pmo.benefit_owner_after_closure_required')).toMatchObject({ value: true, is_set: true });
    expect(cfg.items.find((i) => i.key === 'pmo.benefit_post_closure_review_months')).toMatchObject({ value: 24, is_set: false });
  }, T);
});
