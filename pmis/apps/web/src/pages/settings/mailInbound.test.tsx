import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { RegisterDefinition } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > Email-in (contract 0.15.3054): one inbound address per register, the token shown once. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/emailin' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

const pickRegister = async () => {
  const defs = (await api.get<{ items: RegisterDefinition[] }>('/registers')).items;
  const r = defs.find((d) => d.fields.filter((f) => f.type === 'text').length >= 2)!;
  const cols = r.fields.filter((f) => f.type === 'text');
  return { key: r.register_key, title: cols[0]!.code, body: cols[1]!.code };
};

describe('Email-in settings', () => {
  it('adds an address with a reason, shows its token once, and rotates it', async () => {
    await signIn('pm');
    const reg = await pickRegister();
    const u = userEvent.setup();
    page();
    await screen.findByTestId('page-email-in');
    expect(await screen.findByTestId('emailin-empty')).toBeInTheDocument();
    await u.click(screen.getByTestId('emailin-add'));
    const d = await screen.findByTestId('emailin-dialog');
    await u.selectOptions(within(d).getByTestId('emailin-register'), reg.key);
    await u.type(within(d).getByTestId('emailin-local'), 'site-issues');
    await u.selectOptions(within(d).getByTestId('emailin-title-col'), reg.title);
    await u.selectOptions(within(d).getByTestId('emailin-body-col'), reg.body);
    await u.type(within(d).getByTestId('emailin-allowlist'), 'site.agent@example.com');
    await u.type(screen.getByTestId('emailin-dialog-reason'), 'Start the site issues inbox');
    await u.click(screen.getByTestId('emailin-dialog-submit'));
    const tok = await screen.findByTestId('emailin-token');
    expect(tok.textContent).toMatch(/^mock-site-issues-token/);
    await u.click(screen.getByTestId('emailin-token-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('emailin-token')).toBeNull());
    const li = await screen.findByTestId(/^emailin-addr-/);
    expect(li).toHaveTextContent('site-issues');
    expect(li).toHaveTextContent('site.agent@example.com');
    expect(li.textContent).not.toContain('mock-site-issues-token');
    await u.click(within(li).getByTestId(/^emailin-rotate-/));
    await u.type(await screen.findByTestId('emailin-rotate-dialog-reason'), 'Token was shared in chat');
    await u.click(screen.getByTestId('emailin-rotate-dialog-submit'));
    expect((await screen.findByTestId('emailin-token')).textContent).toMatch(/rot$/);
  }, 30_000);

  it('turns an address off with a reason and shows a rejected mail in the recent mails', async () => {
    await signIn('pm');
    const reg = await pickRegister();
    const base = { register_key: reg.key, title_column: reg.title, body_column: reg.body, allowed_senders: ['ok@example.com'], reason: 'Test address' };
    const made = await api.post<{ id: string; token: string }>('/settings/integrations/mail-inbound', { body: { ...base, local_part: 'gate-test' } });
    await api.post('/mail/inbound/gate-test', { body: { from: 'other@example.com', subject: 'Hello' }, headers: { 'X-Inbound-Token': made.token } });
    const u = userEvent.setup();
    page();
    await u.click(await screen.findByTestId(`emailin-mails-${made.id}`));
    expect(await screen.findByTestId(`emailin-table`)).toHaveTextContent('other@example.com');
    expect(screen.getByTestId('emailin-table')).toHaveTextContent(/Sender not allowed|المرسل غير مسموح/);
    await u.click(screen.getByTestId(`emailin-toggle-${made.id}`));
    await u.type(await screen.findByTestId('emailin-toggle-dialog-reason'), 'Pause the inbox');
    await u.click(screen.getByTestId('emailin-toggle-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId(`emailin-addr-${made.id}`)).toHaveTextContent(/Off|متوقف/));
  }, 30_000);

  it('the server refuses a bad name, equal columns, a domain-only sender and a missing reason; the door refuses a wrong token', async () => {
    await signIn('pm');
    const reg = await pickRegister();
    const ok = { register_key: reg.key, local_part: 'valid-name', title_column: reg.title, body_column: reg.body, reason: 'Test address' };
    const post = (b: object) => api.post('/settings/integrations/mail-inbound', { body: b });
    expect(await errCode(post({ ...ok, local_part: 'Bad Name' }))).toBe('422:validation_failed');
    expect(await errCode(post({ ...ok, body_column: reg.title }))).toBe('422:validation_failed');
    expect(await errCode(post({ ...ok, allowed_senders: ['@example.com'] }))).toBe('422:validation_failed');
    expect(await errCode(post({ ...ok, reason: 'x' }))).toBe('422:validation_failed');
    await post(ok);
    expect(await errCode(api.post('/mail/inbound/valid-name', { body: { from: 'a@example.com' }, headers: { 'X-Inbound-Token': 'wrong' } }))).toBe('401:unauthorized');
  }, 30_000);
});
