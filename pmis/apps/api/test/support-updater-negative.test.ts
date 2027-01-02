import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Negative integration tests for the sole Support/Updater carrier (#4417,
 * items 118-129), folding the service-level refusals that only existed in
 * the duplicate carriers #4409/#4418: everything is off by default, plain
 * users see nothing, approve/import refuse while off, the host claim/report
 * doors refuse a wrong, missing or rotated-away token and never leak the
 * stored hash, and ticketing/break-glass refuse while switched off.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const REASON = 'Negative tests for support and updater refusals';
const NEG_VERSION = '9.9.9-negtest';

async function resetSwitches(): Promise<void> {
  await db.query(`UPDATE settings SET value = '"off"'::jsonb WHERE key = 'updater.mode'`);
  await db.query(`UPDATE settings SET value = 'false'::jsonb WHERE key = 'updater.allow_airgapped_import'`);
  await db.query(`UPDATE settings SET value = '""'::jsonb WHERE key = 'updater.report_token_hash'`);
  await db.query(`UPDATE settings SET value = 'false'::jsonb WHERE key IN ('support.ticketing_enabled', 'support.break_glass_enabled')`);
}

/**
 * The Automation intake refuses a bare no-actor emit (99958: a signed-in
 * actor or a signed job is required), exactly as in production where the
 * config/state reads carry the actor. Drive consume/emit under the signed
 * admin context instead of the bare superuser connection.
 */
async function signed<T>(sql: string): Promise<T> {
  await db.query('BEGIN');
  try {
    await beginAs(db, admin.user.id);
    const r = await db.query(sql);
    await db.query('COMMIT');
    return r as T;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await resetSwitches();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await resetSwitches();
  await db.query(`DELETE FROM updater_events WHERE run_id IN (SELECT id FROM updater_runs WHERE to_version = $1)`, [NEG_VERSION]).catch(() => undefined);
  await db.query(`DELETE FROM updater_runs WHERE to_version = $1`, [NEG_VERSION]).catch(() => undefined);
  await db.end();
  await app.close();
});

describe('updater negative: off by default, admin only', () => {
  it('mode is off, no host token is set, and plain users are refused', async () => {
    const r = await admin.api.call('get', '/settings/updater');
    expect(r.status).toBe(200);
    expect(r.body.settings['updater.mode']).toBe('off');
    expect(r.body.report_token_set).toBe(false);
    expect(r.body.settings).not.toHaveProperty('updater.report_token_hash');
    expect((await plain.api.call('get', '/settings/updater')).status).toBe(403);
    expect((await plain.api.call('post', '/settings/updater/approve', { version: NEG_VERSION, reason: REASON })).status).toBe(403);
    expect((await plain.api.call('post', '/settings/updater/host-token', { reason: REASON })).status).toBe(403);
  });

  it('approve and air-gapped import refuse while switched off; http feed refuses', async () => {
    const approve = await admin.api.call('post', '/settings/updater/approve', { version: NEG_VERSION, reason: REASON });
    expect(approve.status).toBe(409);
    const imp = await admin.api.call('post', '/settings/updater/import', {
      manifest: { version: NEG_VERSION }, package_base64: Buffer.from('pkg').toString('base64'), reason: REASON,
    });
    expect(imp.status).toBe(409);
    const save = await admin.api.call('put', '/settings/updater', {
      mode: 'manual_approve', feed_url: 'http://updates.example.test/manifest.json',
      maintenance_window: { days: [], start: '01:00', end: '05:00' },
      require_backup: true, allow_airgapped_import: false, signing_public_key: '', reason: REASON,
    });
    expect(save.status).toBe(422);
    const state = await admin.api.call('get', '/settings/updater');
    expect(state.body.settings['updater.mode']).toBe('off');
  });
});

