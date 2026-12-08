import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * REP2-F2 (migration 9154, contract 0.15.9154): the employee directory — GET /staff-registry/directory lists and
 * searches the registry for every signed-in employee, with the same field visibility as the card. The admin list
 * (GET /staff-registry, #3410) stays the administrators' full rows. All people and numbers are synthetic.
 */
const sql = readFileSync(resolve(__dirname, '../prisma/migrations/9154_staff_directory/migration.sql'), 'utf8');
const mirror = readFileSync(resolve(__dirname, '../../../db/sql/9154_staff_directory.sql'), 'utf8');

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const ids: string[] = [];
const REASON = 'Directory check (test)';

async function addRow(name: string, team: string, region: string, status: string): Promise<string> {
  for (;;) {
    const id = String(randomInt(9500, 10000));
    if (ids.includes(id)) continue;
    const phone = `+218 9${randomInt(0, 10)} ${String(randomInt(0, 1000)).padStart(3, '0')} ${String(randomInt(0, 10000)).padStart(4, '0')}`;
    const email = `dir.${id}.${randomInt(0, 1e6)}@example.com`;
    const r = await db.query(
      `INSERT INTO staff_registry (employee_id, name_en, name_ar, email, phone, position, team, region, status)
       VALUES ($1, $2, 'موظف تجريبي', $3, $4, 'Directory Engineer', $5, $6, $7) ON CONFLICT DO NOTHING RETURNING employee_id`,
      [id, name, email, phone, team, region, status],
    ).catch(() => ({ rowCount: 0 }));
    if (r.rowCount === 1) {
      ids.push(id);
      return id;
    }
  }
}

const dir = (who: Actor, qs: string) => who.api.call('get', `/staff-registry/directory${qs}`);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
  await addRow('Dir Alpha', 'cw', 'Tripoli', 'active');
  await addRow('Dir Beta', 'te', 'Middle', 'active');
  await addRow('Dir Gamma', 'cw', 'Tripoli', 'inactive');
});

afterAll(async () => {
  await db.query(`DELETE FROM staff_registry WHERE employee_id = ANY($1)`, [ids]);
  await db.end();
  await app.close();
});

describe('REP2-F2 the employee directory (migration 9154)', () => {
  it('the Prisma copy is the same file as the db/sql mirror, and the migration adds no table, policy or grant', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/CREATE TABLE|CREATE POLICY|DROP POLICY|GRANT .* ON staff_registry|REVOKE .* ON staff_registry/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION people_staff_directory\(p_q text, p_team text, p_region text, p_status text, p_limit integer, p_cursor text\)/);
    expect(sql).toMatch(/SET search_path = pg_catalog, public, pg_temp/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION people_staff_directory\(text, text, text, text, integer, text\) TO pmis_app/);
  });

  it('lists active rows for every signed-in employee, with search, filters and cursor paging', async () => {
    const all = await dir(plain, '?q=Dir%20&limit=50');
    expect(all.status).toBe(200);
    const found = (all.body.items as { employee_id: string }[]).map((x) => x.employee_id);
    expect(found).toContain(ids[0]);
    expect(found).toContain(ids[1]);
    expect(found).not.toContain(ids[2]); // inactive is out by default
    expect(all.body.page).toEqual({ limit: 50, next_cursor: null });

    const one = await dir(plain, `?q=${ids[1]}`);
    expect((one.body.items as { employee_id: string }[]).map((x) => x.employee_id)).toEqual([ids[1]]);

    const team = await dir(plain, '?q=Dir%20&team=te');
    expect((team.body.items as { employee_id: string }[]).map((x) => x.employee_id)).toEqual([ids[1]]);

    const inactive = await dir(plain, '?q=Dir%20&status=inactive');
    expect((inactive.body.items as { employee_id: string }[]).map((x) => x.employee_id)).toEqual([ids[2]]);

    const region = await dir(plain, '?q=Dir%20&region=Middle&status=all');
    expect((region.body.items as { employee_id: string }[]).map((x) => x.employee_id)).toEqual([ids[1]]);

    const p1 = await dir(plain, '?q=Dir%20&limit=1');
    expect(p1.body.items).toHaveLength(1);
    expect(p1.body.page.next_cursor).toBeTruthy();
    const p2 = await dir(plain, `?q=Dir%20&limit=1&cursor=${encodeURIComponent(p1.body.page.next_cursor as string)}`);
    expect(p2.body.items).toHaveLength(1);
    expect((p2.body.items as { employee_id: string }[])[0]!.employee_id).not.toBe((p1.body.items as { employee_id: string }[])[0]!.employee_id);
  });

  it('applies the same field visibility as the card, and never matches a hidden contact by search', async () => {
    const card = await plain.api.call('get', `/staff-registry/${ids[0]}`);
    const tag = String(card.headers.etag);
    const patched = await admin.api.call('patch', `/staff-registry/${ids[0]}`, { hidden_fields: ['phone'], reason: REASON }, { 'If-Match': tag });
    expect(patched.status).toBe(200);
    const list = await dir(plain, `?q=${ids[0]}`);
    const row = (list.body.items as Record<string, unknown>[])[0]!;
    expect(row.phone).toBeNull();
    expect(row.hidden_fields).toEqual(['phone']);
    expect(row.email).toBeTruthy();
    const byPhone = await dir(plain, '?q=%2B218');
    expect((byPhone.body.items as { employee_id: string }[]).map((x) => x.employee_id)).not.toContain(ids[0]);
    const adminList = await dir(admin, `?q=${ids[0]}`);
    expect((adminList.body.items as Record<string, unknown>[])[0]!.phone).toBeTruthy();
  });

  it('answers 401 signed out, 422 for a bad team, status or region, and 400 for a bad cursor', async () => {
    expect((await new Api(app).raw('get', '/staff-registry/directory')).status).toBe(401);
    for (const qs of ['?team=bogus', '?status=bogus', '?region=Nowhere']) {
      const r = await dir(plain, qs);
      expect(r.status, qs).toBe(422);
      expect(r.body.code).toBe('validation_failed');
    }
    const badCursor = await dir(plain, '?cursor=not-a-cursor');
    expect(badCursor.status).toBe(400);
  });
});
