import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.1084 (migration 1084, extra item 6, companies part): merge a duplicate company into the one that stays. Own parties and own rows only. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let adminId: string;
const parties: string[] = [];
const records: string[] = [];

beforeAll(async () => {
  app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db);
  adminId = (await db.query('SELECT id FROM users ORDER BY id LIMIT 1')).rows[0].id as string;
  await db.query(`INSERT INTO company_document_types (code, label_en) VALUES ('merge_test_doc', 'Merge test doc') ON CONFLICT (code) DO NOTHING`);
  await db.query(`INSERT INTO company_onboarding_items (code, label_en, sort_order) VALUES ('merge_test_item', 'Merge test item', 900) ON CONFLICT (code) DO NOTHING`);
});
afterAll(async () => {
  if (parties.length) {
    await db.query('DELETE FROM register_records WHERE id = ANY($1::uuid[])', [records]);
    await db.query('DELETE FROM company_score_adjustments WHERE party_id = ANY($1::uuid[])', [parties]);
    await db.query('DELETE FROM company_onboarding WHERE party_id = ANY($1::uuid[])', [parties]);
    await db.query('DELETE FROM company_documents WHERE party_id = ANY($1::uuid[])', [parties]);
    await db.query('DELETE FROM company_contacts WHERE party_id = ANY($1::uuid[])', [parties]);
    await db.query('DELETE FROM external_party_contracts WHERE party_id = ANY($1::uuid[])', [parties]);
    await db.query('DELETE FROM external_teams WHERE party_id = ANY($1::uuid[])', [parties]);
    await db.query('DELETE FROM external_parties WHERE id = ANY($1::uuid[])', [parties]);
  }
  await db.end();
  await app.close();
});

