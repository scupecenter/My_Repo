import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn, pickSelect, readSelectOptions } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { previewTemplate } from './OutboundChannelsCard';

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
    expect(ov.event_kinds).toEqual(expect.arrayContaining(['record_created', 'record_status_changed', 'record_approved', 'record_deleted', 'bi_dataset_changed']));
    expect(ov.register_keys.length).toBeGreaterThan(0);
  }, 30_000);
  it('N-063: every messenger channel is off with no key, and the provider key is never shown', async () => {
    await signIn('pm');
    open();
    for (const c of ['whatsapp', 'sms', 'telegram', 'mock']) {
      expect(await screen.findByTestId(`outbound-channel-${c}`)).toBeInTheDocument();
      expect(screen.getByTestId(`outbound-channel-${c}-state`)).toHaveTextContent(c === 'mock' ? /Off|متوقفة/ : /Off.*No key|متوقفة.*لا مفتاح/);
    }
    const ch = await api.get<{ channels: Record<string, unknown>[] }>('/settings/integrations/outbound/channels');
    expect(ch.channels).toHaveLength(4);
    for (const c of ['whatsapp', 'sms', 'telegram']) {
      expect(screen.getByTestId(`outbound-channel-test-${c}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('outbound-channel-test-mock')).toBeNull();
    for (const c of ch.channels) {
      expect(c.enabled).toBe(false);
      expect(c.has_key).toBe(false);
      expect(c).not.toHaveProperty('secret');
      expect(c).not.toHaveProperty('secret_enc');
    }
  }, 30_000);

  it('N-063: turning WhatsApp on needs its key and a sender, and the key is write-only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-channel-edit-whatsapp'));
    await u.click(await screen.findByTestId('outbound-channel-enabled'));
    expect(screen.getByTestId('outbound-channel-needs-key')).toBeInTheDocument();
    expect(screen.getByTestId('outbound-channel-dialog-submit')).toBeDisabled();
    await u.type(screen.getByTestId('outbound-channel-secret'), 'provider-key-123');
    expect(screen.queryByTestId('outbound-channel-needs-key')).toBeNull();
    expect(screen.getByTestId('outbound-channel-needs-sender')).toBeInTheDocument();
    await u.type(screen.getByTestId('outbound-channel-sender'), '+218910000000');
    await u.click(screen.getByTestId('outbound-channel-to-recipient'));
    // Test Connection gate (migration 999990): enabling before a fresh test
    // of the saved configuration is refused, so save it off first.
    expect(screen.getByTestId('outbound-channel-test-required')).toBeInTheDocument();
    await u.click(screen.getByTestId('outbound-channel-enabled'));
    await u.type(await screen.findByTestId('outbound-channel-dialog-reason'), 'Owner configured WhatsApp');
    await u.click(screen.getByTestId('outbound-channel-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('outbound-channel-dialog')).toBeNull());
    expect(screen.getByTestId('outbound-channel-whatsapp-state')).toHaveTextContent(/Off.*Key saved|متوقفة.*المفتاح محفوظ/);
    // The pre-enable proof: Test Connection while the channel is off.
    await u.click(screen.getByTestId('outbound-channel-test-whatsapp'));
    expect(await screen.findByTestId('outbound-channel-test-dialog-submit')).toBeDisabled();
    await u.type(screen.getByTestId('outbound-channel-test-to'), '+218910000000');
    await u.type(screen.getByTestId('outbound-channel-test-dialog-reason'), 'Activation test');
    await u.click(screen.getByTestId('outbound-channel-test-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('outbound-channel-test-dialog')).toBeNull());
    expect(await screen.findByTestId('outbound-channel-whatsapp-last-test')).toHaveTextContent(/passed|ناجح/);
    // Now enabling the identical saved configuration works.
    await u.click(screen.getByTestId('outbound-channel-edit-whatsapp'));
    await u.click(await screen.findByTestId('outbound-channel-enabled'));
    await u.type(await screen.findByTestId('outbound-channel-dialog-reason'), 'Owner activated WhatsApp');
    await u.click(screen.getByTestId('outbound-channel-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('outbound-channel-whatsapp-state')).toHaveTextContent(/On.*Key saved|مفعّلة.*المفتاح محفوظ/));
    const ch = await api.get<{ channels: { channel: string; has_key: boolean; to_recipient: boolean }[] }>('/settings/integrations/outbound/channels');
    const w = ch.channels.find((c) => c.channel === 'whatsapp')!;
    expect(w.has_key).toBe(true);
    expect(w.to_recipient).toBe(true);
    expect(JSON.stringify(ch)).not.toContain('provider-key-123');
  }, 40_000);

  it('N-063: the template editor previews the built-in text and a custom text, cut to the channel limit', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-channel-edit-telegram'));
    expect(await screen.findByTestId('outbound-channel-preview')).toHaveTextContent('Task T-102 assigned');
    expect(screen.getByTestId('outbound-channel-preview')).toHaveTextContent('https://pmis.example/tasks/T-102');
    await u.click(screen.getByTestId('outbound-channel-template-default'));
    await u.paste('{event}: {title}');
    expect(screen.getByTestId('outbound-channel-preview')).toHaveTextContent('task_assigned: Task T-102 assigned');
    expect(previewTemplate('x'.repeat(2000), 'sms')).toHaveLength(480);
    expect(previewTemplate('x'.repeat(2000), 'whatsapp')).toHaveLength(1000);
    expect(previewTemplate('', 'sms')).toBe('Task T-102 assigned\nhttps://pmis.example/tasks/T-102');
    await pickSelect(u, screen.getByTestId('outbound-channel-template-kind'), 'task_assigned');
    await u.click(screen.getByTestId('outbound-channel-template-add'));
    expect(await screen.findByTestId('outbound-channel-template-task_assigned')).toBeInTheDocument();
    await u.click(screen.getByTestId('outbound-channel-template-remove-task_assigned'));
    expect(screen.queryByTestId('outbound-channel-template-task_assigned')).toBeNull();
  }, 30_000);

  it('N-063: a channel destination is added, tested only while its channel is on, and a dead delivery is requeued with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-add'));
    const kinds = (await readSelectOptions(u, await screen.findByTestId('outbound-kind'))).map((o) => o.value);
    expect(kinds).toEqual(['webhook', 'email', 'chat', 'whatsapp', 'sms', 'telegram', 'mock']);
    // the server side: a test while the channel is off is refused, a missing reason is refused
    const dest = await api.post<{ destinations: { id: string }[] }>('/settings/integrations/outbound/destinations', { body: { kind: 'telegram', label: 'Site chat', target: '-100123', events: ['task_assigned'], active: true, reason: 'Add a telegram destination' } });
    const id = dest.destinations[dest.destinations.length - 1]!.id;
    expect(await errCode(api.post(`/settings/integrations/outbound/destinations/${id}/test`, { body: { reason: 'x' } }))).toBe('422:validation_failed');
    expect(await errCode(api.post(`/settings/integrations/outbound/destinations/${id}/test`, { body: { reason: 'Try the path' } }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/outbound/deliveries/e0000000-0000-4000-8000-000000000001/requeue', { body: { reason: '' } }))).toBe('422:validation_failed');
    const re = await api.post<{ status: string }>('/settings/integrations/outbound/deliveries/e0000000-0000-4000-8000-000000000001/requeue', { body: { reason: 'Provider was down' } });
    expect(re.status).toBe('queued');
  }, 40_000);
});

describe('N-094: Slack or Teams destination', () => {
  it('shows only the approval and SLA kinds, takes a Slack URL and lists the host only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-add'));
    await pickSelect(u, await screen.findByTestId('outbound-kind'), 'chat');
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
    await pickSelect(u, await screen.findByTestId('outbound-kind'), 'chat');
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
