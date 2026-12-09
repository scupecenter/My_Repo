import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, newRole } from './wf-helpers';

/**
 * Migration 0840 (N-109): the regions are managed in Lists. Every write below runs inside a transaction that is rolled back, because the
 * throw-away database is shared by every test file and other suites count the seven seeded regions. The last block proves that the region
 * scope of an actor is read exactly as before for ids 1..7 (no permission logic changed).
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const inTx = async (fn: () => Promise<void>) => {
  await db.query('BEGIN');
  try {
    await fn();
  } finally {
    await db.query('ROLLBACK');
  }
};
const addRegionValue = (code: string, en: string) =>
  db.query(`INSERT INTO list_values (catalogue_code, code, label_en, label_ar) VALUES ('Regions', $1, $2, $3)`, [code, en, `${en} ar`]);

describe('the list Regions', () => {
  it('mirrors the seven regions and keeps their ids', async () => {
    const r = await db.query(`SELECT r.id, r.code, v.label_en FROM regions r JOIN list_values v ON v.catalogue_code = 'Regions' AND lower(v.code) = lower(r.code) WHERE r.id <= 7 ORDER BY r.id`);
    expect(r.rows.map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(r.rows[0]).toMatchObject({ code: 'TRIPOLI', label_en: 'Region 1' });
    const c = await db.query(`SELECT critical FROM list_catalogues WHERE code = 'Regions'`);
    expect(c.rows[0].critical).toBe(true);
  });

  it('a new value becomes the next free region id, and a rename and a reorder write through', async () => {
    await inTx(async () => {
      await addRegionValue('N109X', 'North Test');
      const r = await db.query(`SELECT id, name_en, name_ar, is_active FROM regions WHERE code = 'N109X'`);
      expect(r.rows[0]).toMatchObject({ name_en: 'North Test', name_ar: 'North Test ar', is_active: true });
      expect(r.rows[0].id).toBeGreaterThan(7);
      await db.query(`UPDATE list_values SET label_en = 'North Renamed', sort_order = 5 WHERE catalogue_code = 'Regions' AND code = 'N109X'`);
      const u = await db.query(`SELECT name_en, sort_order, version FROM regions WHERE code = 'N109X'`);
      expect(u.rows[0]).toMatchObject({ name_en: 'North Renamed', sort_order: 5, version: 2 });
    });
    expect((await db.query(`SELECT 1 FROM regions WHERE code = 'N109X'`)).rowCount).toBe(0);
  });

  it('hides an unused region, refuses to hide a used one and never deletes', async () => {
    await inTx(async () => {
      await addRegionValue('N109Y', 'Hide Test');
      const id = (await db.query(`SELECT id FROM regions WHERE code = 'N109Y'`)).rows[0].id as number;
      await db.query(`UPDATE list_values SET is_active = false WHERE catalogue_code = 'Regions' AND code = 'N109Y'`);
      expect((await db.query('SELECT is_active FROM regions WHERE id = $1', [id])).rows[0].is_active).toBe(false);
      await db.query(`UPDATE list_values SET is_active = true WHERE catalogue_code = 'Regions' AND code = 'N109Y'`);
      await db.query('INSERT INTO role_default_regions (role_id, region_id) VALUES ($1, $2)', [await newRole(db), id]);
      expect(Number((await db.query('SELECT (public.region_references($1) ->> \'roles\')::int AS n', [id])).rows[0].n)).toBe(1);
      await db.query('SAVEPOINT s');
      await expect(db.query(`UPDATE list_values SET is_active = false WHERE catalogue_code = 'Regions' AND code = 'N109Y'`)).rejects.toThrow(/in_use/);
      await db.query('ROLLBACK TO SAVEPOINT s');
      await db.query('SAVEPOINT d');
      await expect(db.query(`DELETE FROM list_values WHERE catalogue_code = 'Regions' AND code = 'N109Y'`)).rejects.toThrow(/never deleted/);
      await db.query('ROLLBACK TO SAVEPOINT d');
    });
  });
});

describe('the region scope of an actor is read as before for ids 1..7', () => {
  it('GET /regions marks only the assigned regions visible and lists all seven in order', async () => {
    const a = await actor(app, db, { level: 'view', regions: [2, 5], modules: null });
    const res = await a.api.call('get', '/regions');
    expect(res.status).toBe(200);
    const items = res.body.items as { id: number; visible: boolean }[];
    expect(items.filter((i) => i.id <= 7).map((i) => i.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(items.filter((i) => i.visible).map((i) => i.id)).toEqual([2, 5]);
    expect(items.every((i) => typeof (i as { site_count?: number }).site_count === 'number')).toBe(true);
    const r = await db.query('SELECT app_resolve_region_ids($1::uuid) AS v', [a.user.id]);
    expect(r.rows[0].v).toBe('2,5');
  });
});
