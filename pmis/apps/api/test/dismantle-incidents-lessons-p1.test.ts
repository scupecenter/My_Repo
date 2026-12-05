import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4143 (records review P1): dismantle RFD file, recovered materials, disposal, cost, restoration;
 * incidents reporter, location, authority ref, evidence, people detail, action owner/due;
 * lessons owner, due date, applied-to sites, effectiveness, evidence. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('dismantle, incidents and lessons P1 fields (4143)', () => {
  it('seeds the new fields with their types', async () => {
    const f = await db.query(
      `SELECT register_key, code, field_type FROM register_fields WHERE (register_key, code) IN
       (('dismantle','rfd_file'),('dismantle','recovered_materials'),('dismantle','disposal_method'),('dismantle','dismantle_cost'),('dismantle','restoration_verified'),
        ('incidents','reporter'),('incidents','location_detail'),('incidents','authority_ref'),('incidents','evidence_file'),('incidents','injured_names'),('incidents','witness'),('incidents','action_owner'),('incidents','action_due_date'),
        ('lessons_learned','lesson_owner'),('lessons_learned','action_due_date'),('lessons_learned','applied_to_sites'),('lessons_learned','effectiveness_checked'),('lessons_learned','evidence_file')) ORDER BY 1, 2`,
    );
    expect(f.rows.length).toBe(18);
    const by = Object.fromEntries(f.rows.map((r) => [`${r.register_key}.${r.code}`, r.field_type]));
    expect(by['dismantle.rfd_file']).toBe('file');
    expect(by['dismantle.disposal_method']).toBe('list');
    expect(by['incidents.reporter']).toBe('user');
    expect(by['incidents.evidence_file']).toBe('file');
    expect(by['lessons_learned.lesson_owner']).toBe('user');
    expect(by['lessons_learned.applied_to_sites']).toBe('multi_site');
    expect(by['lessons_learned.effectiveness_checked']).toBe('yes_no');
  });
});
