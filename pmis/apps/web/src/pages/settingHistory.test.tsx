import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { restoreBody, restoreChanges, sectionKeys } from '@/lib/settingHistory';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

const renderSettings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Setting history helpers', () => {
  it('a restore body takes the old value of every shared field and drops the server-only fields', () => {
    const cur = { on: true, text_en: 'b', version: 4, can_edit: true, updated_at: 'x' };
    expect(restoreBody(cur, { on: false, text_en: 'a' })).toEqual({ on: false, text_en: 'a' });
    expect(restoreBody(cur, null)).toBeNull();
    expect(restoreBody(cur, { other: 1 })).toBeNull();
  });
  it('a restore body sends only the fields the save takes (RESTORE_FIELDS)', () => {
    const cur = { async_rows: 50, default_async_rows: 50, min: 10, max: 500, version: 3, can_edit: true };
    expect(restoreBody(cur, { async_rows: 30 }, 'imports.async_rows')).toEqual({ async_rows: 30 });
    expect(restoreBody(cur, { other: 1 }, 'imports.async_rows')).toBeNull();
  });
  it('the two paths that answered 422 send only their own field now', () => {
    expect(restoreBody({ policy: 'enforce', default_policy: 'enforce', policies: ['a'], version: 2 }, { policy: 'accept_incomplete' }, 'imports.upload_policy')).toEqual({ policy: 'accept_incomplete' });
    expect(restoreBody({ enabled: true, mode: 'internal_only', internal_domains: [], kinds: {}, catalogue: [], block_public_sharing: false, version: 2 }, { enabled: false, mode: 'internal_only', internal_domains: [], kinds: {} }, 'mail.policy')).toEqual({ enabled: false, mode: 'internal_only', internal_domains: [], kinds: {} });
  });
  it('a field the audit row keeps under another name is read through the alias', () => {
    expect(restoreBody({ reminder_days: 21 }, { value: 14 }, 'calendar.tentative_reminder_days')).toEqual({ reminder_days: 14 });
    expect(restoreBody({ variant: 'A' }, { value: 'B' }, 'dashboard.pipeline_variant')).toEqual({ variant: 'B' });
  });
  it('a field whose audit row IS the value takes the whole old object', () => {
    const sections = { avatars: { enabled: true } };
    expect(restoreBody({ sections: { avatars: { enabled: false } }, version: 5 }, sections, 'ui.features')).toEqual({ sections });
    expect(restoreBody({ items: [], version: 2 }, { 'session.idle_hours': 8 }, 'ops.limits')).toEqual({ values: { 'session.idle_hours': 8 } });
  });
  it('a null is left out: the save takes it as absent, never as null', () => {
    expect(restoreBody({ open: false, cutoff_date: null, days_left: null }, { open: false, cutoff_date: null }, 'load.historical_waiver')).toEqual({ open: false });
    expect(restoreBody({ open: true, cutoff_date: '2026-01-15' }, { open: true, cutoff_date: '2026-01-15' }, 'load.historical_waiver')).toEqual({ open: true, cutoff_date: '2026-01-15' });
  });
  it('the DLP restore sets the date to the restore date, never to the past', () => {
    const get = { current: { version: 3, cw_months: 3, te_months: 12, effective_from: '2026-11-01' }, history: [{ version: 3, cw_months: 3, te_months: 12, effective_from: '2026-11-01' }] };
    expect(restoreBody(get, { cw_months: 6, te_months: 24, effective_from: '2026-10-01' }, 'dlp', '2026-12-04')).toEqual({ cw_months: 6, te_months: 24, effective_from: '2026-12-04' });
    const future = { current: { version: 4, cw_months: 3, te_months: 12, effective_from: '2027-01-01' }, history: [{ version: 4, cw_months: 3, te_months: 12, effective_from: '2027-01-01' }] };
    expect(restoreBody(future, { cw_months: 6, te_months: 24, effective_from: '2026-10-01' }, 'dlp', '2026-12-04')).toEqual({ cw_months: 6, te_months: 24, effective_from: '2027-01-01' });
  });
  it('the enriched labels of the radar registers are stripped before the save', () => {
    const cur = { enabled: true, registers: [], candidates: [], version: 2 };
    const old = { enabled: false, registers: [{ register_key: 'contractors', name_en: 'Contractors', name_ar: 'المقاولون', field: 'contract_end', field_label_en: 'Contract end', field_label_ar: 'نهاية العقد', lead_days: [30, 14], enabled: true, recipients: 'matrix', repeat_days: 0, overdue_days: 0 }] };
    expect(restoreBody(cur, old, 'expiry.radar')).toEqual({ enabled: false, registers: [{ register_key: 'contractors', field: 'contract_end', lead_days: [30, 14], enabled: true, recipients: 'matrix', repeat_days: 0, overdue_days: 0 }] });
  });
  it('lists only the fields the restore changes', () => {
    expect(restoreChanges({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual([{ field: 'b', before: 2, after: 3 }]);
  });
  it('the diff is shown against the value in force, not the wrapping GET', () => {
    const get = { current: { version: 3, cw_months: 3, te_months: 12, effective_from: '2026-11-01' }, history: [] };
    expect(restoreChanges(get, { cw_months: 6, te_months: 12, effective_from: '2026-12-04' }, 'dlp')).toEqual([
      { field: 'cw_months', before: 3, after: 6 },
      { field: 'effective_from', before: '2026-11-01', after: '2026-12-04' },
    ]);
    const limits = { items: [{ key: 'session.idle_hours', value: 8, is_default: false }, { key: 'session.absolute_hours', value: 12, is_default: true }], version: 2 };
    expect(restoreChanges(limits, { values: { 'session.idle_hours': 8 } }, 'ops.limits')).toEqual([]);
    expect(restoreChanges(limits, { values: { 'session.idle_hours': 4 } }, 'ops.limits')).toEqual([{ field: 'values', before: { 'session.idle_hours': 8 }, after: { 'session.idle_hours': 4 } }]);
  });
  it('maps a section to its setting keys', () => {
    expect(sectionKeys('data', 'training')).toContain('ui.training_mode');
    expect(sectionKeys('nope', 'none')).toEqual([]);
  });
});

describe('Setting history', () => {
  it('shows the history of a section and restores a row through the normal save with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderSettings('/admin/settings/data/training');
    await screen.findByTestId('page-training-mode');
    await u.click(await screen.findByTestId('sh-open'));
    expect(await screen.findByTestId('sh-panel')).toBeInTheDocument();
    expect((await screen.findAllByTestId('sh-row')).length).toBeGreaterThan(0);
    const btn = (await screen.findAllByTestId(/^sh-restore-/))[0];
    await u.click(btn);
    await u.type(await screen.findByTestId('sh-dialog-reason'), 'Back to the old text');
    await u.click(screen.getByTestId('sh-dialog-submit'));
    await waitFor(async () => expect(await api.get('/settings/training-mode')).toMatchObject({ on: true, text_en: 'Practice data' }));
    await api.put('/settings/training-mode', { version: (await api.get<{ version: number }>('/settings/training-mode')).version, body: { on: false, text_en: '', text_ar: '', reason: 'Reset after test' } });
  });

  it('restores a tentative-reminder row through its own save (RESTORE_FIELDS + alias)', async () => {
    await signIn('pm');
    await api.put('/settings/calendar/reminder-days', { body: { reminder_days: 21, reason: 'Set up for the restore test' } });
    const u = userEvent.setup();
    renderSettings('/admin/settings/sla/calendar');
    await u.click(await screen.findByTestId('sh-open'));
    await u.click(await screen.findByTestId('sh-key-calendar.tentative_reminder_days'));
    expect((await screen.findAllByTestId('sh-row')).length).toBeGreaterThan(0);
    await u.click((await screen.findAllByTestId(/^sh-restore-/))[0]);
    expect(await screen.findByTestId('sh-diff')).toBeInTheDocument();
    await u.type(await screen.findByTestId('sh-dialog-reason'), 'Back to 14 days');
    await u.click(screen.getByTestId('sh-dialog-submit'));
    await waitFor(async () => expect(await api.get('/settings/calendar/reminder-days')).toMatchObject({ reminder_days: 14 }));
    await api.put('/settings/calendar/reminder-days', { body: { reminder_days: 14, reason: 'Reset after test' } });
  });

  it('the working calendar section shows its audit (SET-PROP-10)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderSettings('/admin/settings/sla/calendar');
    await u.click(await screen.findByTestId('sh-open'));
    await screen.findByTestId('sh-panel');
    await u.click(await screen.findByTestId('sh-key-calendar.official_confirmed'));
    expect((await screen.findAllByTestId('sh-row')).length).toBeGreaterThan(0);
    await u.click(screen.getByTestId('sh-key-calendar.tentative_reminder_days'));
    expect((await screen.findAllByTestId('sh-row')).length).toBeGreaterThan(0);
  });

  it('exports the change log as CSV (SET-DEEP-28)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderSettings('/admin/settings/data/training');
    await screen.findByTestId('page-training-mode');
    await u.click(await screen.findByTestId('sh-open'));
    await screen.findAllByTestId('sh-row');
    let blob: Blob | null = null;
    URL.createObjectURL = (b: Blob | MediaSource) => { blob = b as Blob; return 'blob:x'; };
    URL.revokeObjectURL = () => undefined;
    await u.click(screen.getByTestId('sh-export'));
    const text = await (blob as unknown as Blob).text();
    expect(text).toContain('When,Who,Reason,Field,Before,After');
    expect(text.split('\n').length).toBeGreaterThan(1);
  });

  it('the Security tab shows history and offers restore through the setting\u2019s own save', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderSettings('/admin/settings/security/locks');
    await u.click(await screen.findByTestId('sh-open'));
    await screen.findByTestId('sh-panel');
    expect((await screen.findAllByTestId(/^sh-restore-/)).length).toBeGreaterThan(0);
    await u.click((await screen.findAllByTestId(/^sh-restore-/))[0]);
    expect(await screen.findByTestId('sh-diff')).toBeInTheDocument();
    await u.type(await screen.findByTestId('sh-dialog-reason'), 'Back to sharing locked');
    await u.click(screen.getByTestId('sh-dialog-submit'));
    await waitFor(async () => expect(await api.get('/settings/security-locks')).toMatchObject({ block_public_sharing: true }));
    await api.put('/settings/security-locks', { version: (await api.get<{ version: number }>('/settings/security-locks')).version, body: { block_public_sharing: false, disable_export: false, reason: 'Reset after test' } });
  });

  it('the settings page saves with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderSettings('/admin/settings/screens/history');
    await screen.findByTestId('page-sh-settings');
    await u.click(screen.getByTestId('sh-restore-on'));
    await u.click(screen.getByTestId('sh-save'));
    await u.type(await screen.findByTestId('sh-dialog-settings-reason'), 'Restore paused');
    await u.click(screen.getByTestId('sh-dialog-settings-submit'));
    await waitFor(async () => expect((await api.get<{ restore: boolean }>('/settings/setting-history')).restore).toBe(false));
  });
});
