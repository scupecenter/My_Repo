import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { createRec, PROC, team } from './reg-helpers';
import type { Team } from './reg-helpers';

/**
 * Migration 8006 (CP-03): a doc_sequences row may belong to one register and one of its text fields. On record creation the
 * register_records trigger fills the numbered field with the next number of the active sequence when it is empty; a typed number
 * always wins; a register without an active sequence is untouched. The admin door creates the sequence with register_key and
 * number_field (an active text field of the register), with a reason, audited.
 */
let app: NestExpressApplication;
let db: PgClient;
let adminApi: Awaited<ReturnType<typeof loggedIn>>;
let tp: Team;

const SEQ_KEY = 'CP03-TEST-PR';
const seqBody = (extra: Record<string, unknown> = {}) => ({
  key: SEQ_KEY, register_key: 'procurement', number_field: 'pr_no',
  pattern: 'PR-{YYYY}-{SEQ:4}', reset: 'yearly', reason: 'CP-03 trigger test', ...extra,
});

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminApi = await loggedIn(app, await makeAdmin(db));
  tp = await team(app, db, 'procurement', 'procurement', 5);
  await db.query(`DELETE FROM doc_sequences WHERE key = $1`, [SEQ_KEY]);
});
afterAll(async () => {
  await db.query(`DELETE FROM doc_sequences WHERE key = $1`, [SEQ_KEY]);
  await db.end();
});

const createSeq = async (body: Record<string, unknown> = {}) => adminApi.api.call('post', '/number-sequences', seqBody(body));
/** The valid Procurement payload without its number (the trigger must fill it), and with one typed (the trigger must not touch it). */
const NO_NO = { scope: 'CW', delivery: 'Outsourced', pr_date: '2026-01-05', order_status: 'Open' };

describe('register number sequences (8006)', () => {
  it('refuses a register sequence with an unknown register, an unknown field or a form kind', async () => {
    expect((await createSeq({ key: 'CP03-BAD-REG', register_key: 'no_such' })).status).toBe(422);
    expect((await createSeq({ key: 'CP03-BAD-FLD', number_field: 'no_such' })).status).toBe(422);
    expect((await createSeq({ key: 'CP03-BAD-MIX', form_kind: 'pac' })).status).toBe(422);
    expect((await createSeq({ key: 'CP03-BAD-NOFLD', number_field: undefined })).status).toBe(422);
  });

  it('creates the sequence and fills an empty PR No. on record creation, counting up', async () => {
    const res = await createSeq();
    expect(res.status).toBe(201);
    expect(res.body.register_key).toBe('procurement');
    expect(res.body.number_field).toBe('pr_no');

    const a = await createRec(tp, { ...NO_NO });
    expect(a.data.pr_no).toMatch(/^PR-\d{4}-\d{4}$/);
    const b = await createRec(tp, { ...NO_NO });
    expect(b.data.pr_no).toMatch(/^PR-\d{4}-\d{4}$/);
    expect(b.data.pr_no).not.toBe(a.data.pr_no);
  });

  it('never replaces a typed number', async () => {
    const typed = await createRec(tp, { ...NO_NO, pr_no: 'PR-TYPED-77' });
    expect(typed.data.pr_no).toBe('PR-TYPED-77');
  });

  it('leaves the field empty once the sequence is inactive (the register opts out)', async () => {
    const cur = await adminApi.api.call('get', '/number-sequences');
    const seq = (cur.body.items as Record<string, unknown>[]).find((x) => x.key === SEQ_KEY) as { version: number };
    const off = await adminApi.api.call('patch', `/number-sequences/${SEQ_KEY}`, { is_active: false, reason: 'CP-03 opt out test' }, { 'If-Match': `"${seq.version}"` });
    expect(off.status).toBe(200);
    const rec = await createRec(tp, { ...NO_NO });
    expect(rec.data.pr_no ?? null).toBeNull();
  });
});
