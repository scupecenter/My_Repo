import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/**
 * Migration 9623: the notification policy matrix has all eight channels (in-app, email, sms, whatsapp, telegram,
 * web push, webhook, chat), every row carries the record it notifies about, and every channel has a complete settings
 * surface that is present but off by default — email (SMTP) and web push (VAPID) activate from Settings
 * (migration 12412) and delete completely from the same screens, SMS/WhatsApp/Telegram on the Outbound channels card.
 */
const policy = () =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/policy' });
const mail = () =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/mail' });
const push = () =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/push' });

const MAIL_OFF = { enabled: false, state: 'disabled', settings: null, verified_at: null, counts: { queued: 0, retrying: 0, sending: 0, dead: 0, dead_24h: 0, sent_24h: 0, logged_24h: 3, suppressed_24h: 0 }, last_sent_at: null, last_error: null };

describe('Settings > Alerts > Policy: the complete options matrix', () => {
  it('every type has all eight channel switches, the six new ones off by default, and a record link', async () => {
    await signIn('pm');
    policy();
    const row = await screen.findByTestId('np-row-task_rejected');
    for (const ch of ['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat']) {
      expect(within(row).getByTestId(`np-ch-task_rejected-${ch}`)).toBeInTheDocument();
    }
    expect(within(row).getByTestId('np-ch-task_rejected-in_app')).toBeChecked();
    for (const ch of ['sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat']) {
      expect(within(row).getByTestId(`np-ch-task_rejected-${ch}`)).not.toBeChecked();
    }
    expect(screen.getByTestId('np-record-task_rejected')).toHaveTextContent('Task');
    expect(screen.getByTestId('np-record-task_rejected')).toHaveTextContent('/tasks/{id}');
    expect(screen.getByTestId('np-matrix-chat-note')).toHaveTextContent('Slack');
    const u = userEvent.setup();
    await u.click(within(row).getByTestId('np-ch-task_rejected-sms'));
    expect(within(row).getByTestId('np-ch-task_rejected-sms')).toBeChecked();
  });
});

