import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newSite } from './calc-helpers';
import { makeTask } from './wf-helpers';
import { superDb } from './helpers';
import { regRow } from './legacy-rows';

/** U-18 (migration 3991): the SLA start event PR:<scope> reads the approved procurement register records (the typed table is retired). */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('SLA start event PR:<scope> (3991)', () => {
  it('is the earliest PR date of the scope on the site, from approved records only', async () => {
    const site = await newSite(db);
    const task = await makeTask(db, site, 'C4', 'open');
    const start = async (ref: string) => (await db.query(`SELECT public.sla_resolve_start($1, $2)::text AS d`, [task, ref])).rows[0].d as string | null;
    expect(await start('PR:CW')).toBeNull();
    await regRow(db, 'procurement', site.id, site.region, { scope: 'CW', pr_date: '2026-03-10' });
    await regRow(db, 'procurement', site.id, site.region, { scope: 'CW', pr_date: '2026-02-20' });
    await regRow(db, 'procurement', site.id, site.region, { scope: 'CW', pr_date: '2026-01-05' }, { state: 'entry' });
    await regRow(db, 'procurement', site.id, site.region, { scope: 'TE Installation', pr_date: '2026-01-01' });
    expect(await start('PR:CW')).toBe('2026-02-20');
    expect(await start('PR:TE Installation')).toBe('2026-01-01');
  });
});