const party = async (name: string, type: string) => {
  const id = (await db.query('INSERT INTO external_parties (name, type) VALUES ($1, $2::"ExternalPartyType") RETURNING id', [name, type])).rows[0].id as string;
  parties.push(id);
  return id;
};
const rec = async (partyId: string) => {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, external_party_id)
     VALUES (gen_random_uuid(), 'risks', NULL, NULL, true, true, 'approved', 1, 3, 0, $1, '{"title":"company merge test"}'::jsonb, $2) RETURNING id`, [adminId, partyId]);
  records.push(r.rows[0].id as string);
  return r.rows[0].id as string;
};

describe('company merge', () => {
  it('previews, refuses wrong pairs, merges, hides the duplicate and audits the counts', async () => {
    const keep = await party('Merge Keep Co', 'supplier');
    const dup = await party('Merge Dup Co', 'supplier');
    const landlord = await party('Merge Landlord Co', 'landlord');
    const id = await rec(dup);
    await db.query('INSERT INTO external_party_contracts (id, party_id, origin, contract_ref) VALUES (gen_random_uuid(), $1, $2, $3)', [dup, 'company', 'C-1']);
    await db.query('INSERT INTO company_documents (party_id, type_code, title) VALUES ($1, $2, $3)', [dup, 'merge_test_doc', 'Licence']);
    await db.query(`INSERT INTO company_score_adjustments (party_id, points, reason, entered_by) VALUES ($1, 5, 'Good delivery', $2)`, [dup, adminId]);

    const pv = await admin.api.call('get', `/settings/company-merge/preview?keep=${keep}&duplicate=${dup}`);
    expect(pv.status).toBe(200);
    expect(pv.body.ok).toBe(true);
    const moves = pv.body.moves as { table: string; rows: number }[];
    expect(moves.find((m) => m.table === 'register_records')?.rows).toBe(1);
    expect(moves.find((m) => m.table === 'external_party_contracts')?.rows).toBe(1);
    expect(moves.find((m) => m.table === 'company_documents')?.rows).toBe(1);
    expect(moves.find((m) => m.table === 'company_score_adjustments')?.rows).toBe(1);

    const bad = (k: string, d: string, reason = 'Check refusal') => admin.api.call('post', '/settings/company-merge', { keep: k, duplicate: d, reason });
    expect((await bad(keep, keep)).status).toBe(422);
    expect((await bad(keep, landlord)).status).toBe(422);
    expect((await bad(keep, dup, '')).status).toBe(422);
    expect((await bad(keep, '00000000-0000-4000-8000-000000000099')).status).toBe(422);

    const res = await admin.api.call('post', '/settings/company-merge', { keep, duplicate: dup, reason: 'Entered twice by the import' });
    expect(res.status).toBe(200);
    expect((await db.query('SELECT external_party_id FROM register_records WHERE id = $1', [id])).rows[0].external_party_id).toBe(keep);
    expect((await db.query('SELECT count(*)::int AS n FROM external_party_contracts WHERE party_id = $1', [keep])).rows[0].n).toBe(1);
    const d = (await db.query('SELECT is_active, merged_into_party_id FROM external_parties WHERE id = $1', [dup])).rows[0];
    expect(d.is_active).toBe(false);
    expect(d.merged_into_party_id).toBe(keep);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'company_merge' AND entity_id = $1`, [dup])).rows[0].n).toBe(1);
    expect((await bad(keep, dup)).status).toBe(422);
  });

  it('settles the primary contact, the same-name team and the shared onboarding item without deleting anything', async () => {
    const keep = await party('Merge Keep Two', 'cw_contractor');
    const dup = await party('Merge Dup Two', 'cw_contractor');
    await db.query('INSERT INTO company_contacts (party_id, name, is_primary) VALUES ($1, $2, true), ($1, $3, false)', [keep, 'Keeper Primary', 'Keeper Other']);
    await db.query('INSERT INTO company_contacts (party_id, name, is_primary) VALUES ($1, $2, true)', [dup, 'Duplicate Primary']);
    await db.query('INSERT INTO external_teams (party_id, name) VALUES ($1, $2), ($1, $3)', [keep, 'Civil', 'Fiber']);
    await db.query('INSERT INTO external_teams (party_id, name) VALUES ($1, $2), ($1, $3)', [dup, 'Civil', 'Tower']);
    await db.query(`INSERT INTO company_onboarding (party_id, item_code, status) VALUES ($1, 'merge_test_item', 'approved')`, [keep]);
    await db.query(`INSERT INTO company_onboarding (party_id, item_code, status) VALUES ($1, 'merge_test_item', 'in_progress')`, [dup]);

    const pv = await admin.api.call('get', `/settings/company-merge/preview?keep=${keep}&duplicate=${dup}`);
    expect(pv.status).toBe(200);
    expect(pv.body.ok).toBe(true);
    const clashes = pv.body.clashes as { key: string; winner: string }[];
    expect(clashes).toHaveLength(1);
    expect(clashes[0].winner).toBe('keep');
    const stays = pv.body.stays as { table: string; rows: number }[];
    expect(stays.find((s) => s.table.startsWith('external_teams'))?.rows).toBe(1);
    expect(stays.find((s) => s.table.startsWith('company_onboarding'))?.rows).toBe(1);

    const res = await admin.api.call('post', '/settings/company-merge', { keep, duplicate: dup, reason: 'Entered twice by the import',
      resolutions: [{ table: 'company_contacts', key: 'primary', choice: 'duplicate' }] });
    expect(res.status).toBe(200);
    const primaries = (await db.query('SELECT name, is_primary FROM company_contacts WHERE party_id = $1 AND is_active ORDER BY name', [keep])).rows;
    expect(primaries).toHaveLength(3);
    expect(primaries.find((c) => c.name === 'Duplicate Primary')?.is_primary).toBe(true);
    expect(primaries.find((c) => c.name === 'Keeper Primary')?.is_primary).toBe(false);
    expect((await db.query('SELECT count(*)::int AS n FROM external_teams WHERE party_id = $1', [keep])).rows[0].n).toBe(3);
    expect((await db.query(`SELECT count(*)::int AS n FROM external_teams WHERE party_id = $1 AND name = 'Civil'`, [keep])).rows[0].n).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM company_onboarding WHERE party_id = $1', [keep])).rows[0].n).toBe(1);
    expect((await db.query(`SELECT status FROM company_onboarding WHERE party_id = $1 AND item_code = 'merge_test_item'`, [keep])).rows[0].status).toBe('approved');
    // nothing deleted: the losing rows stay on the hidden duplicate
    expect((await db.query('SELECT count(*)::int AS n FROM external_teams WHERE party_id = $1', [dup])).rows[0].n).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM company_onboarding WHERE party_id = $1', [dup])).rows[0].n).toBe(1);
  });

  it('a user without the Settings right can neither preview nor merge', async () => {
    const eng: Actor = await actor(app, db);
    expect((await eng.api.call('post', '/settings/company-merge', { keep: '00000000-0000-4000-8000-000000000001', duplicate: '00000000-0000-4000-8000-000000000002', reason: 'No right' })).status).toBe(403);
    expect((await eng.api.call('get', '/settings/company-merge/preview?keep=00000000-0000-4000-8000-000000000001&duplicate=00000000-0000-4000-8000-000000000002')).status).toBe(403);
  });
});
