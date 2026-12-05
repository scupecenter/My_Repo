import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, startApp, superDb } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 4760 (UX-4): the display-only show-if rule of the Site Master columns and the site custom fields. Display only: the server never reads the rule, so a value
 * of a hidden column or field is still taken and kept. The suite leaves the rules it set cleared and its custom fields inactive.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let fieldsDelegate: Actor;
const TAG = randomBytes(3).toString('hex');
const code = (s: string) => `sif_${s}_${TAG}`;
const REASON = 'Show the airport note only for airport sites';
let a = '';
let b = '';
let req = '';
let ordA = 0;
let ordB = 0;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db, true);
  plain = await actor(app, db, { level: 'entry' });
  fieldsDelegate = await actor(app, db, { level: 'entry' });
  await delegate(db, fieldsDelegate.user.id, [['fields', 'edit']]);
  const ins = async (c: string, required: boolean): Promise<string> =>
    (await db.query(`INSERT INTO field_definitions (entity_type, code, label_en, label_ar, data_type, is_active, required) VALUES ('site', $1, $2, 'حقل', 'text', true, $3) RETURNING id`, [c, `Field ${c}`, required])).rows[0].id as string;
  a = await ins(code('a'), false);
  b = await ins(code('b'), false);
  req = await ins(code('req'), true);
  const cols = (await db.query(`SELECT ord FROM master_columns WHERE is_active AND ord > 4 ORDER BY ord LIMIT 2`)).rows as { ord: number }[];
  ordA = cols[0]!.ord;
  ordB = cols[1]!.ord;
});
afterAll(async () => {
  await db.query(`UPDATE master_columns SET show_if = NULL WHERE ord IN ($1, $2)`, [ordA, ordB]);
  await db.query(`UPDATE field_definitions SET is_active = false, required = false, show_if = NULL WHERE code LIKE $1`, [`%${TAG}%`]);
  await db.end();
  await app.close();
});

const master = (ord: number, rule: unknown, who: Actor = admin, headers: Record<string, string> = {}) => who.api.call('put', `/show-if/master/${ord}`, { rule, reason: REASON }, headers);
const custom = (id: string, rule: unknown, who: Actor = admin, headers: Record<string, string> = {}) => who.api.call('put', `/show-if/custom/${id}`, { rule, reason: REASON }, headers);

describe('show-if rule of a Site Master column (4760)', () => {
  it('sets, serves, validates, clears and is admin or fields delegate only', async () => {
    const rule = { when: [{ field: String(ordA), op: 'filled' }] };
    expect((await master(ordB, rule, plain)).status).toBe(403);
    const ok = await master(ordB, rule);
    expect(ok.status).toBe(200);
    expect(ok.body.show_if).toEqual(rule);
    const read = await plain.api.call('get', '/show-if');
    expect(read.status).toBe(200);
    expect(read.body.master[String(ordB)]).toEqual(rule);
    expect((await master(ordB, { when: [{ field: '99999', op: 'filled' }] })).status).toBe(422);
    expect((await master(ordB, { when: [{ field: String(ordB), op: 'filled' }] })).status).toBe(422);
    expect((await master(ordB, { states: ['entry'] })).status).toBe(422);
    expect((await master(ordB, { roles: ['no_such_role'] })).status).toBe(422);
    expect((await master(ordB, { when: [{ field: String(ordA), op: 'bad' }] })).status).toBe(422);
    expect((await master(ordB, rule, admin, { 'If-Match': '"999"' })).status).toBe(412);
    expect((await master(ordB, rule, fieldsDelegate)).status).toBe(200);
    const audit = await db.query(`SELECT 1 FROM audit_log WHERE action = 'site360.column_show_if_changed' LIMIT 1`);
    expect(audit.rows.length).toBe(1);
    expect((await master(ordB, null)).status).toBe(200);
    expect((await plain.api.call('get', '/show-if')).body.master[String(ordB)]).toBeUndefined();
  });
});

describe('show-if rule of a site custom field (4760)', () => {
  it('sets, serves, validates, refuses a required field, clears, and keeps the value (display only)', async () => {
    const rule = { when: [{ field: code('a'), op: 'eq', value: 'yes' }] };
    expect((await custom(b, rule, plain)).status).toBe(403);
    const ok = await custom(b, rule);
    expect(ok.status).toBe(200);
    expect(ok.body.show_if).toEqual(rule);
    expect((await plain.api.call('get', '/show-if')).body.custom[code('b')]).toEqual(rule);
    expect((await custom(b, { when: [{ field: 'no_such_field', op: 'filled' }] })).status).toBe(422);
    expect((await custom(b, { when: [{ field: code('b'), op: 'filled' }] })).status).toBe(422);
    expect((await custom(req, rule)).status).toBe(422);
    expect((await custom(b, rule, admin, { 'If-Match': '"999"' })).status).toBe(412);
    expect((await custom('00000000-0000-4000-8000-000000000000', rule)).status).toBe(404);
    // display only: nothing in the row but the rule changed, and the field definition still reads as before
    const row = (await db.query(`SELECT label_en, required, is_active FROM field_definitions WHERE id = $1`, [b])).rows[0];
    expect(row).toEqual({ label_en: `Field ${code('b')}`, required: false, is_active: true });
    expect((await custom(b, null)).status).toBe(200);
    expect((await plain.api.call('get', '/show-if')).body.custom[code('b')]).toBeUndefined();
  });
});
