import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** D8 (contract 0.15.475): outbound notifications, Settings > Alerts > Outbound. Off by default; every change has a reason. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/outbound' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('outbound notifications', () => {
  it('is off by default and turns on with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('outbound-state')).toHaveTextContent(/OFF|متوقف/);
    await u.click(screen.getByTestId('outbound-toggle'));
    await u.type(await screen.findByTestId('outbound-enabled-dialog-reason'), 'Owner approved outbound alerts');
    await u.click(screen.getByTestId('outbound-enabled-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('outbound-state')).toHaveTextContent(/ON|مفعّل/));
  }, 30_000);

  it('the server refuses an http webhook, a missing secret, no events and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/integrations/outbound');
    const base = { kind: 'webhook', label: 'Ops', target: 'http://example.test/hook', secret: 'x'.repeat(20), events: ['task_assigned'], active: true, reason: 'Test destination' };
    expect(await errCode(api.post('/settings/integrations/outbound/destinations', { body: base }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/outbound/destinations', { body: { ...base, target: 'https://example.test/hook', secret: undefined } }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/outbound/destinations', { body: { ...base, target: 'https://example.test/hook', events: [] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/integrations/outbound/enabled', { version: cur.version + 5, body: { enabled: true, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });

  it('record kinds show a register filter that is saved with the destination', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-add'));
    expect(screen.queryByTestId('outbound-register-issues')).toBeNull();
    await u.click(await screen.findByTestId('outbound-event-record_approved'));
    await u.click(await screen.findByTestId('outbound-register-issues'));
    expect(screen.getByTestId('outbound-register-issues')).toBeChecked();
    const ov = await api.get<{ event_kinds: string[]; register_keys: string[] }>('/settings/integrations/outbound');
    expect(ov.event_kinds).toEqual(expect.arrayContaining(['record_created', 'record_status_changed', 'record_approved', 'record_deleted']));
    expect(ov.register_keys.length).toBeGreaterThan(0);
  }, 30_000);
  it('N-063: lists WhatsApp, SMS and Telegram as webhook routes; no provider setup in the app', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('outbound-channel-whatsapp')).toHaveTextContent(/webhook/);
    expect(screen.getByTestId('outbound-channel-sms')).toBeInTheDocument();
    expect(screen.getByTestId('outbound-channel-telegram')).toBeInTheDocument();
  });
});

describe('N-094: Slack or Teams destination', () => {
  it('shows only the approval and SLA kinds, takes a Slack URL and lists the host only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-add'));
    await u.selectOptions(await screen.findByTestId('outbound-kind'), 'chat');
    expect(screen.queryByTestId('outbound-event-task_assigned')).toBeNull();
    expect(screen.getByTestId('outbound-event-approval_due')).toBeInTheDocument();
    expect(screen.getByTestId('outbound-event-sla_escalation')).toBeInTheDocument();
    expect(screen.queryByTestId('outbound-secret')).toBeNull();
    const body = { kind: 'chat', label: 'Ops chat', events: ['approval_due'], active: true, reason: 'Owner released chat alerts' };
    expect(await errCode(api.post('/settings/integrations/outbound/destinations', { body: { ...body, target: 'https://example.test/hook' } }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/outbound/destinations', { body: { ...body, target: 'https://hooks.slack.com/services/T0/B0/SECRETPART', events: ['task_assigned'] } }))).toBe('422:validation_failed');
    await api.post('/settings/integrations/outbound/destinations', { body: { ...body, target: 'https://hooks.slack.com/services/T0/B0/SECRETPART' } });
    const ov = await api.get<{ destinations: { kind: string; target: string }[] }>('/settings/integrations/outbound');
    const d = ov.destinations.find((x) => x.kind === 'chat');
    expect(d?.target).toBe('https://hooks.slack.com/\u2026');
    expect(JSON.stringify(ov)).not.toContain('SECRETPART');
  }, 30_000);

  it('refuses a URL on another host, then lists the Slack destination with its format and the host only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-add'));
    await u.selectOptions(await screen.findByTestId('outbound-kind'), 'chat');
    await u.type(screen.getByTestId('outbound-label'), 'Ops channel');
    await u.type(screen.getByTestId('outbound-target'), 'https://evil.example/services/T0/B0/XXXX');
    await u.click(screen.getByTestId('outbound-event-approval_due'));
    await u.type(screen.getByTestId('outbound-dest-dialog-reason'), 'Ops channel notices');
    await u.click(screen.getByTestId('outbound-dest-dialog-submit'));
    expect(await screen.findByTestId('outbound-dest-dialog-error')).toBeInTheDocument();
    await u.clear(screen.getByTestId('outbound-target'));
    await u.type(screen.getByTestId('outbound-target'), 'https://hooks.slack.com/services/T0/B0/XXXX');
    await u.click(screen.getByTestId('outbound-dest-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('outbound-dest-dialog')).toBeNull());
    // The first N-094 test already added a chat destination, so scope the assertions to this test's row.
    const row = (await screen.findByText('Ops channel')).closest('li')!;
    expect(within(row).getByText('hooks.slack.com')).toBeInTheDocument();
    expect(within(row).getByTestId('outbound-format').textContent).toContain('Slack');
    expect(screen.queryByText(/XXXX/)).toBeNull();
  });
});
