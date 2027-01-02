import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { CalendarConfirmation, Holiday, HolidaySummary, MailNotificationKinds } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Settings screens of Q440 (confirm the official calendar) and Q441 (the mail notification kinds), contract 0.14.2. */
const stepUpDone = () => api.post('/__mock/step-up');
const settings = (tab: string, opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: `/admin/settings/${tab}`, ...opts });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const errBody = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => e.problem.errors ?? []);
const reasonAndSave = async (u: ReturnType<typeof userEvent.setup>, dlg: string, reason = 'The ministry announced the dates') => {
  await u.type(await screen.findByTestId(`${dlg}-reason`), reason);
  await u.click(screen.getByTestId(`${dlg}-submit`));
};
/** Confirms every tentative holiday through the API, so that the calendar can be confirmed. */
async function confirmAllTentative(): Promise<void> {
  const list = await api.get<{ items: Holiday[] }>('/settings/holidays');
  for (const h of list.items.filter((x) => x.tentative)) {
    await api.post(`/settings/holidays/${h.id}/confirm`, { version: h.version, body: { reason: 'Official announcement' } });
  }
}

describe('Q440: confirm the official calendar (Settings, Work calendar)', () => {
  it('shows the banner and what blocks the confirmation; the button is off while a holiday is tentative', async () => {
    await signIn('pm');
    settings('calendar');
    expect(await screen.findByTestId('cal-not-confirmed')).toHaveTextContent('not confirmed');
    expect(screen.getByTestId('cal-banner-official')).toBeInTheDocument();
    expect(screen.getByTestId('cal-blockers')).toHaveTextContent(/still tentative/);
    expect(screen.getByTestId('cal-confirm-official')).toBeDisabled();
  });

  it('confirms with a reason: the banner goes, who and when are shown; then withdraws it and the banner returns', async () => {
    await signIn('pm');
    await confirmAllTentative();
    const u = userEvent.setup();
    settings('calendar');
    const btn = await screen.findByTestId('cal-confirm-official');
    await waitFor(() => expect(btn).toBeEnabled());
    expect(screen.queryByTestId('cal-blockers')).toBeNull();
    await u.click(btn);
    await u.click(await screen.findByTestId('cal-official-dialog-submit'));
    expect(await screen.findByTestId('cal-official-dialog-reason-error')).toBeInTheDocument();   // a reason is required
    await reasonAndSave(u, 'cal-official-dialog');
    expect(await screen.findByTestId('cal-confirmed-info')).toHaveTextContent(/Confirmed by .*\(1001\)/);
    await waitFor(() => expect(screen.queryByTestId('cal-banner-official')).toBeNull());
    const sum = (await api.get<{ summary: HolidaySummary }>('/settings/holidays')).summary;
    expect(sum).toMatchObject({ official_calendar_pending: false, official_confirmed_by: { employee_id: '1001' } });
    expect(sum.official_confirmed_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    await u.click(await screen.findByTestId('cal-unconfirm-official'));
    await reasonAndSave(u, 'cal-official-dialog', 'A date was announced again');
    expect(await screen.findByTestId('cal-banner-official')).toBeInTheDocument();
    expect(screen.getByTestId('cal-not-confirmed')).toBeInTheDocument();
  });

  it('the API asks for If-Match and a reason, refuses a stale version, a repeated state and a confirmation that is blocked; a user without the right gets 403', async () => {
    await signIn('pm');
    const cur = await api.get<CalendarConfirmation>('/settings/calendar-confirmation');
    expect(cur).toMatchObject({ confirmed: false, can_edit: true });
    expect(cur.blockers.map((b) => b.code)).toContain('tentative_remaining');
    expect(await errCode(api.put('/settings/calendar-confirmation', { body: { confirmed: true, reason: 'No tag here' } }))).toBe('428:precondition_required');
    expect(await errCode(api.put('/settings/calendar-confirmation', { version: cur.version + 7, body: { confirmed: true, reason: 'Stale tag here' } }))).toBe('412:precondition_failed');
    expect(await errCode(api.put('/settings/calendar-confirmation', { version: cur.version, body: { confirmed: true } }))).toBe('422:validation_failed');
    expect(await errBody(api.put('/settings/calendar-confirmation', { version: cur.version, body: { confirmed: true, reason: 'Too early for this' } })))
      .toEqual(expect.arrayContaining([expect.objectContaining({ path: '/confirmed', code: 'tentative_remaining' })]));
    expect(await errCode(api.put('/settings/calendar-confirmation', { version: cur.version, body: { confirmed: false, reason: 'Already not confirmed' } }))).toBe('409:invalid_transition');
    await signIn('engineer');
    const mine = await api.get<CalendarConfirmation>('/settings/calendar-confirmation');
    expect(mine.can_edit).toBe(false);
    expect(await errCode(api.put('/settings/calendar-confirmation', { version: mine.version, body: { confirmed: true, reason: 'I am not allowed' } }))).toBe('403:action_forbidden');
  });

  it('a user without the right sees the state but no button', async () => {
    await signIn('engineer');
    settings('calendar');
    expect(await screen.findByTestId('cal-confirmation')).toBeInTheDocument();
    expect(screen.queryByTestId('cal-confirm-official')).toBeNull();
    expect(screen.queryByTestId('cal-unconfirm-official')).toBeNull();
  });

  it('is in Arabic when the locale is Arabic', async () => {
    await signIn('pm');
    settings('calendar', { locale: 'ar' });
    expect(await screen.findByTestId('cal-not-confirmed')).toHaveTextContent('التقويم الرسمي غير مؤكَّد');
    expect(screen.getByTestId('cal-confirm-official')).toHaveTextContent('تأكيد التقويم الرسمي');
  });
});

describe('Q441: the mail notification kinds (Settings, Mail kinds)', () => {
  it('is a System Admin tab: the checklist lists the kinds of the code and marks the six go-live kinds as recommended', async () => {
    await signIn('pm');
    settings('documents/mail');
    expect(await screen.findByTestId('page-mail-kinds')).toBeInTheDocument();
    expect(screen.getByTestId('settings-section-alerts-mail')).toHaveTextContent('Mail kinds');
    const six = ['task_assigned', 'register_assigned', 'snag_review', 'task_rejected', 'register_rejected', 'snag_rejected'];
    for (const k of six) expect(screen.getByTestId(`mail-kind-recommended-${k}`)).toHaveTextContent('Recommended');
    expect(screen.queryByTestId('mail-kind-recommended-mention')).toBeNull();
    expect(screen.getByTestId('mail-kind-mention')).not.toBeChecked();
    expect(screen.queryByTestId('mail-kind-security_alert')).toBeNull();                   // reserved kinds are not offered
    expect(screen.getByTestId('mail-kinds-save')).toBeDisabled();
  });

  it('selects the six recommended kinds, saves with a reason and a step-up, and the checklist keeps them', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    settings('documents/mail');
    await u.click(await screen.findByTestId('mail-kinds-recommended'));
    expect(screen.getByTestId('mail-kind-task_assigned')).toBeChecked();
    expect(screen.getByTestId('mail-kinds-save')).toBeEnabled();
    await u.click(screen.getByTestId('mail-kind-mention'));
    await u.click(screen.getByTestId('mail-kind-mention'));                                  // off again
    await u.click(screen.getByTestId('mail-kinds-save'));
    await stepUpDone();
    await reasonAndSave(u, 'mail-kinds-dialog', 'Go-live list (Q250)');
    await waitFor(() => expect(screen.getByTestId('mail-kinds-save')).toBeDisabled());
    const saved = await api.get<MailNotificationKinds>('/settings/mail-notification-kinds');
    expect(saved.kinds).toEqual(['register_assigned', 'register_rejected', 'snag_rejected', 'snag_review', 'task_assigned', 'task_rejected']);
    expect(screen.getByTestId('mail-kind-snag_review')).toBeChecked();
    expect(screen.getByTestId('mail-kind-mention')).not.toBeChecked();
  });

  it('the API refuses unknown and reserved kinds, duplicates, a stale version and a missing step-up; everybody but a System Admin gets 403', async () => {
    await signIn('pm');
    const cur = await api.get<MailNotificationKinds>('/settings/mail-notification-kinds');
    expect(cur.catalogue.filter((c) => c.recommended)).toHaveLength(6);
    expect(await errCode(api.put('/settings/mail-notification-kinds', { version: cur.version, body: { kinds: ['task_assigned'], reason: 'No step-up yet' } }))).toBe('401:step_up_required');
    await stepUpDone();
    expect(await errCode(api.put('/settings/mail-notification-kinds', { body: { kinds: ['task_assigned'], reason: 'No tag here' } }))).toBe('428:precondition_required');
    expect(await errCode(api.put('/settings/mail-notification-kinds', { version: cur.version + 9, body: { kinds: ['task_assigned'], reason: 'Stale tag here' } }))).toBe('412:precondition_failed');
    const errs = await errBody(api.put('/settings/mail-notification-kinds', { version: cur.version, body: { kinds: ['task_assigned', 'made_up', 'security_alert', 'integrity_head', 'task_assigned'], reason: 'A mixed list' } }));
    expect(errs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '/kinds/1', code: 'unknown_kind' }), expect.objectContaining({ path: '/kinds/2', code: 'reserved_kind' }),
      expect.objectContaining({ path: '/kinds/3', code: 'reserved_kind' }), expect.objectContaining({ path: '/kinds/4', code: 'duplicate' }),
    ]));
    await signIn('engineer');
    expect(await errCode(api.get('/settings/mail-notification-kinds'))).toBe('403:action_forbidden');
    expect(await errCode(api.put('/settings/mail-notification-kinds', { version: 1, body: { kinds: [], reason: 'Not an admin' } }))).toBe('403:action_forbidden');
  });

  it('the mail policy: defaults keep today (internal only), the API validates, saves with step-up, and only a System Admin reads it', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; mode: string; internal_domains: string[]; version: number; catalogue: { kind: string }[] }>('/settings/mail-policy');
    expect(cur).toMatchObject({ enabled: true, mode: 'internal_only', internal_domains: [] });
    expect(cur.catalogue.map((c) => c.kind)).toEqual(expect.arrayContaining(['expiry_radar', 'approval_digest', 'weekly_digest']));
    const ok = { enabled: true, mode: 'internal_external', internal_domains: ['example.com'], kinds: { expiry_radar: { enabled: true, mode: 'internal_only' } } };
    expect(await errCode(api.put('/settings/mail-policy', { version: cur.version, body: { ...ok, reason: 'No step-up yet' } }))).toBe('401:step_up_required');
    await stepUpDone();
    const errs = await errBody(api.put('/settings/mail-policy', { version: cur.version, body: { ...ok, mode: 'all', internal_domains: ['Bad Domain'], kinds: { made_up: { enabled: true, mode: 'inherit' } }, reason: 'A bad policy' } }));
    expect(errs).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/mode' }), expect.objectContaining({ path: '/internal_domains/0' }), expect.objectContaining({ path: '/kinds/made_up', code: 'unknown_kind' })]));
    const saved = await api.put<{ mode: string; version: number }>('/settings/mail-policy', { version: cur.version, body: { ...ok, reason: 'Allow outside mail' } });
    expect(saved).toMatchObject({ mode: 'internal_external', version: cur.version + 1 });
    await signIn('engineer');
    expect(await errCode(api.get('/settings/mail-policy'))).toBe('403:action_forbidden');
  });

  it('approval limits: empty by default, validated, saved with step-up, read by everyone, written by a System Admin only', async () => {
    await signIn('pm');
    const cur = await api.get<{ rows: unknown[]; version: number; can_edit: boolean }>('/settings/approvals/limits');
    expect(cur).toMatchObject({ rows: [], can_edit: true });
    const row = { register_key: 'permits_hse', role: 'Safety Officer', level: 1, max_amount: 5000, amount_field: 'amount' };
    expect(await errCode(api.put('/settings/approvals/limits', { version: cur.version, body: { rows: [row], reason: 'No step-up yet' } }))).toBe('401:step_up_required');
    await stepUpDone();
    const errs = await errBody(api.put('/settings/approvals/limits', { version: cur.version, body: { rows: [{ ...row, level: 9, max_amount: -1 }], reason: 'A bad limit' } }));
    expect(errs).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/rows/0/level' }), expect.objectContaining({ path: '/rows/0/max_amount' })]));
    const saved = await api.put<{ rows: unknown[]; version: number }>('/settings/approvals/limits', { version: cur.version, body: { rows: [row], reason: 'Set a first limit' } });
    expect(saved).toMatchObject({ rows: [row], version: cur.version + 1 });
    await signIn('engineer');
    expect(await api.get('/settings/approvals/limits')).toMatchObject({ can_edit: false });
  });

  it('reports to company contacts: off by default, saved by an admin with step-up, then preview shows the exact text and sending needs the confirm', async () => {
    const party = '5a3d0c10-0000-4000-8000-0000000000aa';
    const off = await api.get<{ enabled: boolean; contacts: { id: string }[] }>('/reports/company-contacts/options', { query: { party_id: party } });
    expect(off).toMatchObject({ enabled: false, contacts: [] });
    expect(await errCode(api.post('/reports/company-contacts/preview', { body: { party_id: party, report: 'company_score', contact_ids: ['x'] } }))).toBe('409:feature_off');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/report-contacts');
    expect(cur.enabled).toBe(false);
    expect(await errCode(api.put('/settings/report-contacts', { version: cur.version, body: { enabled: true, reports: ['company_score'], reason: 'No step-up yet' } }))).toBe('401:step_up_required');
    await api.put('/settings/report-contacts', { version: cur.version, body: { enabled: true, reports: ['company_score'], reason: 'Share scores with contractors' } });
    const on = await api.get<{ enabled: boolean; contacts: { id: string; email: string }[] }>('/reports/company-contacts/options', { query: { party_id: party } });
    expect(on.enabled).toBe(true);
    const req = { party_id: party, report: 'company_score', contact_ids: on.contacts.map((c) => c.id) };
    const pv = await api.post<{ body: string; recipients: { email: string }[] }>('/reports/company-contacts/preview', { body: req });
    expect(pv.recipients.map((r) => r.email)).toEqual(on.contacts.map((c) => c.email));
    expect(await errBody(api.post('/reports/company-contacts/send', { body: req }))).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/confirm' })]));
    expect(await api.post('/reports/company-contacts/send', { body: { ...req, confirm: true } })).toMatchObject({ sent: 1 });
    expect(await errBody(api.post('/reports/company-contacts/preview', { body: { ...req, format: 'pdf' } }))).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/format', code: 'attachments_off' })]));
    const now = await api.get<{ version: number }>('/settings/report-contacts');
    expect(await errBody(api.put('/settings/report-contacts', { version: now.version, body: { enabled: true, reports: ['company_score'], max_attachment_kb: 5, reason: 'Too small a limit' } }))).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/max_attachment_kb' })]));
    expect(await errBody(api.put('/settings/report-contacts', { version: now.version, body: { enabled: true, reports: ['company_score'], allowed_types: ['pdf', 'exe'], reason: 'Executables stay off' } }))).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/allowed_types/1', code: 'unknown_type' })]));
    await api.put('/settings/report-contacts', { version: now.version, body: { enabled: true, reports: ['company_score'], attachments_enabled: true, allowed_types: ['pdf'], max_attachment_kb: 2048, reason: 'Allow the PDF form' } });
    const pdf = await api.post<{ format: string; attachment: { filename: string } | null }>('/reports/company-contacts/preview', { body: { ...req, format: 'pdf' } });
    expect(pdf).toMatchObject({ format: 'pdf', attachment: { filename: 'performance-report.pdf' } });
    expect(await errCode(api.get('/settings/report-contacts'))).toBe('403:action_forbidden');

  it('the tab is hidden from a user who is not a System Admin', async () => {
    await signIn('engineer');
    settings('calendar');
    expect(await screen.findByTestId('page-settings')).toBeInTheDocument();
    expect(screen.getByTestId('settings-tab-sla')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('settings-section-alerts-mail')).toBeNull());
  });

  it('is in Arabic when the locale is Arabic', async () => {
    await signIn('pm');
    settings('documents/mail', { locale: 'ar' });
    expect(await screen.findByTestId('page-mail-kinds')).toHaveTextContent('أنواع الإشعارات المرسلة بالبريد');
    expect(screen.getByTestId('mail-kind-recommended-task_assigned')).toHaveTextContent('موصى به');
    expect(screen.getByTestId('settings-section-alerts-mail')).toHaveTextContent('أنواع البريد');
  });
});

