import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, startApp, superDb } from './helpers';
import { createRec, recPath, team, type Team } from './reg-helpers';

/** R3-20 / LH-5 (contract 0.15.1099, migration 1099): the on_target_void policy of the declared register links. */
let app: NestExpressApplication;
let db: PgClient;
let inc: Team;
let ll: Team;
let field: string;

const INC = { incident_date: '2026-11-20', incident_type: 'Theft', severity: 'Major', description: 'Cable theft', injured_count: 0 };
const LESSON = { lesson_date: '2026-11-20', title: 'Test lesson', category: 'Safety', lesson: 'Always check twice' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  inc = await team(app, db, 'incidents', 'incidents', 9);
  ll = await team(app, db, 'lessons_learned', 'lessons_learned', 9);
  // a fixed optional text field, away from the one the catalogue suite uses
  field = 'recommendation';
  const f = await db.query(`SELECT code FROM register_fields WHERE register_key = 'lessons_learned' AND code = $1 AND field_type = 'text' AND NOT required`, [field]);
  expect(f.rows.length).toBe(1);
});
afterAll(async () => {
  await db.end();
});

describe('on_target_void policy (LH-5)', () => {
  it('defaults to warn: the preflight lists the pointing rows and the void goes through', async () => {
    const { api } = await adminApi(app, db);
    const a = await createRec(inc, INC);
    expect((await inc.entry.api.call('get', recPath('incidents', a.id as string, '/void-link-check'))).body).toEqual({ items: [] });
    // declare the test link with the block policy
    const cur = (await api.call('get', '/settings/register-links')).body as { links: Record<string, unknown>[] };
    const put = await api.call('put', '/settings/register-links', {
      links: [...cur.links, { from_register: 'lessons_learned', field, to_register: 'incidents', on_target_void: 'block' }],
      reason: 'declare the void-policy test link',
    });
    expect(put.status).toBe(200);
    try {
      const row = await db.query(`SELECT on_target_void FROM register_links WHERE register_key = 'lessons_learned' AND field_code = $1`, [field]);
      expect(row.rows[0].on_target_void).toBe('block');
      // a row points at the record: the preflight counts it, never names it
      await createRec(ll, { ...LESSON, [field]: a.entity_id });
      const check = (await inc.entry.api.call('get', recPath('incidents', a.id as string, '/void-link-check'))).body as { items: Record<string, unknown>[] };
      expect(check.items).toEqual([expect.objectContaining({ register_key: 'lessons_learned', field_code: field, policy: 'block', rows: 1 })]);
      // block: the void is refused
      const refused = await api.call('post', recPath('incidents', a.id as string, '/void'), { reason: 'try the block' }, { 'If-Match': `"${a.version}"` });
      expect(refused.status).toBe(409);
      expect(refused.body.code ?? refused.body.problem?.code).toBe('link_target_blocked');
      // back to warn: the void goes through
      const now = (await api.call('get', '/settings/register-links')).body as { links: Record<string, unknown>[] };
      const warn = await api.call('put', '/settings/register-links', {
        links: now.links.map((l) => (l.from_register === 'lessons_learned' && l.field === field ? { ...l, on_target_void: 'warn' } : l)),
        reason: 'back to warn',
      });
      expect(warn.status).toBe(200);
      const check2 = (await inc.entry.api.call('get', recPath('incidents', a.id as string, '/void-link-check'))).body as { items: Record<string, unknown>[] };
      expect(check2.items).toEqual([expect.objectContaining({ policy: 'warn', rows: 1 })]);
      const cur2 = (await api.call('get', recPath('incidents', a.id as string))).body as { version: number };
      const ok = await api.call('post', recPath('incidents', a.id as string, '/void'), { reason: 'warn does not block' }, { 'If-Match': `"${cur2.version}"` });
      expect(ok.status).toBe(200);
    } finally {
      const now = (await api.call('get', '/settings/register-links')).body as { links: Record<string, unknown>[] };
      await api.call('put', '/settings/register-links', {
        links: now.links.map((l) => (l.from_register === 'lessons_learned' && l.field === field ? { ...l, enabled: false, on_target_void: 'warn' } : l)),
        reason: 'switch the test link off',
      });
    }
  });

  it('refuses an unknown policy value', async () => {
    const { api } = await adminApi(app, db);
    const cur = (await api.call('get', '/settings/register-links')).body as { links: Record<string, unknown>[] };
    const r = await api.call('put', '/settings/register-links', {
      links: [...cur.links, { from_register: 'lessons_learned', field: 'other_field', to_register: 'incidents', on_target_void: 'explode' }],
      reason: 'bad policy',
    });
    expect(r.status).toBe(422);
  });
});
