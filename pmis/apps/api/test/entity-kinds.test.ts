import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { ENTITY_KINDS } from '../src/relations/entity-related.rules';

/** Migration 4097 (F1 entity registry): the catalogue holds the six entity kinds, registers are read live, and entity_ref_valid checks a kind and a row. Rolled back. */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('entity kinds (4097)', () => {
  it('seeds every kind of the API constant and lists the registers too', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const j = (await db.query('SELECT entity_kind_catalog_json() AS j')).rows[0].j as { kinds: { kind: string; source: string }[] };
    for (const k of ENTITY_KINDS) expect(j.kinds.find((x) => x.kind === k)).toMatchObject({ source: 'entity' });
    expect(j.kinds.filter((x) => x.source === 'register').length).toBeGreaterThan(20);
    await db.query('ROLLBACK');
  });
  it('entity_ref_valid: a real row is valid, an unknown kind or id is not', async () => {
    await db.query('BEGIN');
    const site = (await db.query('SELECT id FROM sites LIMIT 1')).rows[0] as { id: string } | undefined;
    if (site) expect((await db.query(`SELECT entity_ref_valid('site', $1::uuid) AS v`, [site.id])).rows[0].v).toBe(true);
    expect((await db.query(`SELECT entity_ref_valid('site', gen_random_uuid()) AS v`)).rows[0].v).toBe(false);
    expect((await db.query(`SELECT entity_ref_valid('nope', gen_random_uuid()) AS v`)).rows[0].v).toBe(false);
    expect((await db.query(`SELECT entity_ref_valid(NULL, NULL) AS v`)).rows[0].v).toBe(false);
    await db.query('ROLLBACK');
  });
  it('is configuration: the table is in the KEEP list of the data reset plan', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.data_reset_plan()'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain("'entity_kind_catalog'");
  });
});
