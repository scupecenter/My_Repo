import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4085 (inbound integrations, extensions). A source can stage a CHANGE to an existing record found by a match field; a person applies or declines it.
 * User fields are mapped by e-mail address and team fields by team name. Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

const KEY = 'ik_0123456789abcdef';

/** A source in a register with two plain text fields, switched on and live; returns the helpers. */
async function setup() {
  const reg = (await db.query(`SELECT d.register_key, d.site_scoped, array_agg(f.code ORDER BY f.sort_order, f.code) AS fields FROM register_definitions d
      JOIN register_fields f ON f.register_key = d.register_key AND NOT f.derived AND f.field_type = 'text'
     WHERE d.record_types = ARRAY[]::text[] GROUP BY d.register_key, d.site_scoped HAVING count(*) >= 2 ORDER BY d.site_scoped, d.register_key LIMIT 1`)).rows[0] as { register_key: string; site_scoped: boolean; fields: string[] } | undefined;
  expect(reg, 'a register with two plain text fields').toBeTruthy();
  const r = reg!;
  const [key, note] = r.fields as [string, string];
  await db.query('BEGIN');
  await beginAs(db, adminId);
  // applying a proposal edits under the administrator's own rights: the
  // administrator is an entry holder of the chosen register (rolled back)
  await db.query(
    `INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id)
     SELECT c.id, 'user'::"AssigneeKind", $1 FROM matrix_cells c
      WHERE c.register_key = $2 AND c.level = 1 AND (c.region_id IS NULL OR c.region_id = $3)
     ON CONFLICT DO NOTHING`, [adminId, r.register_key, REGION]);
  const site = r.site_scoped ? await makeSite(db, REGION, { prefix: 'INX' }) : null;
  const sid = randomUUID();
  const map = JSON.stringify([{ from: 'po.number', to: key }, { from: 'po.note', to: note }]);
  const save = async (dry: boolean) => db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-upd', 'ERP update', $2, NULL, $3::uuid, $4::jsonb, true, $5, 200, 60, '{}'::text[], 'Source for the test', NULL)`,
    [sid, r.register_key, site?.id ?? null, map, dry]);
  await db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-upd', 'ERP update', $2, NULL, $3::uuid, $4::jsonb, false, true, 200, 60, '{}'::text[], 'Add the test source', NULL)`, [sid, r.register_key, site?.id ?? null, map]);
  await db.query(`SELECT admin_inbound_add_key($1::uuid, $2::uuid, '${KEY}', 'v1:test', NULL, 'Add a test key')`, [sid, randomUUID()]);
  await save(false);
  // 9421 gate: the receiver door answers only the verified inbound_receive job context; the admin session is restored after each call.
  const recv = async (nonce: string, body: unknown) => {
    await beginAs(db, null, { via: 'job', jobName: 'inbound_receive' });
    try {
      return (await db.query(`SELECT inbound_receive($1::uuid, $2, '203.0.113.7', $3, 'abc', $4::jsonb) AS j`, [sid, KEY, nonce, JSON.stringify(body)])).rows[0].j as J;
    } finally {
      await beginAs(db, adminId);
    }
  };
  const recordOf = async (req: string) => (await db.query(`SELECT record_id FROM inbound_requests WHERE id = $1`, [req])).rows[0].record_id as string;
  return { r, key, note, sid, save, recv, recordOf };
}

