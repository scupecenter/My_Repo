import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1053: the typed contract value. The currency list, the two register fields, the two columns, and the patched functions. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('contract value (1053)', () => {
  it('has the Currency list with LYD, USD and EUR', async () => {
    const r = await db.query("SELECT code FROM list_values WHERE catalogue_code = 'Currency' ORDER BY sort_order");
    expect(r.rows.map((x) => x.code)).toEqual(['LYD', 'USD', 'EUR']);
  });
  it('has the two register fields and the two columns', async () => {
    const f = await db.query("SELECT code, field_type FROM register_fields WHERE register_key = 'contractors' AND code IN ('contract_value', 'contract_currency') ORDER BY code");
    expect(f.rows).toEqual([{ code: 'contract_currency', field_type: 'list_code' }, { code: 'contract_value', field_type: 'number' }]);
    const c = await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'external_party_contracts' AND column_name IN ('amount', 'currency')");
    expect(c.rows).toHaveLength(2);
  });
  it('patched the validation and the approval trigger once', async () => {
    const v = await db.query("SELECT pg_get_functiondef('public.reg_validate_contractors_p4b(uuid)'::regprocedure) AS d");
    expect(v.rows[0].d).toContain("'contract_value'");
    const t = await db.query("SELECT pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure) AS d");
    expect(t.rows[0].d).toContain('EXCLUDED.amount');
  });
});
