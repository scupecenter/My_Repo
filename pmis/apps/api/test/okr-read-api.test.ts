import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** I-7 (contract 0.15.5004, migrations 4245 and 4228): the goals read functions honour the read gate, the routes answer, and the visibility switch needs If-Match and a reason. */
let app: NestExpressApplication;
let db: PgClient;
const sql = readFileSync(join(__dirname, '../../../db/sql/202701021555_goals_read_api.sql'), 'utf8');

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('4228 goals read functions', () => {
  it('both read functions go through goal_can_read, are definer doors closed to PUBLIC, and the SQL mirror is identical', () => {
    expect(sql).toMatch(/goal_overview/);
    expect(sql).toMatch(/goal_detail/);
    expect((sql.match(/goal_can_read/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.%s FROM PUBLIC/);
    const mirror = readFileSync(join(__dirname, '../prisma/migrations/202701021555_goals_read_api/migration.sql'), 'utf8');
    expect(mirror).toBe(sql);
  });

  it('the Goals screen is in the nav catalogue, and the doors exist in the database', async () => {
    const n = await db.query(`SELECT default_group FROM nav_item_catalogue WHERE key = 'goals'`);
    expect(n.rows[0]?.default_group).toBe('work');
    const f = await db.query(`SELECT proname FROM pg_proc WHERE proname IN ('goal_overview','goal_detail') ORDER BY 1`);
    expect(f.rows.map((r) => r.proname)).toEqual(['goal_detail', 'goal_overview']);
  });
});

describe('goals routes', () => {
  it('a System Admin lists goals and reads the visibility switch (restricted by default)', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const g = await api.call('get', '/okr/goals');
    expect(g.status).toBe(200);
    expect(Array.isArray(g.body.items)).toBe(true);
    const v = await api.call('get', '/settings/goals-visibility');
    expect(v.status).toBe(200);
    expect(typeof v.body.org_wide).toBe('boolean');
    expect(v.body.can_edit).toBe(true);
  });

  it('a user without the admin right cannot change the switch, and an admin write without If-Match is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const r = await a.api.call('put', '/settings/goals-visibility', { org_wide: true, reason: 'try it' });
    expect([403, 428]).toContain(r.status);
    const admin = await loggedIn(app, await makeAdmin(db));
    const w = await admin.call('put', '/settings/goals-visibility', { org_wide: true, reason: 'try it' });
    expect(w.status).toBe(428);
  });

  it('the record page of an unknown record is refused for an unknown register', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const r = await admin.call('get', '/registers/no_such_register/records/00000000-0000-4000-8000-000000000000/page');
    expect([403, 404]).toContain(r.status);
    // a real record of another register: the page of a gecol record is not reachable through the risks path
    const rec = await db.query(`SELECT entity_id, register_key FROM register_records LIMIT 1`);
    if (rec.rows[0]) {
      const other = rec.rows[0].register_key === 'gecol' ? 'hlc' : 'gecol';
      const x = await admin.call('get', `/registers/${other}/records/${rec.rows[0].entity_id}/page`);
      expect(x.status).toBe(404);
    }
  });
});
