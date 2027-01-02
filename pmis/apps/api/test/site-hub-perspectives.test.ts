import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, addAssignment, makeSite, Site } from './wf-helpers';

/**
 * Site Hub slice 2 (carrier #1156): the full authorized view and each menu as a partial perspective of the same
 * records/tasks, under the CURRENT source permissions inside the site's own region only. No menu permission exists:
 * holding a register's view in one region and sites view in another must not combine into seeing that register's
 * values in the second region - not in rows, sources, the filter count, search or a direct link. A broken
 * relation masks its value and substitutes no other source. Synthetic sites and records only.
 */
const TAG = `SH${randomBytes(3).toString('hex').toUpperCase()}`;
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

type Api = Awaited<ReturnType<typeof actor>>['api'];
const moduleOf = async (key: string): Promise<string> =>
  (await db.query(`SELECT module_key FROM register_definitions WHERE register_key = $1`, [key])).rows[0].module_key as string;

/** An approved dismantle CW record of the site (FN, ord 170, reads its rfd_date); region overridable to break the relation. */
const dismantleRecord = async (s: Site, rfd: string, region = s.region): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data, approved_at, current_level)
     VALUES (gen_random_uuid(), 1, 'dismantle', 'cw', $1, $2, 'approved', true, $3::jsonb, now(), 3) RETURNING id`,
    [s.id, region, JSON.stringify({ rfd_date: rfd })])).rows[0].id as string;

/** Sites view in regions 1+2, dismantle view in region 1 ONLY (two assignments, B3 tuples never cross). */
const crossReader = async () => {
  const a = await actor(app, db, { regions: [1, 2], grants: [['sites', 'view']] });
  await addAssignment(db, a.user.id, { regions: [1], grants: [[await moduleOf('dismantle'), 'view']] });
  return a;
};

const rows = async (api: Api, qs: string) => {
  const res = await api.call('get', `/site-master/master/rows?${qs}`);
  expect(res.status).toBe(200);
  return res.body as {
    total: number; filtered: number;
    rows: { site_code: string; values: Record<string, string | null>; sources?: Record<string, { kind: string; register_key?: string; record_id?: string }> }[];
  };
};

describe('register permission is judged inside the site region (no cross-region combination)', () => {
  it('rows and sources show the dismantle value in region 1 and mask it, with no id, in region 2', async () => {
    const s1 = await makeSite(db, 1, { prefix: TAG });
    const s2 = await makeSite(db, 2, { prefix: TAG });
    const r1 = await dismantleRecord(s1, '2026-07-01');
    const r2 = await dismantleRecord(s2, '2026-08-02');
    const a = await crossReader();

    const body = await rows(a.api, `site_code=${s1.code},${s2.code}&limit=200`);
    const byCode = new Map(body.rows.map((r) => [r.site_code, r]));
    expect(byCode.get(s1.code)!.values['170']).toBe('2026-07-01');
    expect(byCode.get(s1.code)!.sources?.['170']).toMatchObject({ kind: 'register', register_key: 'dismantle', record_id: r1 });
    // the same caller, the same menu, another region: value masked (so export carries nothing), no source entry, no id anywhere
    expect(byCode.get(s2.code)!.values['170']).toBeNull();
    expect(byCode.get(s2.code)!.sources?.['170']).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(r2);
    expect(JSON.stringify(body)).not.toContain('2026-08-02');

    const src2 = await a.api.call('get', `/site-master/sites/${s2.id}/sources`);
    expect(src2.status).toBe(200);
    const fn2 = (src2.body.cells as { letter: string; hidden: boolean; value: string | null; record_id?: string }[]).find((c) => c.letter === 'FN')!;
    expect(fn2).toMatchObject({ hidden: true, value: null });
    expect(fn2.record_id).toBeUndefined();
    expect(JSON.stringify(src2.body)).not.toContain(r2);
  });

  it('the advanced filter count and search are no oracle for the masked value', async () => {
    const s2 = await makeSite(db, 2, { prefix: TAG });
    await dismantleRecord(s2, '2026-09-03');
    const a = await crossReader();
    const tree = encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: 'm:170', operator: 'is', value: '2026-09-03' }] }));
    const filtered = await rows(a.api, `site_code=${s2.code}&filter=${tree}&limit=200`);
    expect(filtered.filtered).toBe(0);
    expect(filtered.rows).toEqual([]);
    // a caller with sites view in region 1 only does not find the region-2 site by search either
    const blind = await actor(app, db, { regions: [1], grants: [['sites', 'view']] });
    const searched = await rows(blind.api, `q=${s2.code}&limit=200`);
    expect(searched.filtered).toBe(0);
    expect(searched.rows).toEqual([]);
    const direct = await blind.api.call('get', `/site-master/sites/${s2.id}/sources`);
    expect(direct.status).toBe(404);
  });
});

describe('a broken relation', () => {
  it('masks the value and substitutes no other source', async () => {
    const s = await makeSite(db, 1, { prefix: TAG });
    // the feeding record sits in region 2 while its site is in region 1: the composite
    // site/region key forbids writing it that way, so the broken relation is made the
    // way legacy data would hold it (replica mode, no foreign-key trigger). The caller
    // reads sites in both regions and dismantle in the site's region only, so neither
    // the register permission nor row security masks it: only the broken relation does.
    const rec = await dismantleRecord(s, '2026-10-04');
    await db.query('SET session_replication_role = replica');
    try {
      await db.query('UPDATE register_records SET region_id = 2 WHERE id = $1', [rec]);
    } finally {
      await db.query('SET session_replication_role = origin');
    }
    const a = await crossReader();
    const body = await rows(a.api, `site_code=${s.code}&limit=200`);
    expect(body.rows[0]!.values['170']).toBeNull();
    expect(body.rows[0]!.sources?.['170']).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(rec);
    expect(JSON.stringify(body)).not.toContain('2026-10-04');
    const src = await a.api.call('get', `/site-master/sites/${s.id}/sources`);
    expect(src.status).toBe(200);
    const fn = (src.body.cells as { letter: string; hidden: boolean; broken?: boolean; value: string | null; record_id?: string }[]).find((c) => c.letter === 'FN')!;
    expect(fn).toMatchObject({ hidden: true, broken: true, value: null });
    expect(fn.record_id).toBeUndefined();
  });
});