describe('ENG-28: the shared calendar engine switch (Settings, Work calendar)', () => {
  it('is off by default, needs If-Match and a reason, and turns on with a reason', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/calendar/engine');
    expect(cur.enabled).toBe(false);
    expect(await errCode(api.put('/settings/calendar/engine', { body: { enabled: true, reason: 'No tag here' } }))).toBe('428:precondition_required');
    expect(await errCode(api.put('/settings/calendar/engine', { version: cur.version + 7, body: { enabled: true, reason: 'Stale tag here' } }))).toBe('412:precondition_failed');
    expect(await errCode(api.put('/settings/calendar/engine', { version: cur.version, body: { enabled: true } }))).toBe('422:validation_failed');
    const u = userEvent.setup();
    settings('calendar');
    expect(await screen.findByTestId('cal-engine-state')).toBeInTheDocument();
    await u.click(await screen.findByTestId('cal-engine-edit'));
    await reasonAndSave(u, 'cal-engine-dialog', 'Count holidays in escalation');
    await waitFor(() => expect(screen.getByTestId('cal-engine-edit')).toHaveTextContent(/off/i));
  });
});

describe('N-070: the tentative-holiday reminder days (Settings, Work calendar)', () => {
  it('shows the days, validates through the API, and saves them with a reason', async () => {
    await signIn('pm');
    const cur = await api.get<{ reminder_days: number }>('/settings/calendar/reminder-days');
    expect(cur.reminder_days).toBe(14);
    expect(await errCode(api.put('/settings/calendar/reminder-days', { body: { reminder_days: 10 } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/calendar/reminder-days', { body: { reminder_days: 0, reason: 'Too small here' } }))).toBe('422:validation_failed');
    const u = userEvent.setup();
    settings('calendar');
    expect(await screen.findByTestId('cal-reminder-days')).toHaveTextContent('14');
    await u.click(await screen.findByTestId('cal-reminder-edit'));
    const input = await screen.findByTestId('cal-reminder-input');
    await u.clear(input);
    await u.type(input, '21');
    await reasonAndSave(u, 'cal-reminder-dialog', 'Remind three weeks ahead');
    await waitFor(() => expect(screen.getByTestId('cal-reminder-days')).toHaveTextContent('21'));
  });
});
