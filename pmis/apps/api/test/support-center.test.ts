import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildDiagnosticsBundle, containsEicar, redactText, sniffAttachment } from '../src/support-center/diagnostics';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Support Center (999684): ticketing/delivery/break-glass off by default;
 * TKT-YYYY-XXXX refs, P1-P4, the full state machine, scanned attachments
 * (EICAR refused), redacted diagnostics preview, email delivery through the
 * mail outbox, and break-glass over the existing support-access delegation
 * with instant revoke.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let support: Actor;
const REASON = 'Enable the support center for the pilot';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  support = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false') WHERE key IN ('support.ticketing','support.delivery','support.diagnostics','support.break_glass')`);
  await db.query(`UPDATE settings SET value = '"off"'::jsonb WHERE key = 'updater.mode'`);
  await db.end();
  await app.close();
});

const save = (settings: Record<string, unknown>) =>
  admin.api.call('put', '/settings/support-center/settings', { reason: REASON, settings });

describe('diagnostics redaction (pure)', () => {
  it('removes secrets, tokens, connection strings, emails and phones', () => {
    const opts = { enabled: true, redactEmails: true, redactPhones: true, patterns: [] };
    const out = redactText('mail a@b.co phone +218 91 234 5678 Bearer abcdefgh12345678 postgres://u:p@h/db password=hunter2', opts);
    expect(out).not.toContain('a@b.co');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('postgres://');
    expect(out).not.toContain('abcdefgh12345678');
    const bundle = buildDiagnosticsBundle(
      { context: { api_key: 'supersecretvalue', page: '/sites' }, logs: ['token=abc123456'] },
      { ...opts, includeLogs: true, includeConfig: true, logLines: 10, maxBundleKb: 512 },
      { generatedAt: '2026-12-24T00:00:00Z', reporter: 'u1', version: '999684' });
    expect(JSON.stringify(bundle)).not.toContain('supersecretvalue');
    expect(JSON.stringify(bundle)).not.toContain('abc123456');
  });
  it('sniffs magic bytes and detects EICAR', () => {
    expect(sniffAttachment(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]))).toBe('png');
    expect(sniffAttachment(Buffer.from('%PDF-1.7'))).toBe('pdf');
    expect(containsEicar(Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'))).toBe(true);
  });
});

