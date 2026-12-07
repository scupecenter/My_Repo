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

  it('the server refuses a bad name, equal columns, a bare @ sender and a missing reason; the door refuses a wrong token', async () => {
    await signIn('pm');
    const reg = await pickRegister();
    const ok = { register_key: reg.key, local_part: 'valid-name', title_column: reg.title, body_column: reg.body, reason: 'Test address' };
    const post = (b: object) => api.post('/settings/integrations/mail-inbound', { body: b });
    expect(await errCode(post({ ...ok, local_part: 'Bad Name' }))).toBe('422:validation_failed');
    expect(await errCode(post({ ...ok, body_column: reg.title }))).toBe('422:validation_failed');
    expect(await errCode(post({ ...ok, allowed_senders: ['@'] }))).toBe('422:validation_failed');
    expect(await errCode(post({ ...ok, reason: 'x' }))).toBe('422:validation_failed');
    await post(ok);
    expect(await errCode(api.post('/mail/inbound/valid-name', { body: { from: 'a@example.com' }, headers: { 'X-Inbound-Token': 'wrong' } }))).toBe('401:unauthorized');
  }, 30_000);

  it('holds mail for review, accepts a whole-domain sender, and a reviewer converts or discards a draft with a note', async () => {
    await signIn('pm');
    const reg = await pickRegister();
    const made = await api.post<{ id: string; token: string }>('/settings/integrations/mail-inbound', {
      body: { register_key: reg.key, local_part: 'review-test', title_column: reg.title, body_column: reg.body, allowed_senders: ['@site.example.com'], review_drafts: true, require_auth: true, reason: 'Test address' },
    });
    const send = (m: object) => api.post('/mail/inbound/review-test', { body: m, headers: { 'X-Inbound-Token': made.token } });
    expect(((await send({ from: 'a@site.example.com', subject: 'No auth' })) as { status: string }).status).toBe('rejected');
    expect(((await send({ from: 'a@site.example.com', subject: 'First snag', text: 'Body one', spf: 'pass', dkim: 'pass' })) as { status: string }).status).toBe('draft');
    expect(((await send({ from: 'b@site.example.com', subject: 'Second snag', text: 'Body two', spf: 'pass', dkim: 'pass' })) as { status: string }).status).toBe('draft');
    expect(((await send({ from: 'c@other.example.com', subject: 'Other', spf: 'pass', dkim: 'pass' })) as { status: string }).status).toBe('rejected');
    const u = userEvent.setup();
    page();
    const li = await screen.findByTestId(`emailin-addr-${made.id}`);
    expect(li).toHaveTextContent(/SPF and DKIM required|يلزم SPF/);
    const rows = await screen.findAllByTestId(/^emailin-open-/);
    expect(rows).toHaveLength(2);
    await u.click(screen.getAllByTestId(/^emailin-open-/)[0]!);
    expect(await screen.findByTestId('emailin-review-body')).toHaveTextContent(/Body (one|two)/);
    await u.click(screen.getByTestId('emailin-action-converted'));
    await u.type(screen.getByTestId('emailin-review-reason'), 'Real site issue');
    await u.click(screen.getByTestId('emailin-review-submit'));
    await waitFor(() => expect(screen.getAllByTestId(/^emailin-open-/)).toHaveLength(1));
    await u.click(screen.getAllByTestId(/^emailin-open-/)[0]!);
    await u.type(await screen.findByTestId('emailin-review-reason'), 'Not for this log');
    await u.click(screen.getByTestId('emailin-review-submit'));
    await waitFor(() => expect(screen.queryAllByTestId(/^emailin-open-/)).toHaveLength(0));
    await u.click(screen.getByTestId('emailin-filter-all'));
    await waitFor(() => expect(screen.getByTestId('emailin-drafts-table')).toHaveTextContent(/Converted|حُوّلت/));
    expect(screen.getByTestId('emailin-drafts-table')).toHaveTextContent(/Discarded|استُبعدت/);
    expect(await errCode(api.post('/settings/integrations/mail-inbound/drafts/d1000000-0000-4000-8000-000000000001/review', { body: { action: 'discarded', note: 'Again' } }))).toBe('409:invalid_transition');
  }, 40_000);
});
