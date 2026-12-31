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
