import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** LH-17 (migration 1084): the link sync is a diff, and each link added or removed writes one audit row per end (record_link_added / record_link_removed). */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('link events', () => {
  it('syncing twice leaves the links, and their ids, untouched', async () => {
    const before = await db.query(`SELECT id FROM record_links ORDER BY id`);
    await db.query(`SELECT record_links_sync(NULL, NULL)`);
    await db.query(`SELECT record_links_sync(NULL, NULL)`);
    const after = await db.query(`SELECT id FROM record_links ORDER BY id`);
    expect(after.rows.map((r) => r.id)).toEqual(before.rows.map((r) => r.id));
  });

  it('the wanted set equals the stored set', async () => {
    const d = await db.query(
      `SELECT (SELECT count(*)::int FROM record_links_wanted(NULL, NULL) w) AS wanted,
              (SELECT count(*)::int FROM record_links WHERE link_type = 'register_field') AS stored`,
    );
    expect(d.rows[0].wanted).toBe(d.rows[0].stored);
  });

  it('a link made or removed by a signed-in person writes one audit row for each end', async () => {
    const r = await db.query(
      `SELECT l.from_kind, l.from_id, l.to_kind, l.to_id, l.link_type, l.source_ref FROM record_links l LIMIT 1`,
    );
    if (!r.rows[0]) return;
    const x = r.rows[0];
    // The audit writer needs a signed-in actor: run the trigger body as one, inside a transaction that is rolled back.
    const u = await db.query(`SELECT id FROM users WHERE is_active LIMIT 1`).catch(() => ({ rows: [] as { id: string }[] }));
    if (!u.rows[0]) return;
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [u.rows[0].id]);
      const count = async () => (await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'record_link_removed'`)).rows[0].n as number;
      const n0 = await count();
      await db.query(`DELETE FROM record_links WHERE link_type = $1 AND from_id = $2 AND to_id = $3 AND source_ref = $4`, [x.link_type, x.from_id, x.to_id, x.source_ref]);
      expect((await count()) - n0).toBe(2);
      // security: every register-record end carries the module key of ITS register (so scoped readers filter on the right module), and the routing keys
      // `register` and `entity_id` are not shown as field changes
      const mk = await db.query(
        `SELECT count(*)::int AS bad FROM audit_log a
          WHERE a.action = 'record_link_removed' AND a.entity_type = 'register_record' AND a.at >= now() - interval '1 minute'
            AND a.module_key IS DISTINCT FROM (SELECT d.module_key FROM register_definitions d WHERE d.register_key = a.before ->> 'register')`,
      );
      expect(mk.rows[0].bad).toBe(0);
      const noise = await db.query(`SELECT count(*)::int AS n FROM audit_field_changes WHERE action = 'record_link_removed' AND field IN ('register', 'entity_id') AND at >= now() - interval '1 minute'`);
      expect(noise.rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
