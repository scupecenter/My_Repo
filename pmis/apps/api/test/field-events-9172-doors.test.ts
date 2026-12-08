import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 9172 (BR2, P-M15 + P-L6): field_event_record needs the sites edit right (view is not enough),
 * repeats the GPS accuracy and fix-age gates, refuses a crew member outside the site's scope without
 * naming the id, and bounds the payload. Rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
let viewerId: string;
let outsiderId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  viewerId = (await makeUser(db)).id;
  await grantProfile(db, viewerId, [['sites', 'view']]);
  outsiderId = (await makeUser(db, { assigned: false })).id;
});
afterAll(async () => { await db.end(); });

const checkin = (crew: string[], over: Record<string, unknown> = {}) => ({
  kind: 'crew_checkin', crew_member_ids: crew, checked_in_at: new Date().toISOString(),
  gps_captured_at: new Date(Date.now() - 10_000).toISOString(), lat: 32.9, lon: 13.19, accuracy_m: 20, ...over,
});

describe('field events 9172 doors', () => {
  it('edit right, accuracy, fix age, crew scope without an id, payload bound', async () => {
    await db.query('BEGIN');
    try {
      const fails = async (run: () => Promise<unknown>, re: RegExp) => {
        await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s');
      };
      const site = (await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
         SELECT 'ZZ-FE-9172', 'field door test', 1, id, now() FROM workflow_definitions ORDER BY version LIMIT 1 RETURNING id`)).rows[0].id;
      const call = (p: unknown) => db.query('SELECT field_event_record($1::uuid, $2, $3::jsonb, NULL, now()) AS r', [site, (p as { kind: string }).kind, JSON.stringify(p)]);

      await beginAs(db, viewerId);
      await fails(() => call(checkin([adminId])), /action_forbidden|not_found|insufficient/);

      await beginAs(db, adminId);
      const ok = await call(checkin([adminId]));
      expect(ok.rows[0].r.kind).toBe('crew_checkin');
      await fails(() => call(checkin([adminId], { accuracy_m: 5000 })), /geofence_inaccurate|validation/);
      await fails(() => call(checkin([adminId], { gps_captured_at: new Date(Date.now() - 3_600_000).toISOString() })), /geofence_stale|validation/);
      await fails(() => call(checkin([adminId], { gps_captured_at: null })), /geofence_stale|validation/);
      // parity with the TypeScript gate: a fix without a numeric accuracy, and a fix from the server's future, are refused at the door too
      await fails(() => call(checkin([adminId], { accuracy_m: null })), /geofence_inaccurate|validation/);
      await fails(() => call({ ...checkin([adminId]), accuracy_m: undefined }), /geofence_inaccurate|validation/);
      await fails(() => call(checkin([adminId], { accuracy_m: '20' })), /geofence_inaccurate|validation/);
      await fails(() => call(checkin([adminId], { checked_in_at: new Date(Date.now() + 600_000).toISOString(), gps_captured_at: new Date(Date.now() + 600_000).toISOString() })), /geofence_stale|validation/);
      await db.query('SAVEPOINT c');
      let msg = '';
      try { await call(checkin([outsiderId])); } catch (e) { msg = String((e as Error).message); }
      await db.query('ROLLBACK TO c');
      expect(msg).toMatch(/crew_member_out_of_scope|validation/);
      expect(msg).not.toContain(outsiderId);
      // no user id oracle: a random id that is no user at all answers exactly like a user out of scope
      let msg2 = '';
      await db.query('SAVEPOINT d');
      try { await call(checkin([randomUUID()])); } catch (e) { msg2 = String((e as Error).message); }
      await db.query('ROLLBACK TO d');
      expect(msg2).toMatch(/crew_member_out_of_scope/);
      expect(msg2).toBe(msg);
      expect(msg2).not.toMatch(/unknown_crew_member/);
      await fails(() => call(checkin([adminId], { note: 'x'.repeat(140_000) })), /too_large|validation/);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