describe('Settings > Alerts > Mail: the complete email (SMTP) settings', () => {
  it('shows every SMTP field off and unconfigured, checks the values, and the test mail answers mail_not_configured', async () => {
    server.use(http.get(`${API_BASE}/admin/mail/status`, () => HttpResponse.json(MAIL_OFF)));
    server.use(http.post(`${API_BASE}/admin/mail/test`, () => HttpResponse.json({ type: 'about:blank', status: 422, code: 'mail_not_configured', title: 'Mail not configured', detail: 'SMTP is not configured on the server.' }, { status: 422 })));
    await signIn('pm');
    mail();
    const sec = await screen.findByTestId('email-channel-settings');
    expect(within(sec).getByTestId('email-channel-state')).toHaveTextContent(/off/i);
    for (const id of ['emailchan-host', 'emailchan-port', 'emailchan-tls', 'emailchan-username', 'emailchan-password', 'emailchan-from', 'emailchan-verify-cert']) {
      expect(within(sec).getByTestId(id)).toBeInTheDocument();
    }
    const u = userEvent.setup();
    await u.type(within(sec).getByTestId('emailchan-host'), 'smtp.example.com');
    await u.type(within(sec).getByTestId('emailchan-port'), '587');
    await u.type(within(sec).getByTestId('emailchan-from'), 'noreply@example.com');
    await u.type(within(sec).getByTestId('emailchan-reason'), 'store the SMTP settings');
    await u.click(within(sec).getByTestId('emailchan-check'));
    expect(await within(sec).findByTestId('emailchan-checked')).toBeInTheDocument();
    await u.click(within(sec).getByTestId('emailchan-test'));
    expect(await within(sec).findByTestId('emailchan-test-error')).toHaveTextContent(/not configured/i);
  });

  it('deletes the SMTP settings completely from the screen after an explicit confirm', async () => {
    server.use(http.get(`${API_BASE}/admin/mail/status`, () => HttpResponse.json(MAIL_OFF)));
    const bodies: Record<string, unknown>[] = [];
    server.use(http.put(`${API_BASE}/admin/mail/transport`, async ({ request }) => {
      const b = await request.json() as Record<string, unknown>;
      bodies.push(b);
      return HttpResponse.json({ channel: 'smtp', enabled: false, config: {}, has_secret: false, version: 3, updated_at: null, effective_enabled: false, activation_gate: 'settings' });
    }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await signIn('pm');
    mail();
    const sec = await screen.findByTestId('email-channel-settings');
    const u = userEvent.setup();
    await u.type(within(sec).getByTestId('emailchan-host'), 'smtp.example.com');
    await u.type(within(sec).getByTestId('emailchan-reason'), 'delete the SMTP settings');
    await u.click(within(sec).getByTestId('emailchan-delete'));
    expect(confirm).toHaveBeenCalledOnce();
    expect(bodies).toEqual([{ enabled: false, reason: 'delete the SMTP settings', version: 1, clear_secret: true, config: {} }]);
    expect(within(sec).getByTestId('emailchan-host')).toHaveValue('');
    confirm.mockRestore();
  });
});

describe('Settings > Alerts > Web push: the complete VAPID settings', () => {
  it('shows the VAPID fields off and unconfigured, and checks the keys', async () => {
    server.use(http.get(`${API_BASE}/admin/web-push`, () => HttpResponse.json({ enabled: false, subscriptions: 0, users: 0, last_pushed_at: null })));
    await signIn('pm');
    push();
    expect(await screen.findByTestId('wps-off')).toBeInTheDocument();
    const sec = screen.getByTestId('wps-vapid');
    for (const id of ['wps-public-key', 'wps-private-key', 'wps-subject']) {
      expect(within(sec).getByTestId(id)).toBeInTheDocument();
    }
    const u = userEvent.setup();
    await u.type(within(sec).getByTestId('wps-public-key'), 'B'.repeat(87));
    await u.type(within(sec).getByTestId('wps-private-key'), 'C'.repeat(43));
    await u.type(within(sec).getByTestId('wps-subject'), 'mailto:admin@example.com');
    await u.type(within(sec).getByTestId('wps-reason'), 'store the VAPID settings');
    await u.click(within(sec).getByTestId('wps-check'));
    expect(await within(sec).findByTestId('wps-checked')).toBeInTheDocument();
  });
});

describe('Settings > Alerts > Mail: email templates (12413)', () => {
  it('lists a template per kind, previews the wrap, saves an edit and restores the default', async () => {
    await signIn('pm');
    mail();
    const sec = await screen.findByTestId('mail-templates');
    const kind = await within(sec).findByTestId('mailtpl-kind');
    expect(kind).toHaveValue('connect.external_digest');
    expect(within(sec).getByTestId('mailtpl-subject')).toHaveValue('{{subject}}');
    expect(within(sec).getByTestId('mailtpl-body')).toHaveValue('{{body}}');
    const u = userEvent.setup();
    await u.selectOptions(kind, 'export_ready');
    fireEvent.change(within(sec).getByTestId('mailtpl-subject'), { target: { value: '[Reports] {{subject}}' } });
    expect(within(sec).getByTestId('mailtpl-preview-subject')).toHaveTextContent('[Reports] Sample subject');
    await u.type(within(sec).getByTestId('mailtpl-reason'), 'brand the export mail');
    await u.click(within(sec).getByTestId('mailtpl-save'));
    expect(await within(sec).findByTestId('mailtpl-subject')).toHaveValue('[Reports] {{subject}}');
    await u.click(within(sec).getByTestId('mailtpl-reset'));
    expect(await within(sec).findByTestId('mailtpl-subject')).toHaveValue('{{subject}}');
  });
});
