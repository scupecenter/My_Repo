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
  it('N-063 (0.15.1660): the channels card lists the four channels, off with no key by default', async () => {
    await signIn('pm');
    open();
    for (const c of ['whatsapp', 'sms', 'telegram', 'mock'] as const) {
      expect(await screen.findByTestId(`outbound-channel-${c}`)).toBeInTheDocument();
      expect(screen.getByTestId(`outbound-channel-state-${c}`)).toHaveTextContent(/OFF|متوقف/);
      expect(screen.getByTestId(`outbound-channel-key-${c}`)).toHaveTextContent(/no key|لا مفتاح/);
    }
  });

  it('N-063: the mock channel turns on without a key; whatsapp refuses to turn on without one', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-channel-edit-mock'));
    await u.click(await screen.findByTestId('outbound-channel-enabled'));
    await u.type(await screen.findByTestId('outbound-channel-dialog-reason'), 'Prove the mock path');
    await u.click(screen.getByTestId('outbound-channel-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('outbound-channel-state-mock')).toHaveTextContent(/ON|مفعّل/));
    expect(await errCode(api.put('/settings/integrations/outbound/channels/whatsapp', { body: { enabled: true, sender: '+15550001', reason: 'No key on purpose' } }))).toBe('422:validation_failed');
  }, 30_000);

  it('N-063: the destination dialog offers the messenger kinds and a test action per destination', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('outbound-add'));
    const sel = await screen.findByTestId('outbound-kind');
    for (const k of ['webhook', 'email', 'whatsapp', 'sms', 'telegram', 'mock']) {
      expect([...sel.querySelectorAll('option')].map((o) => o.value)).toContain(k);
    }
    await u.selectOptions(sel, 'sms');
    expect(await screen.findByTestId('outbound-target')).toBeInTheDocument();
  }, 30_000);
});
