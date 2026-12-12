import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { makeSite, plainAdmin, Site } from './wf-helpers';

/** The Dismantle stream of the Site Register (migration 4150, contract 0.15.4150): the fifth sub-section, read from the Dismantle register (Q41). */
const PREFIX = `DSM${randomBytes(3).toString('hex').toUpperCase()}`;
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

type Item = { site_code: string; dismantle?: { state: string; parts: Record<string, string> }; streams: { code: string; state: string; done_tasks: number; total_tasks: number }[] };

/** One Dismantle record of a part: `closed` = approved, current, closed with its RN reference (rules of 0021 and 0022). */
async function part(site: Site, type: 'cw' | 'te', closed: boolean): Promise<void> {
  const data = closed ? { rfd_date: '2026-01-05', work_start_date: '2026-01-06', work_end_date: '2026-01-09', closed: true, closing_rn_ref: 'RN-1' } : { rfd_date: '2026-01-05' };
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, approved_at, data, updated_at)
     VALUES (gen_random_uuid(), 'dismantle', $1, $2, $3, false, $4, $5, $6, $7::jsonb, now())`,
    [type, site.id, site.region, closed, closed ? 'approved' : 'entry', closed ? new Date() : null, JSON.stringify(data)],
  );
}

describe('Dismantle stream', () => {
  it('every workflow version has the DISMANTLE stream once, as the last sub-section', async () => {
    const r = await db.query(`SELECT w.id, count(*) FILTER (WHERE s.code = 'DISMANTLE') AS n, max(s.sort_order) FILTER (WHERE s.code = 'DISMANTLE') AS so,
        max(s.name_en) FILTER (WHERE s.code = 'DISMANTLE') AS en, max(s.name_ar) FILTER (WHERE s.code = 'DISMANTLE') AS ar
      FROM workflow_definitions w LEFT JOIN workflow_streams s ON s.workflow_id = w.id GROUP BY w.id`);
    expect(r.rowCount).toBeGreaterThan(0);
    for (const row of r.rows) expect({ n: Number(row.n), so: row.so, en: row.en, ar: row.ar }).toEqual({ n: 1, so: 99, en: 'Dismantle', ar: 'الفك' });
    // no stage points at it: the stage rail and the stream templates are unchanged
    expect((await db.query(`SELECT 1 FROM stage_definitions WHERE stream_code = 'DISMANTLE'`)).rowCount).toBe(0);
  });

  it('shows the parts of a site (open, then closed) and lists only sites with a Dismantle record under ?stream=DISMANTLE', async () => {
    const admin = await plainAdmin(app, db);
    const withRec = await makeSite(db, 1, { prefix: PREFIX });
    const without = await makeSite(db, 1, { prefix: PREFIX });
    await part(withRec, 'cw', false);

    let res = await admin.api.call('get', `/sites?q=${PREFIX}&limit=200`);
    expect(res.status).toBe(200);
    const by = (body: { items: Item[] }, s: Site): Item => body.items.find((i) => i.site_code === s.code) as Item;
    expect(by(res.body, without).dismantle).toBeUndefined();
    expect(by(res.body, without).streams.find((x) => x.code === 'DISMANTLE')).toMatchObject({ state: 'na', done_tasks: 0, total_tasks: 0 });
    expect(by(res.body, withRec).dismantle).toEqual({ state: 'open', parts: { cw: 'open' } });
    expect(by(res.body, withRec).streams.find((x) => x.code === 'DISMANTLE')).toMatchObject({ state: 'in_progress', done_tasks: 0, total_tasks: 1 });

    // a closed TE part beside the open CW part: the site is still open
    await part(withRec, 'te', true);
    res = await admin.api.call('get', `/sites?q=${PREFIX}&limit=200`);
    expect(by(res.body, withRec).dismantle).toEqual({ state: 'open', parts: { cw: 'open', te: 'closed' } });
    expect(by(res.body, withRec).streams.find((x) => x.code === 'DISMANTLE')).toMatchObject({ state: 'in_progress', done_tasks: 1, total_tasks: 2 });

    const only = await admin.api.call('get', `/sites?q=${PREFIX}&stream=DISMANTLE&limit=200`);
    expect(only.status).toBe(200);
    expect(only.body.items.map((i: Item) => i.site_code)).toEqual([withRec.code]);

    // every part closed: the site is closed and the stream is done
    await db.query(
      `UPDATE register_records SET state = 'approved', is_current = true, approved_at = now(),
         data = '{"rfd_date":"2026-01-05","closed":true,"closing_rn_ref":"RN-2"}'::jsonb WHERE site_id = $1 AND record_type = 'cw'`,
      [withRec.id],
    );
    res = await admin.api.call('get', `/sites?q=${PREFIX}&limit=200`);
    expect(by(res.body, withRec).dismantle).toEqual({ state: 'closed', parts: { cw: 'closed', te: 'closed' } });
    expect(by(res.body, withRec).streams.find((x) => x.code === 'DISMANTLE')).toMatchObject({ state: 'done', done_tasks: 2, total_tasks: 2 });
  });

  it('a voided record is not a part', async () => {
    const admin = await plainAdmin(app, db);
    const s = await makeSite(db, 1, { prefix: PREFIX });
    await part(s, 'cw', false);
    await db.query(`UPDATE register_records SET state = 'voided', voided_at = now() WHERE site_id = $1`, [s.id]);
    const res = await admin.api.call('get', `/sites?q=${s.code}`);
    expect((res.body.items[0] as Item).dismantle).toBeUndefined();
  });
});
