import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';

/** Settings editable-values audit (migration 4003): Settings > Data > Other settings. Eleven cards, one audited door each. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/other' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const cards = ['digest', 'roles', 'forms', 'master_status', 'trip', 'om', 'tz', 'excl', 'amap', 'afull', 'alead', 'xlink', 'mcap'];

describe('settings other (editable-values audit)', () => {
  it('shows the eleven cards with their seeded values and a save on each', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('page-settings-other')).toBeInTheDocument();
    for (const c of cards) expect(screen.getByTestId(`other-card-${c}`)).toBeInTheDocument();
    expect(screen.getByTestId('other-digest-days')).toHaveValue('3');
    expect(screen.getByTestId('other-roles-items')).toHaveValue('PM');
    expect(screen.getByTestId('other-forms-DN')).toHaveValue('3');
    expect(screen.getByTestId('other-ms-open')).toHaveValue('Active');
    expect(screen.getByTestId('other-save-forms-DN')).toBeInTheDocument();
    expect(screen.getByTestId('other-tz-value')).toHaveValue('Africa/Tripoli');
    expect(screen.getByTestId('other-excl-value')).toBeChecked();
    expect(screen.getByTestId('other-afull-items')).toHaveValue('PM');
    expect(screen.getByTestId('other-alead-items')).toHaveValue('RFD_ACQ_TL\nCW_TL\nTE_TL');
    expect(screen.getByTestId('other-xlink-value')).toHaveValue('7');
    expect(screen.getByTestId('other-mcap-value')).toHaveValue('20');
  }, 30_000);

  it('saves the security knobs with a reason and refuses out-of-range', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const days = await screen.findByTestId('other-xlink-value');
    await u.clear(days);
    await u.type(days, '14');
    await u.click(screen.getByTestId('other-save-xlink'));
    await u.type(screen.getByTestId('other-dialog-reason'), 'Two weeks for the audit');
    await u.click(screen.getByTestId('other-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ export_link_days: number }>('/settings/gap-settings')).export_link_days).toBe(14));
    const cap = screen.getByTestId('other-mcap-value');
    await u.clear(cap);
    await u.type(cap, '0');
    expect(screen.getByTestId('other-save-mcap')).toBeDisabled();
  }, 30_000);

  it('saves the audit-visibility keys with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const items = await screen.findByTestId('other-afull-items');
    await u.clear(items);
    await u.type(items, 'PM\nQA');
    await u.click(screen.getByTestId('other-save-afull'));
    await u.type(screen.getByTestId('other-dialog-reason'), 'QA reads the log too');
    await u.click(screen.getByTestId('other-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ audit_full_reader_roles: string[] }>('/settings/gap-settings')).audit_full_reader_roles).toEqual(['PM', 'QA']));
    const map = screen.getByTestId('other-amap-items');
    await u.clear(map);
    await u.type(map, 'task=sites');
    await u.click(screen.getByTestId('other-save-amap'));
    await u.type(screen.getByTestId('other-dialog-reason'), 'Tasks belong to sites');
    await u.click(screen.getByTestId('other-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ audit_entity_modules: Record<string, string> }>('/settings/gap-settings')).audit_entity_modules).toEqual({ task: 'sites' }));
  }, 30_000);

  it('saves the time zone and the override switch; an unknown zone is refused', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const tz = await screen.findByTestId('other-tz-value');
    await u.clear(tz);
    await u.type(tz, 'Mars/Olympus');
    await u.click(screen.getByTestId('other-save-tz'));
    await u.type(screen.getByTestId('other-dialog-reason'), 'Try a bad zone');
    await u.click(screen.getByTestId('other-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('other-dialog')).toBeInTheDocument());
    expect((await api.get<{ calc_timezone: string }>('/settings/gap-settings')).calc_timezone).toBe('Africa/Tripoli');
  }, 30_000);

  it('turns the override exclusion off with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('other-excl-value'));
    await u.click(screen.getByTestId('other-save-excl'));
    await u.type(screen.getByTestId('other-dialog-reason'), 'Show override tasks');
    await u.click(screen.getByTestId('other-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ exclude_overrides: boolean }>('/settings/gap-settings')).exclude_overrides).toBe(false));
  }, 30_000);

  it('saves a form blank-row count with a reason and the list card; the reason is mandatory', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const rows = await screen.findByTestId('other-forms-DN');
    await u.clear(rows);
    await u.type(rows, '5');
    await u.click(screen.getByTestId('other-save-forms-DN'));
    await u.click(screen.getByTestId('other-dialog-submit'));
    expect((await api.get<{ form_blank_rows: { DN: number } }>('/settings/gap-settings')).form_blank_rows.DN).toBe(3);
    await u.type(screen.getByTestId('other-dialog-reason'), 'Longer DN forms');
    await u.click(screen.getByTestId('other-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ form_blank_rows: { DN: number } }>('/settings/gap-settings')).form_blank_rows.DN).toBe(5));
    // a list card: one entry per line
    const items = screen.getByTestId('other-roles-items');
    await u.clear(items);
    await u.type(items, 'PM\nQA');
    await u.click(screen.getByTestId('other-save-roles'));
    await u.type(screen.getByTestId('other-dialog-reason'), 'QA enters too');
    await u.click(screen.getByTestId('other-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ manual_items_roles: string[] }>('/settings/gap-settings')).manual_items_roles).toEqual(['PM', 'QA']));
  }, 30_000);

  it('sends If-Match on the versioned cards: missing is 428, a stale version is 412', async () => {
    await signIn('pm');
    expect(await errCode(api.put('/settings/gap-settings/approval-digest', { body: { enabled: false, stale_days: 3, reason: 'try it' } }))).toBe('428:precondition_required');
    expect(await errCode(api.put('/settings/gap-settings/approval-digest', { version: 999, body: { enabled: false, stale_days: 3, reason: 'try it' } }))).toBe('412:precondition_failed');
    expect(await errCode(api.put('/settings/gap-settings/trip-settings', { body: { red_after_days: 2, escalate_en: 'e', escalate_ar: 'a', reason: 'try it' } }))).toBe('428:precondition_required');
    const d = await api.get<{ approval_digest: { version: number }; trip_settings: { version: number } }>('/settings/gap-settings');
    expect(await errCode(api.put('/settings/gap-settings/approval-digest', { version: d.approval_digest.version, body: { enabled: false, stale_days: 5, reason: 'turn off' } }))).toBeNull();
    const after = await api.get<{ approval_digest: { enabled: boolean; stale_days: number; version: number } }>('/settings/gap-settings');
    expect(after.approval_digest).toMatchObject({ enabled: false, stale_days: 5, version: d.approval_digest.version + 1 });
  }, 30_000);

  it('refuses a closed body, a bad range and a non-administrator', async () => {
    await signIn('pm');
    expect(await errCode(api.put('/settings/gap-settings/form-blank-rows', { body: { form: 'DN', rows: 3, reason: 'try', extra: 1 } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/gap-settings/form-blank-rows', { body: { form: 'DN', rows: 21, reason: 'try' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/gap-settings/form-blank-rows', { body: { form: 'XX', rows: 3, reason: 'try' } }))).toBe('422:validation_failed');
    await signIn('engineer');
    expect(await errCode(api.get('/settings/gap-settings'))).toBe('403:action_forbidden');
    expect(await errCode(api.put('/settings/gap-settings/om-team-assigned', { body: { assigned: true, reason: 'try it' } }))).toBe('403:action_forbidden');
  }, 30_000);

  it('every settingsOther key has an English and an Arabic text, and the section is labelled', () => {
    const enKeys = Object.keys((en as unknown as { settingsOther: Record<string, string> }).settingsOther).sort();
    const arKeys = Object.keys((ar as unknown as { settingsOther: Record<string, string> }).settingsOther).sort();
    expect(arKeys).toEqual(enKeys);
    const enSettings = en as unknown as { settings: Record<string, string> };
    const arSettings = ar as unknown as { settings: Record<string, string> };
    expect(enSettings.settings.section_data_other).toBeTruthy();
    expect(arSettings.settings.section_data_other).toBeTruthy();
  });
});
