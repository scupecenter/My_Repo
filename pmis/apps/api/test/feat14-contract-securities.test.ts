import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS, expiringWithin, securitiesCheck, type ContractSecurity,
} from '../src/contract-securities/contract-securities.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312352_contract_securities/migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db/sql/202612312352_contract_securities.sql'), 'utf8');

const sec = (over: Partial<ContractSecurity>): ContractSecurity => ({
  id: 's1', contract_id: 'c1', kind: 'advance', amount: 100_000,
  currency: 'LYD', valid_to: '2027-06-01', state: 'held', ...over,
});
const at = new Date('2027-01-01T00:00:00Z');

describe('FEAT-14 contract securities', () => {
  it('payment of an advance is refused with an expired guarantee', () => {
    const expired = [sec({ valid_to: '2026-12-01' }),
      sec({ id: 's2', kind: 'performance', amount: 200_000 })];
    const r = securitiesCheck(expired, { value: 1_000_000, advance_amount: 100_000 },
      DEFAULT_SETTINGS, 'advance', 100_000, at);
    expect(r.allowed).toBe(false);
    expect(r.reasons.join(' ')).toContain('advance payment refused');
    expect(r.expired_in_force).toBe(1);
    const valid = [sec({}), sec({ id: 's2', kind: 'performance', amount: 200_000 })];
    expect(securitiesCheck(valid, { value: 1_000_000, advance_amount: 100_000 },
      DEFAULT_SETTINGS, 'advance', 100_000, at).allowed).toBe(true);
  });

  it('two guarantees on one contract are both tracked', () => {
    const two = [sec({}), sec({ id: 's2', kind: 'performance', amount: 200_000 }),
      sec({ id: 's3', kind: 'insurance', amount: 50_000 })];
    const r = securitiesCheck(two, { value: 1_000_000, advance_amount: 100_000 },
      DEFAULT_SETTINGS, 'general', null, at);
    expect(r.allowed).toBe(true);
    expect(r.secured_pct).toBe(35);
    expect(r.missing_kinds).toEqual([]);
  });

  it('expiring list drives the 60/30 extension letters', () => {
    const items = expiringWithin([
      sec({ id: 'a', valid_to: '2027-01-20' }),
      sec({ id: 'b', valid_to: '2027-02-15' }),
      sec({ id: 'c', valid_to: '2027-09-01' }),
    ], 60, at);
    expect(items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(items[0]!.letter_due).toBe(30);
    expect(items[1]!.letter_due).toBe(60);
  });

  it('migration+mirror identical; table, doors, settings, RLS', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.contract_securities');
    for (const f of ['contract_securities_json', 'contract_security_save',
      'contract_securities_check', 'contract_securities_expiring_json',
      'contract_securities_release_propose']) {
      expect(sql).toContain(f);
    }
    expect(sql).toContain("'contracts.securities'");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('advance payment refused');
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
describe('FEAT-14 execution proof as sham_app', () => {
  it('security save on a real contract, json read, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      let contract = (await execDb.query(`SELECT id FROM public.pmo_contracts LIMIT 1`)).rows[0];
      if (!contract) {
        const cols = (await execDb.query(
          `SELECT column_name, data_type FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'pmo_contracts'
              AND is_nullable = 'NO' AND column_default IS NULL`)).rows as Array<{ column_name: string; data_type: string }>;
        const names = cols.map((c) => c.column_name);
        const vals = cols.map((c) => c.data_type.includes('int') || c.data_type === 'numeric' ? 1
          : c.data_type === 'boolean' ? false
          : c.data_type === 'uuid' ? execAdmin.user.id
          : c.data_type.includes('date') || c.data_type.includes('timestamp') ? '2027-01-01'
          : c.data_type === 'jsonb' ? '{}' : 'exec');
        contract = (await execDb.query(
          `INSERT INTO public.pmo_contracts (${names.join(',')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, vals)).rows[0];
      }
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.contract_security_save($1::jsonb, 'feat14 exec test') AS j`,
        [JSON.stringify({ contract_id: contract.id, kind: 'performance', issuer: 'exec-bank', number: 'EXEC-SEC-1', amount: 1000, currency: 'LYD', valid_from: '2027-01-01', valid_to: '2028-01-01', state: 'held' })])).rows[0].j);
      expect(saved.number).toBe('EXEC-SEC-1');
      const list = await asApp(async () => (await execDb.query(
        `SELECT public.contract_securities_json($1::uuid) AS j`, [contract.id])).rows[0].j);
      expect(JSON.stringify(list)).toContain('EXEC-SEC-1');
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.contract_security_save($1::jsonb, 'feat14 anon')`,
        [JSON.stringify({ contract_id: contract.id, kind: 'bid', number: 'ANON-SEC', amount: 1 })]), /not_found|admin|actor|privilege/i);
      const directAnon = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.contract_securities WHERE number = 'EXEC-SEC-1'`)).rows[0].n);
      expect(directAnon).toBe(0);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
