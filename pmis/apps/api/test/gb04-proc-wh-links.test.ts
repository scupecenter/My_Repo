import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin, type Site } from './wf-helpers';

/**
 * Migration 4210 (registers review 2026-12-05, G-B04): entry-time checks for the 5 procurement/warehouse links
 * (grid-power/meetings/contract_boq -> procurement, as_built/tools_equipment -> warehouse). Direct-SQL inserts, the
 * trigger-coverage pattern: a bogus or malformed id is refused at entry, a row without the link is accepted, and an
 * empty value is cleared. The accept path (an approved target passes) is not covered here — it needs a full approved
 * record through the API; the lookup is the same code as register_link_rules(), covered by invoice-links.test.ts.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin.user.id]);
  await db.query('SELECT pg_advisory_lock(771010)');
  site = await makeSite(db, 3, { prefix: 'GB04A' });
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(771010)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const insertRec = (register_key: string, data: Record<string, unknown>) =>
  db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, levels_required, data, custom, created_by, level_opened_at)
     VALUES (gen_random_uuid(), $1, NULL, $2, 3, false, true, 'entry', 1, $3::jsonb, '{}'::jsonb, $4, now()) RETURNING id, data`,
    [register_key, site.id, JSON.stringify(data), admin.user.id],
  );

const LINKS: { register: string; field: string }[] = [
  { register: 'gecol', field: 'procurement_record_id' },
  { register: 'meetings', field: 'procurement_record_id' },
  { register: 'contract_boq', field: 'procurement_record_id' },
  { register: 'as_built', field: 'warehouse_record_id' },
  { register: 'tools_equipment', field: 'warehouse_record_id' },
];

describe('gb04 proc/wh links (4210)', () => {
  it('creates the trigger', async () => {
    const t = await db.query(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'register_records'::regclass AND tgname = 'b_gb04_proc_wh_links'`,
    );
    expect(t.rows.map((r) => r.tgname)).toContain('b_gb04_proc_wh_links');
  });

  describe.each(LINKS)('$register.$field', ({ register, field }) => {
    it('rejects a bogus link id at entry', async () => {
      await expect(insertRec(register, { [field]: '11111111-1111-1111-1111-111111111111' })).rejects.toThrow(
        /validation_failed|link_not_found/,
      );
    });
    it('rejects a malformed link id at entry', async () => {
      await expect(insertRec(register, { [field]: 'not-a-uuid' })).rejects.toThrow(/validation_failed|invalid/);
    });
    it('accepts a row without the link (control)', async () => {
      const r = await insertRec(register, {});
      expect(r.rows).toHaveLength(1);
    });
    it('clears an empty link value', async () => {
      const r = await insertRec(register, { [field]: '' });
      expect(r.rows[0].data[field]).toBeUndefined();
    });
  });
});
