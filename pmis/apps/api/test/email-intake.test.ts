import type { Client as PgClient } from 'pg';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { classifyHeaders, firstColumnValues, normalizeWord, previewNames, type InboxRules } from '../src/email-intake/email-intake-classify';
import type { FreeTable } from '../src/master-import/free-layout';

/**
 * Migration 10520 (C5-7): email as an inbox source. The setting (admin only, reason, If-Match, audited), the gateway gate
 * (switch, shared token of mail.email_in, sender allowlist, mailbox address), the log (one row per mail, redelivery answers
 * the existing row), the gateway staging door (the intake_stage loop without a signed-in actor), the reviewer notice and
 * the automatic reply. The classifier is pure: the same DI-7 rule schema as the file box, one fixed tie-break.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const set = (body: unknown, reason: string, version: number | null) =>
  db.query('SELECT admin_set_imports_email_inbox($1::jsonb, $2, $3::int) AS j', [JSON.stringify(body), reason, version]);
const body = (over: Record<string, unknown> = {}) => ({
  enabled: false, mailbox_address: '', allowed_senders: [], max_attachment_mb: 5, reply_on_reject: true, quarantine_on_reject: true, ...over,
});
const tableOf = (headers: string[], firstCol: (string | null)[]): FreeTable => ({
  sheet: 'Sheet1', title: null, header_row: 1, first_row: 2, last_row: 1 + firstCol.length,
  columns: headers.map((h, i) => ({ col: String.fromCharCode(65 + i), header: h, key: h.toLowerCase().replace(/[^a-z0-9]+/g, '_'), type: 'text' as const, filled: firstCol.length })),
  rows: firstCol.map((v, i) => ({ row_no: i + 2, values: { [headers[0]!.toLowerCase().replace(/[^a-z0-9]+/g, '_')]: v } })),
  dropped: [], notes: [],
});
const rules: InboxRules = {
  enabled: true, min_score: 2,
  rules: [
    { kind: 'site', words: ['site', 'location', 'موقع'] },
    { kind: 'contractor', words: ['contractor', 'company', 'مقاول'] },
    { kind: 'user', words: ['person', 'name', 'اسم'] },
  ],
};

describe('email attachment classifier (10520)', () => {
  it('scores headers against the rules, breaks ties site first, and strips Arabic diacritics', () => {
    expect(classifyHeaders(['Site name', 'Location code'], rules)).toMatchObject({ kind: 'site', score: 2, reason: 'ok' });
    expect(classifyHeaders(['Contractor company'], rules)).toMatchObject({ kind: 'contractor', score: 2, reason: 'ok' });
    expect(classifyHeaders(['اسم الشخص'], rules)).toMatchObject({ kind: 'user', score: 2, reason: 'ok' });
    // One word each for site and contractor: the tie goes to site, every time.
    expect(classifyHeaders(['Site', 'Contractor'], { ...rules, min_score: 1 })).toMatchObject({ kind: 'site', score: 1, reason: 'ok' });
    expect(classifyHeaders(['Site', 'Contractor'], rules)).toMatchObject({ kind: null, score: 1, reason: 'below_min_score' });
    expect(classifyHeaders(['Unrelated', 'Columns'], rules)).toMatchObject({ kind: null, reason: 'no_rule_matched' });
    expect(normalizeWord('مُوقع')).toBe('موقع');
  });

  it('takes the first column values in order, de-duplicated, and keeps unclassified names for the preview only', () => {
    const t = tableOf(['Site name'], ['Alpha', 'Beta', 'Alpha', '  ', 'Gamma']);
    expect(firstColumnValues(t)).toEqual(['Alpha', 'Beta', 'Gamma']);
    const classified = { sheet: 'S', title: null, header_row: 1, kind: 'site' as const, score: 2, matched_words: ['site'], reason: 'ok' as const, values: ['Alpha'] };
    const unclassified = { sheet: 'S', title: null, header_row: 1, kind: null, score: 0, matched_words: [], reason: 'no_rule_matched' as const, values: ['Alpha', 'Delta'] };
    expect(previewNames([classified, unclassified], new Set([normalizeWord('Alpha')]))).toEqual([{ sheet: 'S', names: ['Delta'] }]);
  });
});

describe('email inbox settings and doors (10520)', () => {
  it('reads the defaults, saves a valid change with one audit row, and refuses a stale version, an unknown key and a bad sender', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT imports_email_inbox_state() AS j')).rows[0].j;
    expect(st.enabled).toBe(false);
    expect(st.max_attachment_mb).toBe(5);
    expect(st.can_edit).toBe(true);
    const saved = (await set(body({ enabled: true, mailbox_address: 'intake@example.com', allowed_senders: ['ops@example.com', '@example.com'] }), 'open the intake mailbox', st.version)).rows[0].j;
    expect(saved.enabled).toBe(true);
    expect(saved.allowed_senders).toEqual(['ops@example.com', '@example.com']);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'email_inbox_settings_update' AND entity_id = 'imports.email_inbox'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    await db.query('SAVEPOINT a');
    await expect(set(body({ enabled: true }), 'stale', st.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set({ ...body(), extra: 1 }, 'unknown key', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ allowed_senders: ['not-an-address'] }), 'bad sender', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ max_attachment_mb: 99 }), 'too big', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await db.query('ROLLBACK');
  });

  it('gates the gateway: disabled, wrong token, blocked sender, wrong mailbox, then ok', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const gate = (token: string, from: string, to: string) =>
      db.query('SELECT email_inbox_gate($1::text, $2::text, $3::text) AS j', [token, from, to]).then((r) => r.rows[0].j);
    expect(await gate('x'.repeat(20), 'ops@example.com', 'intake@example.com')).toMatchObject({ ok: false, reason: 'email_inbox_disabled' });
    const mailSt = (await db.query('SELECT email_in_settings_state() AS j')).rows[0].j;
    await db.query('SELECT admin_set_email_in(true, $1::text, $2::text[], true, $3::text, $4::int)', ['a-very-long-shared-token', '{}', 'enable the inbound door for the test', mailSt.version]);
    await db.query('SELECT admin_set_imports_email_inbox($1::jsonb, $2, $3::int)', [
      JSON.stringify(body({ enabled: true, mailbox_address: 'intake@example.com', allowed_senders: ['ops@example.com'] })), 'open the inbox', null,
    ]);
    expect(await gate('wrong-token', 'ops@example.com', 'intake@example.com')).toMatchObject({ ok: false, reason: 'email_inbox_unauthorized' });
    expect(await gate('a-very-long-shared-token', 'stranger@example.org', 'intake@example.com')).toMatchObject({ ok: false, reason: 'email_inbox_sender_blocked' });
    expect(await gate('a-very-long-shared-token', 'ops@example.com', 'other@example.com')).toMatchObject({ ok: false, reason: 'email_inbox_wrong_mailbox' });
    expect(await gate('a-very-long-shared-token', 'ops@example.com', 'intake@example.com')).toMatchObject({ ok: true });
    await db.query('ROLLBACK');
  });

  it('logs a mail once, answers a redelivery with the same row, stages names without a signed-in actor, and queues the reply once', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const sha = 'a'.repeat(64);
    const id = (await db.query(
      `SELECT email_inbox_log_write('mid-1', 'ops@example.com', 'names.xlsx', $1::text, ARRAY['Sheet1']::text[], 'Sheet1', 'staged', 2, 1, NULL, '[{"sheet":"Sheet1","names":["Alpha"]}]'::jsonb, 'email batch 1', false) AS r`,
      [sha],
    )).rows[0].r;
    expect(typeof id).toBe('string');
    const found = (await db.query(`SELECT email_inbox_log_find('mid-1') AS j`)).rows[0].j;
    expect(found.id).toBe(id);
    expect(found.result).toBe('staged');
    const again = (await db.query(
      `SELECT email_inbox_log_write('mid-1', 'ops@example.com', 'names.xlsx', $1::text, ARRAY['Sheet1']::text[], 'Sheet1', 'staged', 2, 1, NULL, '[]'::jsonb, 'email batch 1', false) AS r`,
      [sha],
    )).rows[0].r;
    expect(again).toBe(id);
    const staged = (await db.query(
      `SELECT email_inbox_stage('email test batch', 'site', '[{"value":"Zebra Test Site","source":"email"}]'::jsonb) AS j`,
    )).rows[0].j;
    expect(staged.staged).toBe(1);
    const stagedAgain = (await db.query(
      `SELECT email_inbox_stage('email test batch', 'site', '[{"value":"Zebra Test Site","source":"email"}]'::jsonb) AS j`,
    )).rows[0].j;
    expect(stagedAgain.staged).toBe(0);
    expect(stagedAgain.already_waiting).toBe(1);
    const log = (await db.query(`SELECT email_inbox_log_json(NULL::text, NULL::text, 10) AS j`)).rows[0].j;
    expect(log.counts.staged).toBeGreaterThanOrEqual(1);
    expect(log.items[0].filename).toBe('names.xlsx');
    const reply1 = (await db.query(`SELECT email_inbox_reply('ops@example.com', 'Re: names', 'The file could not be used.', 'mid-1') AS r`)).rows[0].r;
    expect(typeof reply1).toBe('string');
    const reply2 = (await db.query(`SELECT email_inbox_reply('ops@example.com', 'Re: names', 'The file could not be used.', 'mid-1') AS r`)).rows[0].r;
    expect(reply2).toBeNull();
    const notified = (await db.query(`SELECT email_inbox_notify_reviewers('names.xlsx', 2, 'email batch 1') AS r`)).rows[0].r;
    expect(notified).toBeGreaterThanOrEqual(0);
    await db.query('ROLLBACK');
  });
});
