import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** I2 (migration 3290): the over-receipt rule is on the register rules screen, OFF (warn) by default. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('invoice over-receipt rule', () => {
  it('is off by default on the Invoices register', async () => {
    const r = await db.query(`SELECT rules ->> 'over_receipt_block' AS v FROM register_definitions WHERE register_key = 'invoices'`);
    expect(r.rows[0].v).toBe('false');
  });
  it('is listed in the rules catalogue and has its override function', async () => {
    const c = await db.query(`SELECT count(*)::int AS n FROM jsonb_array_elements(register_rule_catalogue()) c WHERE c ->> 'register_key' = 'invoices' AND c ->> 'key' = 'over_receipt_block'`);
    expect(c.rows[0].n).toBe(1);
    expect((await db.query(`SELECT to_regprocedure('invoice_match_override_log(uuid,text)') IS NOT NULL AS ok`)).rows[0].ok).toBe(true);
  });
});
