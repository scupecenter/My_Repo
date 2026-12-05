import { screen, waitFor } from '@testing-library/react';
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
  it('N-063: every channel is off with no key; a channel is set up with a reason, the key stays write-only and the switch for the recipient shows only for numbers', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('outbound-channel-whatsapp')).toBeInTheDocument();
    for (const c of ['whatsapp', 'sms', 'telegram', 'mock']) expect(screen.getByTestId(`outbound-channel-state-${c}`)).toHaveTextContent(/Off|متوقفة/);
    await u.click(screen.getByTestId('outbound-channel-edit-telegram'));
    expect(screen.queryByTestId('outbound-channel-to-recipient')).toBeNull();
    expect(screen.queryByTestId('outbound-channel-sender')).toBeNull();
    await u.keyboard('{Escape}');
    await u.click(screen.getByTestId('outbound-channel-edit-sms'));
    expect(screen.getByTestId('outbound-channel-to-recipient')).not.toBeChecked();
    await u.type(screen.getByTestId('outbound-channel-sender'), 'Aljeel');
    await u.type(screen.getByTestId('outbound-channel-key'), 'ACabcdef12345678:token1234567890');
    await u.click(screen.getByTestId('outbound-channel-enabled'));
    await u.click(screen.getByTestId('outbound-channel-to-recipient'));
    await u.type(await screen.findByTestId('outbound-channel-dialog-reason'), 'Owner approved SMS');
    await u.click(screen.getByTestId('outbound-channel-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('outbound-channel-state-sms')).toHaveTextContent(/On|تعمل/));
    expect(screen.getByTestId('outbound-channel-state-sms')).toHaveTextContent(/Key saved|المفتاح محفوظ/);
    const ch = await api.get<{ channels: { channel: string; has_key: boolean; to_recipient: boolean }[] }>('/settings/integrations/outbound/channels');
    expect(ch.channels.find((c) => c.channel === 'sms')).toMatchObject({ has_key: true, to_recipient: true });
    expect(JSON.stringify(ch)).not.toContain('token1234567890');
    const mine = await api.get<{ version: number; recipient_channels: string[]; channel_optout: string[] }>('/me/notification-prefs');
    expect(mine.recipient_channels).toEqual(['sms']);
    expect(mine.channel_optout).toEqual([]);
    const after = await api.put<{ channel_optout: string[] }>('/me/notification-prefs', { version: mine.version, body: { channel_optout: ['sms'] } });
    expect(after.channel_optout).toEqual(['sms']);
  }, 30_000);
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
});