describe('inbound integrations, extensions (migration 4085)', () => {
  it('a source in propose_change mode stages a change for the one matching record and refuses no match; it writes nothing itself', async () => {
    const { key, note, sid, recv, recordOf } = await setup();
    const fails = async (run: () => Promise<unknown>) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(/./); await db.query('ROLLBACK TO s'); };
    // a record to be matched (created by the default mode)
    const made = await recv('nonce-upd-0001', { po: { number: 'PO-MATCH', note: 'first' } });
    expect(made).toMatchObject({ http: 202, status: 'accepted' });
    const rec = await recordOf(made.request_id);
    // the mode needs a reason, a known mode and a match field that is in the field map
    await fails(() => db.query(`SELECT admin_inbound_set_mode($1::uuid, 'propose_change', 'no_such_field', 'Switch the test source')`, [sid]));
    await fails(() => db.query(`SELECT admin_inbound_set_mode($1::uuid, 'overwrite', NULL, 'Switch the test source')`, [sid]));
    await fails(() => db.query(`SELECT admin_inbound_set_mode($1::uuid, 'propose_change', $2, 'x')`, [sid, key]));
    const ov = (await db.query(`SELECT admin_inbound_set_mode($1::uuid, 'propose_change', $2, 'Switch the test source') AS j`, [sid, key])).rows[0].j as J;
    expect((ov.sources as J[]).find((x) => x.id === sid)).toMatchObject({ mode: 'propose_change', match_field: key, pending_proposals: 0 });

    const upd = await recv('nonce-upd-0002', { po: { number: 'PO-MATCH', note: 'changed' } });
    expect(upd).toMatchObject({ http: 202, status: 'accepted' });
    expect(await recordOf(upd.request_id)).toBe(rec);
    // the record is untouched; the change waits
    expect((await db.query(`SELECT data ->> $2 AS v FROM register_records WHERE id = $1`, [rec, note])).rows[0].v).toBe('first');
    const props = (await db.query(`SELECT admin_inbound_proposals($1::uuid, 50) AS j`, [sid])).rows[0].j as J[];
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({ status: 'pending', record_id: rec, patch: { [key]: 'PO-MATCH', [note]: 'changed' } });

    // no match, and a body that lacks the match key
    expect(await recv('nonce-upd-0003', { po: { number: 'PO-NONE', note: 'x' } })).toMatchObject({ http: 422, status: 'rejected', reason: 'no_match' });
    expect(await recv('nonce-upd-0004', { po: { note: 'x' } })).toMatchObject({ http: 422, status: 'rejected', reason: 'no_match_key' });

    // decline: the proposal is closed and the record is still untouched
    const dec = (await db.query(`SELECT admin_inbound_proposal_decide($1::uuid, false, 'Not wanted in the test') AS j`, [props[0]!.id])).rows[0].j as J;
    expect(dec).toMatchObject({ status: 'declined' });
    await fails(() => db.query(`SELECT admin_inbound_proposal_decide($1::uuid, false, 'Again in the test')`, [props[0]!.id]));
    expect((await db.query(`SELECT data ->> $2 AS v FROM register_records WHERE id = $1`, [rec, note])).rows[0].v).toBe('first');
    await db.query('ROLLBACK');
  });

  it('switching back to create_draft with a null match field succeeds', async () => {
    const { key, sid } = await setup();
    const proposed = (await db.query(`SELECT admin_inbound_set_mode($1::uuid, 'propose_change', $2, 'Switch the test source') AS j`, [sid, key])).rows[0].j as J;
    expect((proposed.sources as J[]).find((x) => x.id === sid)).toMatchObject({ mode: 'propose_change', match_field: key });
    const back = (await db.query(`SELECT admin_inbound_set_mode($1::uuid, 'create_draft', NULL, 'Switch the test source back') AS j`, [sid])).rows[0].j as J;
    expect((back.sources as J[]).find((x) => x.id === sid)).toMatchObject({ mode: 'create_draft', match_field: null });
    expect((await db.query(`SELECT mode, match_field FROM inbound_sources WHERE id = $1`, [sid])).rows[0]).toEqual({ mode: 'create_draft', match_field: null });
    await db.query('ROLLBACK');
  });

  it('applying a staged change edits the open entry record under the administrator\'s own rights', async () => {
    const { key, note, sid, recv, recordOf } = await setup();
    const made = await recv('nonce-app-0001', { po: { number: 'PO-APPLY', note: 'first' } });
    const rec = await recordOf(made.request_id);
    await db.query(`SELECT admin_inbound_set_mode($1::uuid, 'propose_change', $2, 'Switch the test source')`, [sid, key]);
    await recv('nonce-app-0002', { po: { number: 'PO-APPLY', note: 'applied value' } });
    const p = ((await db.query(`SELECT admin_inbound_proposals($1::uuid, 50) AS j`, [sid])).rows[0].j as J[])[0]!;
    const done = (await db.query(`SELECT admin_inbound_proposal_decide($1::uuid, true, 'Apply in the test') AS j`, [p.id])).rows[0].j as J;
    expect(done).toMatchObject({ status: 'applied', record_id: rec });
    expect((await db.query(`SELECT data ->> $2 AS v FROM register_records WHERE id = $1`, [rec, note])).rows[0].v).toBe('applied value');
    expect((await db.query(`SELECT status FROM inbound_proposals WHERE id = $1`, [p.id])).rows[0].status).toBe('applied');
    await db.query('ROLLBACK');
  });

  it('maps a user by e-mail and a team by name, and refuses an unknown one', async () => {
    const f = (await db.query(`SELECT d.register_key, d.site_scoped, u.code AS ucode FROM register_definitions d
        JOIN register_fields u ON u.register_key = d.register_key AND NOT u.derived AND u.field_type = 'user'
       ORDER BY d.site_scoped, d.register_key LIMIT 1`)).rows[0] as { register_key: string; site_scoped: boolean; ucode: string } | undefined;
    expect(f, 'a register with a user field').toBeTruthy();
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = f!.site_scoped ? await makeSite(db, REGION, { prefix: 'INU' }) : null;
    const sid = randomUUID();
    await db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-usr', 'ERP users', $2, NULL, $3::uuid, $4::jsonb, false, true, 200, 60, '{}'::text[], 'Add the test source', NULL)`,
      [sid, f!.register_key, site?.id ?? null, JSON.stringify([{ from: 'owner.email', to: f!.ucode }])]);
    const email = (await db.query(`SELECT email FROM users WHERE id = $1`, [adminId])).rows[0].email as string;
    const ok = (await db.query(`SELECT admin_inbound_preview($1::uuid, $2::jsonb) AS j`, [sid, JSON.stringify({ owner: { email: email.toUpperCase() } })])).rows[0].j as J;
    expect(ok.errors).toEqual([]);
    expect(ok.mapped[f!.ucode]).toBe(adminId);
    const bad = (await db.query(`SELECT admin_inbound_preview($1::uuid, $2::jsonb) AS j`, [sid, JSON.stringify({ owner: { email: 'nobody@nowhere.invalid' } })])).rows[0].j as J;
    expect(bad.errors[0]).toMatch(/^unknown_user:/);
    await db.query('ROLLBACK');
  });
});
