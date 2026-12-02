import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** B2 (migration 3300): computed material reconciliation. The switches default to computed ON and per-site BOQ OFF; the functions exist and only the audited function changes them. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('material reconciliation switches', () => {
  it('has the defaults: computed on, per-site breakdown off', async () => {
    const r = await db.query(`SELECT mat_recon_cfg() ->> 'computed' AS c, mat_recon_cfg() ->> 'per_site_boq' AS p`);
    expect(r.rows[0]).toEqual({ c: 'true', p: 'false' });
  });
  it('has the computed, override and admin functions', async () => {
    for (const f of ['mat_recon_computed(uuid)', 'mat_recon_override_log(uuid,uuid,text)', 'admin_set_mat_recon(jsonb,text,integer)', 'mat_recon_state()', 'wh_contract_qty_internal(uuid)']) {
      expect((await db.query(`SELECT to_regprocedure($1) IS NOT NULL AS ok`, [f])).rows[0].ok).toBe(true);
    }
  });
});