describe('updater host linking negative: claim/report token proof', () => {
  it('wrong, missing and rotated-away tokens refuse; the right token claims screen settings without the hash', async () => {
    expect((await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': 'wrong-token' })).status).toBe(403);
    expect((await plain.api.call('post', '/updater/claim', {})).status).toBe(403);

    const rotate = await admin.api.call('post', '/settings/updater/host-token', { reason: REASON });
    expect(rotate.status).toBe(201);
    const token = rotate.body.token as string;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const stored = await db.query(`SELECT value FROM settings WHERE key = 'updater.report_token_hash'`);
    expect(stored.rows[0].value).toBe(createHash('sha256').update(token).digest('hex'));
    expect(stored.rows[0].value).not.toBe(token);

    const claim = await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': token });
    expect(claim.status).toBe(200);
    expect(claim.body.settings.mode).toBe('off');
    expect(claim.body.settings).not.toHaveProperty('report_token_hash');
    expect(JSON.stringify(claim.body)).not.toContain(stored.rows[0].value);

    const badReport = await plain.api.call('post', '/updater/report',
      { event: 'updater.available', version: NEG_VERSION }, { 'x-updater-token': 'wrong-token' });
    expect(badReport.status).toBe(403);
    const report = await plain.api.call('post', '/updater/report',
      { event: 'updater.available', version: NEG_VERSION }, { 'x-updater-token': token });
    expect(report.status).toBe(201);

    // Rotating again revokes the previous token immediately.
    const rotate2 = await admin.api.call('post', '/settings/updater/host-token', { reason: REASON });
    expect(rotate2.status).toBe(201);
    expect(rotate2.body.token).not.toBe(token);
    expect((await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': token })).status).toBe(403);
    expect((await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': rotate2.body.token as string })).status).toBe(200);
  });
});

describe('support centre negative: ticketing and break-glass off by default', () => {
  it('no ticket can be created and break-glass refuses while switched off', async () => {
    const cfg = await plain.api.call('get', '/support-centre/config');
    expect(cfg.status).toBe(200);
    expect(cfg.body.ticketing_enabled).toBe(false);
    const created = await plain.api.call('post', '/support-centre/tickets', {
      title: 'Cannot open a site', body: 'The site page stays blank', category: 'incident', priority: 'P2',
    });
    expect(created.status).toBe(409);
    expect((await plain.api.call('get', '/settings/support-centre')).status).toBe(403);
    const bg = await admin.api.call('post', '/support-access/break-glass', {
      to_user_id: plain.user.id, rights: ['templates.edit'], hours: 1,
      ticket_ref: 'TKT-2026-0001', reason: REASON,
    });
    expect(bg.status).toBe(409);
  });

  it('diagnostics preview redacts secrets before anything is sent', async () => {
    const preview = await plain.api.call('post', '/support-centre/diagnostics/preview', {
      diagnostics: { path: '/sites', password: 'should-not-leak', note: 'Bearer abcdefgh12345678' },
    });
    expect(preview.status).toBe(200);
    expect(JSON.stringify(preview.body)).not.toContain('should-not-leak');
    expect(JSON.stringify(preview.body)).not.toContain('abcdefgh12345678');
  });
});

describe('carrier #4417 closure proofs: dedup, outbox consumer, scan fail-closed, break-glass atomicity', () => {
  it('outbox consumer stamps processed_at once and never reprocesses (support + updater)', async () => {
    await db.query(`DELETE FROM support_events WHERE dedupe_key = 'probe-4417-support'`);
    await db.query(`DELETE FROM updater_events WHERE dedupe_key = 'probe-4417-updater'`);
    await db.query(`INSERT INTO support_events (event, ticket_id, payload, dedupe_key) VALUES ('support.ticket_created', NULL, '{"probe":"4417"}'::jsonb, 'probe-4417-support')`);
    await db.query(`INSERT INTO updater_events (event, payload, dedupe_key) VALUES ('updater.available', '{"probe":"4417"}'::jsonb, 'probe-4417-updater')`);
    await signed(`SELECT support_events_consume(500)`);
    await signed(`SELECT updater_events_consume(500)`);
    const s1 = (await db.query(`SELECT processed_at, attempts FROM support_events WHERE dedupe_key = 'probe-4417-support'`)).rows[0];
    const u1 = (await db.query(`SELECT processed_at, attempts FROM updater_events WHERE dedupe_key = 'probe-4417-updater'`)).rows[0];
    expect(s1.processed_at).not.toBeNull();
    expect(u1.processed_at).not.toBeNull();
    expect(s1.attempts).toBe(1);
    expect(u1.attempts).toBe(1);
    await signed(`SELECT support_events_consume(500)`);
    await signed(`SELECT updater_events_consume(500)`);
    const s2 = (await db.query(`SELECT processed_at, attempts FROM support_events WHERE dedupe_key = 'probe-4417-support'`)).rows[0];
    const u2 = (await db.query(`SELECT processed_at, attempts FROM updater_events WHERE dedupe_key = 'probe-4417-updater'`)).rows[0];
    expect(s2.attempts).toBe(1);
    expect(u2.attempts).toBe(1);
    expect(String(s2.processed_at)).toBe(String(s1.processed_at));
    expect(String(u2.processed_at)).toBe(String(u1.processed_at));
    await db.query(`DELETE FROM support_events WHERE dedupe_key = 'probe-4417-support'`);
    await db.query(`DELETE FROM updater_events WHERE dedupe_key = 'probe-4417-updater'`);
  });

  it('emit dedup is deterministic without a timestamp: the same event twice is one row', async () => {
    await db.query(`DELETE FROM support_events WHERE payload ->> 'probe' = '4417-dedup'`);
    await db.query(`DELETE FROM updater_events WHERE payload ->> 'probe' = '4417-dedup'`);
    await signed(`SELECT support_emit('support.ticket_created', NULL, '{"probe":"4417-dedup"}'::jsonb)`);
    await signed(`SELECT support_emit('support.ticket_created', NULL, '{"probe":"4417-dedup"}'::jsonb)`);
    await signed(`SELECT updater_emit('updater.available', NULL, '{"probe":"4417-dedup"}'::jsonb)`);
    await signed(`SELECT updater_emit('updater.available', NULL, '{"probe":"4417-dedup"}'::jsonb)`);
    const s = (await db.query(`SELECT dedupe_key, processed_at FROM support_events WHERE payload ->> 'probe' = '4417-dedup'`)).rows;
    const u = (await db.query(`SELECT dedupe_key, processed_at FROM updater_events WHERE payload ->> 'probe' = '4417-dedup'`)).rows;
    expect(s).toHaveLength(1);
    expect(u).toHaveLength(1);
    expect(s[0].dedupe_key).toMatch(/^support\.ticket_created:-:[0-9a-f]{32}$/);
    expect(u[0].dedupe_key).toMatch(/^updater\.available:-:[0-9a-f]{32}$/);
    expect(s[0].processed_at).not.toBeNull();
    expect(u[0].processed_at).not.toBeNull();
    await db.query(`DELETE FROM support_events WHERE payload ->> 'probe' = '4417-dedup'`);
    await db.query(`DELETE FROM updater_events WHERE payload ->> 'probe' = '4417-dedup'`);
  });

  it('the attachment table stores clean rows only: unscanned and infected cannot exist', async () => {
    await db.query(`DELETE FROM support_events WHERE ticket_id IN (SELECT id FROM support_tickets WHERE ref = 'TKT-2026-4417')`);
    await db.query(`DELETE FROM support_tickets WHERE ref = 'TKT-2026-4417'`);
    const t = (await db.query(
      `INSERT INTO support_tickets (ref, title, body, category, priority, reporter_id)
       VALUES ('TKT-2026-4417', 'Scan probe ticket', 'Scan probe body', 'other', 'P4', $1) RETURNING id`, [admin.user.id])).rows[0];
    const insert = (state: string) => db.query(
      `INSERT INTO support_ticket_attachments (ticket_id, name, content_type, size_bytes, sha256, scan_state, content)
       VALUES ($1, 'a.txt', 'text/plain', 3, $2, $3, 'abc'::bytea)`, [t.id, 'a'.repeat(64), state]);
    await expect(insert('unscanned')).rejects.toThrow(/check|scan_state/i);
    await expect(insert('infected')).rejects.toThrow(/check|scan_state/i);
    await insert('clean');
    const n = (await db.query(`SELECT count(*)::int AS n FROM support_ticket_attachments WHERE ticket_id = $1`, [t.id])).rows[0].n;
    expect(n).toBe(1);
    await db.query(`DELETE FROM support_tickets WHERE id = $1`, [t.id]);
  });

  it('break-glass is atomic: a failed record rolls the delegation back, nothing stays live', async () => {
    const readCfg = () => admin.api.call('get', '/settings/support-access');
    const put = await admin.api.call('put', '/settings/support-access',
      { enabled: true, max_hours: 72, default_hours: 24, reason: REASON },
      { 'If-Match': String((await readCfg()).headers.etag) });
    expect(put.status).toBe(200);
    await db.query(`UPDATE settings SET value = 'true'::jsonb WHERE key = 'support.break_glass_enabled'`);
    await db.query(`UPDATE settings SET value = '["templates.edit"]'::jsonb WHERE key = 'support.break_glass_allowed_rights'`);
    await db.query(`CREATE OR REPLACE FUNCTION probe_4417_bg_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'probe 4417 break-glass record failure'; END $$`);
    await db.query(`DROP TRIGGER IF EXISTS probe_4417_bg ON support_break_glass`);
    await db.query(`CREATE TRIGGER probe_4417_bg BEFORE INSERT ON support_break_glass FOR EACH ROW EXECUTE FUNCTION probe_4417_bg_fail()`);
    try {
      const before = (await db.query(
        `SELECT count(*)::int AS n FROM delegations WHERE reason LIKE '[support-access] [break-glass %' AND NOT revoked`)).rows[0].n;
      const r = await admin.api.call('post', '/support-access/break-glass', {
        to_user_id: plain.user.id, rights: ['templates.edit'], hours: 1,
        ticket_ref: 'TKT-2026-4417', reason: REASON,
      });
      expect(r.status).toBeGreaterThanOrEqual(400);
      const after = (await db.query(
        `SELECT count(*)::int AS n FROM delegations WHERE reason LIKE '[support-access] [break-glass %' AND NOT revoked`)).rows[0].n;
      expect(after).toBe(before);
      const rows = (await db.query(`SELECT count(*)::int AS n FROM support_break_glass WHERE ticket_ref = 'TKT-2026-4417'`)).rows[0].n;
      expect(rows).toBe(0);
    } finally {
      await db.query(`DROP TRIGGER IF EXISTS probe_4417_bg ON support_break_glass`);
      await db.query(`DROP FUNCTION IF EXISTS probe_4417_bg_fail()`);
      await db.query(`UPDATE settings SET value = 'false'::jsonb WHERE key = 'support.break_glass_enabled'`);
      await db.query(`UPDATE settings SET value = '[]'::jsonb WHERE key = 'support.break_glass_allowed_rights'`);
      const off = await admin.api.call('put', '/settings/support-access',
        { enabled: false, max_hours: 72, default_hours: 24, reason: REASON },
        { 'If-Match': String((await readCfg()).headers.etag) });
      expect([200, 409]).toContain(off.status);
    }
  });
});

describe('carrier #4417 closure proof: ticket email carries its attachments, deduped', () => {
  it('send queues one mail with the attachment bytes; sending again queues no second mail', async () => {
    await db.query(`UPDATE settings SET value = 'true'::jsonb WHERE key = 'support.ticketing_enabled'`);
    await db.query(`UPDATE settings SET value = '"support@example.test"'::jsonb WHERE key = 'support.company_email'`);
    await db.query(`UPDATE settings SET value = '"email"'::jsonb WHERE key = 'support.delivery_mode'`);
    try {
      const created = await admin.api.call('post', '/support-centre/tickets', {
        title: 'Attachment delivery probe', body: 'The attached file must travel with this ticket',
        category: 'other', priority: 'P3',
      });
      expect(created.status).toBe(201);
      const ticket = created.body as { id: string; ref: string };
      await db.query(
        `INSERT INTO support_ticket_attachments (ticket_id, name, content_type, size_bytes, sha256, scan_state, content)
         VALUES ($1, 'probe.txt', 'text/plain', 11, $2, 'clean', 'probe-bytes'::bytea)`,
        [ticket.id, createHash('sha256').update('probe-bytes').digest('hex')]);
      const sent = await admin.api.call('post', `/support-centre/tickets/${ticket.id}/send`, { reason: REASON });
      expect(sent.status).toBe(200);
      const mails = (await db.query(
        `SELECT m.id, m.dedup_key FROM mail_outbox m WHERE m.kind = 'support_ticket' AND m.dedup_key LIKE $1`,
        [`support-ticket:${ticket.ref}:%`])).rows;
      expect(mails).toHaveLength(1);
      expect(mails[0].dedup_key).toMatch(new RegExp(`^support-ticket:${ticket.ref}:[0-9a-f]{32}$`));
      const atts = (await db.query(
        `SELECT name, content_type, convert_from(content, 'UTF8') AS text FROM mail_outbox_attachments WHERE mail_id = $1`,
        [mails[0].id])).rows;
      expect(atts).toEqual([{ name: 'probe.txt', content_type: 'text/plain', text: 'probe-bytes' }]);
      const again = await admin.api.call('post', `/support-centre/tickets/${ticket.id}/send`, { reason: REASON });
      expect(again.status).toBe(200);
      const recount = (await db.query(
        `SELECT count(*)::int AS n FROM mail_outbox WHERE kind = 'support_ticket' AND dedup_key LIKE $1`,
        [`support-ticket:${ticket.ref}:%`])).rows[0].n;
      expect(recount).toBe(1);
      await db.query(`DELETE FROM support_events WHERE ticket_id = $1`, [ticket.id]);
      await db.query(`DELETE FROM support_tickets WHERE id = $1`, [ticket.id]);
    } finally {
      await resetSwitches();
      await db.query(`UPDATE settings SET value = '""'::jsonb WHERE key = 'support.company_email'`);
    }
  });
});
