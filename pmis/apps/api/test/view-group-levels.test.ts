import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 0992: sv_strip also knows columns.group (the grouping levels of a view) and keeps the other column keys, the rules among them. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('sv_strip and columns.group', () => {
  it('knows the group key (changed in place) and keeps the levels of visible columns in order', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.sv_strip(text,jsonb,jsonb,jsonb)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain(`'group'`);
    expect(def).toContain(`'rules'`);
    const cols = { order: ['site'], group: ['site', 'region'] };
    const r = (await db.query(`SELECT sv_strip('sites', '{}'::jsonb, $1::jsonb, '[]'::jsonb) AS s`, [JSON.stringify(cols)])).rows[0].s;
    expect(r.columns.group).toEqual(['site', 'region']);
    expect(r.columns.order).toEqual(['site']);
    expect(r.stripped).toBe(0);
  });
});
