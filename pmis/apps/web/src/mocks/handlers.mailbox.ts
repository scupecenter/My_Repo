// MSW handlers of the Mail section (M5, migration 2200). Synthetic mail only; the rules mirror the database doors:
// the module switch is off by default and flips with a reason and a step-up; the owner alone reads the mailbox;
// a shared item is claimed once.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { MailAccount, MailMessageRow, MailModuleState, MailSharedInbox, MailSharedItem, MailSyncLogRow } from '@/api/mailbox';
import { stepUpValid } from './db';
import { guard, problem, stepUp } from './handlers';

const B = API_BASE;
let moduleState: MailModuleState = { enabled: true, version: 3, updated_at: '2026-12-02T10:00:00Z', updated_by: null };
let account: MailAccount | null = {
  id: '7a110000-0000-4000-8000-0000000000aa', provider: 'graph', email_address: 'demo.user01@example.com', display_name: '',
  config: { sync_window_days: 30 }, status: 'active', last_error: null, last_sync_at: '2026-12-02T11:00:00Z', created_at: '2026-12-01T09:00:00Z',
};
const messages: MailMessageRow[] = [
  { id: '7a120000-0000-4000-8000-000000000001', folder: 'inbox', subject: 'Site report TR101 (synthetic)', from_address: 'field@example.com', to_addresses: ['demo.user01@example.com'], cc_addresses: [], snippet: 'The daily report of TR101 is attached.', received_at: '2026-12-02T09:30:00Z', is_read: false, has_attachments: true },
  { id: '7a120000-0000-4000-8000-000000000002', folder: 'inbox', subject: 'Access permit renewal (synthetic)', from_address: 'permits@example.com', to_addresses: ['demo.user01@example.com'], cc_addresses: [], snippet: 'The permit expires next week.', received_at: '2026-12-01T15:00:00Z', is_read: true, has_attachments: false },
];
const syncLog: MailSyncLogRow[] = [
  { id: '7a130000-0000-4000-8000-000000000001', kind: 'sync', status: 'ok', detail: 'stored 2', created_at: '2026-12-02T11:00:00Z' },
];
let shared: MailSharedInbox[] = [
  { id: '7a140000-0000-4000-8000-000000000001', name: 'Support (synthetic)', address: 'support@example.com', members: ['00000000-0000-4000-8000-000000000001'], open_count: 1 },
];
const sharedItems: MailSharedItem[] = [
  { id: '7a150000-0000-4000-8000-000000000001', subject: 'Customer question (synthetic)', from_address: 'customer@example.com', body_text: 'When is the maintenance of BG009 planned?', received_at: '2026-12-02T08:00:00Z', state: 'open', claimed_by: null, claimed_at: null, note: '' },
];

export const mailboxHandlers = [
  http.get(`${B}/mailbox/module`, () => HttpResponse.json(moduleState)),
  http.put(`${B}/mailbox/module`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    if (typeof b.enabled !== 'boolean') return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/enabled', code: 'invalid', message: 'true or false.' }] });
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/reason', code: 'required', message: 'A reason of at least 3 characters.' }] });
    moduleState = { ...moduleState, enabled: b.enabled, version: moduleState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(moduleState);
  }),
  http.get(`${B}/mailbox/account`, () => (moduleState.enabled ? HttpResponse.json(account) : problem(409, 'mail_off', 'The Mail section is off for this company. A System Admin turns it on in Settings → Mail.'))),
  http.put(`${B}/mailbox/account`, async ({ request }) => {
    if (!moduleState.enabled) return problem(409, 'mail_off', 'The Mail section is off.');
    const b = (await request.json()) as { provider?: string; email_address?: string };
    if (!b.provider || !b.email_address) return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/provider', code: 'required', message: 'Required.' }] });
    account = { id: account?.id ?? '7a110000-0000-4000-8000-0000000000aa', provider: b.provider as MailAccount['provider'], email_address: b.email_address, display_name: '', config: {}, status: 'pending', last_error: null, last_sync_at: null, created_at: new Date().toISOString() };
    return HttpResponse.json(account);
  }),
  http.delete(`${B}/mailbox/account`, () => { account = null; return new HttpResponse(null, { status: 204 }); }),
  http.post(`${B}/mailbox/sync`, () => {
    if (!moduleState.enabled) return problem(409, 'mail_off', 'The Mail section is off.');
    syncLog.unshift({ id: crypto.randomUUID(), kind: 'sync', status: 'ok', detail: 'stored 0', created_at: new Date().toISOString() });
    return HttpResponse.json({ stored: 0, status: 'ok' });
  }),
  http.get(`${B}/mailbox/messages`, () => HttpResponse.json(messages)),
  http.get(`${B}/mailbox/messages/:id`, ({ params }) => {
    const m = messages.find((x) => x.id === params.id);
    if (!m) return HttpResponse.json(null);
    return HttpResponse.json({ ...m, body_text: `Body of ${m.subject}`, body_html: null, attachments: [] });
  }),
  http.post(`${B}/mailbox/messages/:id/read`, async ({ params, request }) => {
    const m = messages.find((x) => x.id === params.id);
    if (!m) return problem(404, 'not_found', 'The task does not exist or is not visible to you.');
    const b = (await request.json()) as { read?: boolean };
    m.is_read = b.read !== false;
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/mailbox/send`, async ({ request }) => {
    const b = (await request.json()) as { to?: string };
    if (!b.to) return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/to', code: 'required', message: 'Required.' }] });
    syncLog.unshift({ id: crypto.randomUUID(), kind: 'send', status: 'ok', detail: `queued by graph: ${b.to}`, created_at: new Date().toISOString() });
    return HttpResponse.json({ sent: true });
  }),
  http.get(`${B}/mailbox/sync-log`, () => HttpResponse.json(syncLog)),
  http.get(`${B}/mailbox/shared`, () => HttpResponse.json(shared)),
  http.put(`${B}/mailbox/shared`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { name?: string; address?: string; members?: string[] };
    if (!b.name || !b.address) return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/name', code: 'required', message: 'Required.' }] });
    shared = [...shared, { id: crypto.randomUUID(), name: b.name, address: b.address, members: b.members ?? [], open_count: 0 }];
    return HttpResponse.json(shared);
  }),
  http.get(`${B}/mailbox/shared/:id/items`, () => HttpResponse.json(sharedItems)),
  http.post(`${B}/mailbox/shared/items/:id/transition`, async ({ params, request }) => {
    const b = (await request.json().catch(() => ({}))) as { action?: string };
    const it = sharedItems.find((x) => x.id === params.id);
    if (b.action === 'claim') {
      if (!it || it.state !== 'open') return problem(412, 'precondition_failed', 'The task changed since you read it. Reload and try again.');
      it.state = 'claimed';
      return new HttpResponse(null, { status: 204 });
    }
    if (b.action === 'done') {
      if (!it || it.state === 'done') return problem(412, 'precondition_failed', 'The task changed since you read it. Reload and try again.');
      it.state = 'done';
      return new HttpResponse(null, { status: 204 });
    }
    return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/action', code: 'invalid', message: 'action is claim or done.' }] });
  }),
];
