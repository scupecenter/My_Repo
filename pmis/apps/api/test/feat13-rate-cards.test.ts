import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autoPrUnitPrices, FINANCE_ROLE_DEFAULT, poLineFlag, priceFor, type RateCard,
} from '../src/warehouse/rate-cards';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312309_feat13_rate_cards.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312309_feat13_rate_cards/migration.sql'),
  'utf8');

const card = (over: Partial<RateCard>): RateCard => ({
  id: 'c1', item_code: 'CABLE-01', warehouse_item_id: 'item-1', rate: 100,
  currency: 'LYD', region: null, min_qty: 0, valid_from: '2026-01-01',
  valid_to: null, contractor_party_id: null, state: 'active', ...over,
});

describe('FEAT-13 one price source', () => {
  it('price_for picks the most specific active card inside validity and min qty', () => {
    const cards = [
      card({ id: 'base', rate: 100 }),
      card({ id: 'supplier', rate: 90, contractor_party_id: 'sup-1' }),
      card({ id: 'bulk', rate: 80, min_qty: 500 }),
      card({ id: 'expired', rate: 50, valid_to: '2026-06-30' }),
    ];
    expect(priceFor(cards, { item_code: 'CABLE-01', supplier_party_id: 'sup-1',
      date: '2026-12-01', qty: 10 })?.id).toBe('supplier');
    expect(priceFor(cards, { item_code: 'CABLE-01', date: '2026-12-01', qty: 600 })?.id)
      .toBe('bulk');
    expect(priceFor(cards, { item_code: 'OTHER', date: '2026-12-01', qty: 1 })).toBeNull();
  });

  it('a PO line 10% over the card is flagged', () => {
    expect(poLineFlag(100, 115)).toMatchObject({ flagged: true, overPct: 15 });
    expect(poLineFlag(100, 108).flagged).toBe(false);
  });

  it('automatic purchase request is priced from the card', () => {
    const prices = autoPrUnitPrices([card({ rate: 100 }),
      card({ id: 'x', item_code: 'ANT-02', rate: 250 })], '2026-12-01');
    expect(prices).toEqual({ 'CABLE-01': 100, 'ANT-02': 250 });
  });

  it('finance_role default is a role that exists', () => {
    expect(FINANCE_ROLE_DEFAULT).toBe('FIN_OFFICER');
  });

  it('migration+mirror identical; cards, price_for, sync, FIN_OFFICER, settings OFF', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('rate_cards');
    expect(sql).toContain('warehouse_item_id');
    expect(sql).toContain('min_qty');
    expect(sql).toContain('price_for');
    expect(sql).toContain('rate_card_sync_auto_pr');
    expect(sql).toContain('FIN_OFFICER');
    expect(sql).toContain('role_picker');
    expect(sql).toContain('procurement.rate_cards');
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('SECURITY DEFINER');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-13 execution proof as sham_app', () => {
  it('rate card save, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.rate_card_save($1::jsonb, 'feat13 exec test') AS j`,
        [JSON.stringify({"item_text": "exec-item", "item_code": "EXEC-ITEM-1", "unit": "each", "rate": 42, "currency": "LYD", "state": "active"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-ITEM-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.rate_cards_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-ITEM-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.rate_cards WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.rate_cards_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-ITEM-1');
      await expectRefused(() => execDb.query(
        `SELECT public.rate_card_save($1::jsonb, 'feat13 anon')`,
        [JSON.stringify({"item_text": "exec-item", "item_code": "EXEC-ITEM-1", "unit": "each", "rate": 42, "currency": "LYD", "state": "active"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
