import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1056: the BudgetCategory list and the patched budgets function. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('budget category (1056)', () => {
  it('has the list with four starting values', async () => {
    const r = await db.query("SELECT code FROM list_values WHERE catalogue_code = 'BudgetCategory' ORDER BY sort_order");
    expect(r.rows.map((x) => x.code)).toEqual(['Labor', 'Materials', 'Equipment', 'Services']);
  });
  it('patched admin_set_finance_budgets once', async () => {
    const d = await db.query("SELECT pg_get_functiondef('public.admin_set_finance_budgets(jsonb, text, integer)'::regprocedure) AS d");
    expect(d.rows[0].d).toContain("'BudgetCategory'");
    expect(d.rows[0].d.split("'BudgetCategory'").length - 1).toBe(1);
  });
});
