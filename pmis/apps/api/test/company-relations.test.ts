import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 9538 (L8, company side): GET /registers/company-relations/{party_id} — the relations map over the records that name the company. Read only. */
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

type Node = { register_key: string; count: number; linked: boolean };
type Edge = { from: string; field: string; to: string; rows: number; resolved: number; broken: number };

describe('company relations map', () => {
  it('lists the registers that name the company and the resolved links to its Companies record', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const tag = `CRM${Date.now()}`;
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`${tag} Co`])).rows[0].id as string;
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, is_current, levels_required, data)
       VALUES ($1, 'contractors', 'company', true, 'approved', true, 1, $2::jsonb)`,
      [party, JSON.stringify({ contractor_name: `${tag} Co`, company_status: 'active' })],
    );
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, is_current, levels_required, data)
       VALUES (gen_random_uuid(), 'deliverables', NULL, true, 'approved', true, 1, $1::jsonb)`,
      [JSON.stringify({ contractor_id: party })],
    );
    const r = await api.call('get', `/registers/company-relations/${party}`);
    expect(r.status).toBe(200);
    const nodes = r.body.nodes as Node[];
    expect(nodes.find((n) => n.register_key === 'contractors')?.count).toBe(1);
    expect(nodes.find((n) => n.register_key === 'deliverables')?.count).toBe(1);
    const edges = r.body.edges as Edge[];
    const e = edges.find((x) => x.from === 'deliverables' && x.field === 'contractor_id');
    expect(e?.to).toBe('contractors');
    expect(e?.rows).toBe(1);
    expect(e?.resolved).toBe(1);
    expect(e?.broken).toBe(0);
  });

  it('an unknown party has an empty map, and a bad id is a 422', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', `/registers/company-relations/00000000-0000-4000-8000-0000000000ff`);
    expect(r.status).toBe(200);
    expect(r.body.nodes).toEqual([]);
    expect(r.body.edges).toEqual([]);
    expect((await api.call('get', `/registers/company-relations/not-a-uuid`)).status).toBe(422);
  });
});