describe('support center flow', () => {
  it('is off by default: no ticket can be created', async () => {
    const st = await plain.api.call('get', '/support-center');
    expect(st.status).toBe(200);
    expect(st.body.ticketing.enabled).toBe(false);
    expect(st.body.admin).toBeNull();
    const r = await plain.api.call('post', '/support-tickets', {
      title: 'Cannot open a site', body: 'The site page stays blank', category: 'bug', priority: 'P2',
    });
    expect(r.status).toBe(409);
  });

  it('runs the full ticket lifecycle with delivery, attachment scan and diagnostics preview', async () => {
    expect((await save({
      company_name: 'Vendor Support', email: 'support@example.test', phone: '+218 21 000 0000',
      ticketing: { enabled: true, categories: ['bug', 'data_error', 'access', 'slow', 'suggestion', 'other'], priorities: ['P1', 'P2', 'P3', 'P4'], default_priority: 'P3', allow_attachments: true },
      delivery: { enabled: true, mode: 'email', modes: ['email'] },
      diagnostics: { enabled: true, include_logs: true, include_config: true, log_lines: 50, max_bundle_kb: 512 },
      attachment: { scan_required: false, scanner: 'clamav', max_mb: 5, allowed_types: ['png', 'jpeg', 'pdf', 'txt', 'log', 'json'] },
    })).status).toBe(200);

    const preview = await plain.api.call('post', '/support-center/diagnostics/previews', {
      context: { page: '/sites', password: 'should-not-leak' }, client_error: 'boom token=abcdef123456',
    });
    expect(preview.status).toBe(200);
    expect(JSON.stringify(preview.body)).not.toContain('should-not-leak');
    expect(JSON.stringify(preview.body)).not.toContain('abcdef123456');

    const created = await plain.api.call('post', '/support-tickets', {
      title: 'Cannot open a site', body: 'The site page stays blank', category: 'bug', priority: 'P1',
      context: { page: '/sites' }, diagnostics: preview.body.bundle,
    });
    expect(created.status).toBe(201);
    expect(created.body.ref).toMatch(/^TKT-\d{4}-\d{4}$/);
    expect(created.body.status).toBe('draft');
    const id = created.body.id as string;

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3]);
    const att = await plain.api.call('post', `/support-tickets/${id}/attachments`, {
      file_name: 'shot.png', content_base64: png.toString('base64'),
    });
    expect(att.status).toBe(201);
    expect(att.body.scan_status).toBe('clean');

    const eicar = await plain.api.call('post', `/support-tickets/${id}/attachments`, {
      file_name: 'evil.txt',
      content_base64: Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*').toString('base64'),
    });
    expect(eicar.status).toBe(422);

    const sent = await plain.api.call('post', `/support-tickets/${id}/transitions`, { to: 'sent' });
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('sent');
    expect(sent.body.deliveries.some((d: { channel: string; status: string }) => d.channel === 'email' && d.status === 'sent')).toBe(true);

    // Reporter cannot acknowledge own ticket; admin walks the rest.
    expect((await plain.api.call('post', `/support-tickets/${id}/transitions`, { to: 'acknowledged' })).status).toBe(403);
    for (const to of ['acknowledged', 'in_progress', 'resolved']) {
      const r = await admin.api.call('post', `/support-tickets/${id}/transitions`, { to });
      expect(r.status).toBe(200);
      expect(r.body.status).toBe(to);
    }
    const closed = await plain.api.call('post', `/support-tickets/${id}/transitions`, { to: 'closed' });
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('closed');
    expect((await admin.api.call('post', `/support-tickets/${id}/transitions`, { to: 'sent' })).status).toBe(409);
  });

  it('break-glass rides the existing support-access delegation and revokes instantly', async () => {
    expect((await save({
      break_glass: { enabled: true, max_ttl_hours: 4, default_ttl_hours: 1, require_step_up: true, require_reason: true, allowed_rights: ['templates.edit'], notify_admins: true },
    })).status).toBe(200);
    // Existing support access must be on for the delegation door.
    const cfg = await admin.api.call('get', '/settings/support-access');
    await admin.api.call('put', '/settings/support-access',
      { enabled: true, max_hours: 72, default_hours: 24, reason: REASON },
      { 'If-Match': String(cfg.headers.etag) });

    const act = await admin.api.call('post', '/settings/support-center/break-glass/sessions', {
      reason: 'Vendor fixing templates with the customer admin present',
      to_user_id: support.user.id, rights: ['templates.edit'], ttl_hours: 2,
    });
    expect(act.status).toBe(201);
    expect(act.body.session.status).toBe('active');

    const tooLong = await admin.api.call('post', '/settings/support-center/break-glass/sessions', {
      reason: 'TTL above the break-glass maximum must refuse',
      to_user_id: support.user.id, rights: ['templates.edit'], ttl_hours: 9,
    });
    expect([409, 422]).toContain(tooLong.status);

    const revoked = await admin.api.call('delete', `/settings/support-center/break-glass/sessions/${act.body.session.id}`,
      { reason: 'Work finished, revoke now' });
    expect(revoked.status).toBe(200);
    expect(revoked.body.status).toBe('revoked');
    const grants = await admin.api.call('get', '/support-access');
    const grant = grants.body.items.find((g: { id: string }) => g.id === act.body.grant.id);
    expect(grant.state).toBe('revoked');

    const cfg2 = await admin.api.call('get', '/settings/support-access');
    await admin.api.call('put', '/settings/support-access',
      { enabled: false, max_hours: 72, default_hours: 24, reason: REASON },
      { 'If-Match': String(cfg2.headers.etag) });
  });
});
