import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * RG-QI (D54, D33), migration 8055: Blocking of a Quality record and ITP Ready of a site are calculated (an unreleased Hold point, an NCR that is not closed, an open
 * Major snag block; a site is ITP ready when every Hold point of it is released). Pure checks on the functions plus one site with real records.
 */
let db: PgClient;
let site: string;
let admin: string;
const R = 5;

const blocking = async (type: string, data: Record<string, unknown>, snag: string | null = null): Promise<boolean> =>
  (await db.query(`SELECT quality_is_blocking($1, $2::jsonb, $3) AS b`, [type, JSON.stringify(data), snag])).rows[0].b;
const itpReady = async (): Promise<boolean> => (await db.query(`SELECT quality_site_itp_ready($1::uuid) AS r`, [site])).rows[0].r;
const add = async (type: string, data: Record<string, unknown>, state = 'approved', current = true): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
     VALUES (gen_random_uuid(), 'quality', $1, $2, $3, false, $4, $5, 1, 1, 0, $6, $7::jsonb) RETURNING id`,
    [type, site, R, current, state, admin, JSON.stringify(data)])).rows[0].id;

beforeAll(async () => {
  db = await superDb();
  site = (await makeSite(db, R)).id;
  admin = (await db.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id as string;
});
afterAll(async () => { await db.end(); });

describe('quality blocking (8055)', () => {
  it('a Hold point blocks until it is released; Witness and Review never block', async () => {
    expect(await blocking('itp', { point_type: 'Hold', result: 'Pending' })).toBe(true);
    expect(await blocking('qc', { point_type: 'hold' })).toBe(true);
    expect(await blocking('itp', { point_type: 'Hold', result: 'Fail', closed_date: '2026-11-01' })).toBe(true);
    expect(await blocking('itp', { point_type: 'Hold', result: 'Cleared' })).toBe(false);
    expect(await blocking('itp', { point_type: 'Hold', result: 'Pass' })).toBe(false);
    expect(await blocking('itp', { point_type: 'Hold', result: 'N/A' })).toBe(false);
    expect(await blocking('itp', { point_type: 'Hold', result: 'Pending', closed_date: '2026-11-01' })).toBe(false);
    expect(await blocking('itp', { point_type: 'Witness', result: 'Pending' })).toBe(false);
    expect(await blocking('itp', { point_type: 'Review' })).toBe(false);
  });
  it('an NCR blocks until it is closed', async () => {
    expect(await blocking('ncr', { result: 'Pending' })).toBe(true);
    expect(await blocking('ncr', {})).toBe(true);
    expect(await blocking('ncr', { result: 'Pending', closed_date: '2026-11-02' })).toBe(false);
    expect(await blocking('ncr', { result: 'Approved' })).toBe(false);
  });
  it('a snag blocks only while it is Major or Critical and open (the linked QC snag decides when there is one)', async () => {
    expect(await blocking('snag', { severity: 'MAJOR' })).toBe(true);
    expect(await blocking('snag', { severity: 'Critical' })).toBe(true);
    expect(await blocking('snag', { severity: 'MINOR' })).toBe(false);
    expect(await blocking('snag', { severity: 'MAJOR' }, 'open')).toBe(true);
    expect(await blocking('snag', { severity: 'MAJOR' }, 'fix_uploaded')).toBe(true);
    expect(await blocking('snag', { severity: 'MAJOR' }, 'in_review')).toBe(true);
    expect(await blocking('snag', { severity: 'MAJOR' }, 'closed')).toBe(false);
    expect(await blocking('snag', { severity: 'MAJOR' }, 'cancelled')).toBe(false);
    expect(await blocking('snag', { severity: 'MINOR' }, 'open')).toBe(false);
  });
});

describe('door block (8055)', () => {
  it('the three functions belong to pmis_definer, are closed to PUBLIC and open to pmis_app', async () => {
    for (const f of ['quality_is_released(jsonb)', 'quality_is_blocking(text,jsonb,text)', 'quality_site_itp_ready(uuid)']) {
      const r = (await db.query(
        `SELECT pg_get_userbyid(p.proowner) AS owner, has_function_privilege('pmis_app', p.oid, 'EXECUTE') AS app, has_function_privilege('pmis_definer', p.oid, 'EXECUTE') AS definer,
                coalesce((SELECT bool_or(a.grantee = 0) FROM aclexplode(p.proacl) a), false) AS public_exec
         FROM pg_proc p WHERE p.oid = $1::regprocedure`, [`public.${f}`])).rows[0];
      expect(r).toMatchObject({ owner: 'pmis_definer', app: true, definer: true, public_exec: false });
    }
  });
  it('a pmis_app session can call them', async () => {
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE pmis_app');
      expect((await db.query(`SELECT quality_is_blocking('ncr', '{}'::jsonb) AS b`)).rows[0].b).toBe(true);
      expect((await db.query(`SELECT quality_is_released('{"result":"Pass"}'::jsonb) AS b`)).rows[0].b).toBe(true);
    } finally { await db.query('ROLLBACK'); }
  });
});

describe('site ITP Ready (8055, D33)', () => {
  it('is ready with no Hold point, not ready with an unreleased one, ready again once the current version is released', async () => {
    expect(await itpReady()).toBe(true);
    await add('itp', { point_type: 'Witness', result: 'Pending' });
    await add('snag', { severity: 'MAJOR', result: 'Pending' });
    await add('ncr', { result: 'Pending' });
    expect(await itpReady()).toBe(true); // only Hold points count; the NCR and the snag block elsewhere
    const old = await add('itp', { point_type: 'Hold', result: 'Pending' });
    expect(await itpReady()).toBe(false);
    await add('itp', { point_type: 'Hold', result: 'Cleared' });
    expect(await itpReady()).toBe(false); // the other Hold is still unreleased
    await db.query(`ALTER TABLE register_records DISABLE TRIGGER USER`);
    try { await db.query(`UPDATE register_records SET is_current = false WHERE id = $1`, [old]); } finally { await db.query(`ALTER TABLE register_records ENABLE TRIGGER USER`); }
    expect(await itpReady()).toBe(true);
  });
  it('ignores a voided Hold point and one of another site', async () => {
    const other = (await makeSite(db, R)).id;
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'quality', 'itp', $1, $2, false, true, 'approved', 1, 1, 0, $3, '{"point_type":"Hold"}'::jsonb)`, [other, R, admin]);
    expect(await itpReady()).toBe(true);
    await add('itp', { point_type: 'Hold', result: 'Pending' }, 'voided');
    expect(await itpReady()).toBe(true);
  });
});
