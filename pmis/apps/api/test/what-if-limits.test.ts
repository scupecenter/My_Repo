import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Prisma } from '../src/generated/prisma/client';
import { ProblemException } from '../src/common/problem';
import { OPS_LIMIT_DEFAULTS, applyLimits, limit, resetLimits } from '../src/ops/ops-limits';
import { WhatIfService } from '../src/what-if/what-if.service';

/**
 * REP1-P-M5 (migration 2682): the what-if run has a per-person rate limit and a time limit, both in Settings > Security > Limits, and the region-null reads of 2681 stay closed.
 * No database: the service is driven with a stub limiter and a stub transaction, and the migration is read as text.
 */
const sql = readFileSync(join(__dirname, '../../../db/sql/2682_what_if_run_limits.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/2682_what_if_run_limits/migration.sql'), 'utf8');
const base = readFileSync(join(__dirname, '../prisma/migrations/2681_what_if_scenarios/migration.sql'), 'utf8');

afterEach(() => resetLimits());

interface Stub { svc: WhatIfService; hits: { key: string; limit: number }[]; sql: string[] }

function stub(opts: { fail?: 'timeout'; wait?: number } = {}): Stub {
  const hits: { key: string; limit: number }[] = [];
  const seen: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray | { strings: string[] }, ...vals: unknown[]) => {
      const text = Array.isArray(strings) ? (strings as string[]).join('?') : (strings as { strings: string[] }).strings.join('?');
      seen.push(`${text} :: ${vals.join(',')}`);
      if (text.includes('current_setting')) return [{ v: '0' }];
      if (text.includes('what_if_run') && opts.fail === 'timeout') throw new Prisma.PrismaClientKnownRequestError('canceling statement due to statement timeout', { code: 'P2010', clientVersion: 'test', meta: { code: '57014', message: 'canceling statement due to statement timeout' } });
      return [{ j: { ok: true } }];
    },
  };
  const db = { tx } as never;
  const limiter = { hit: async (key: string, n: number) => { hits.push({ key, limit: n }); return opts.wait ?? 0; } } as never;
  return { svc: new WhatIfService(db, limiter), hits, sql: seen };
}

const auth = { user: { id: 'u1' } } as never;

describe('2682 what-if limits', () => {
  it('is additive, mirrored, patches the catalogue and adds no table, function, grant or permission', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+(OR\s+REPLACE\s+)?FUNCTION|\bGRANT\b|INSERT\s+INTO\s+(permissions|roles)/i);
    expect(sql).toContain("'rate.what_if_run_per_minute'");
    expect(sql).toContain("'what_if.run_timeout_seconds'");
    expect(sql).toContain('IF position(\'rate.what_if_run_per_minute\' IN d) > 0 THEN RETURN; END IF;');
  });

  it('the code defaults equal the numbers in the migration (10 a minute, 30 seconds)', () => {
    expect(OPS_LIMIT_DEFAULTS['rate.what_if_run_per_minute']).toBe(10);
    expect(OPS_LIMIT_DEFAULTS['what_if.run_timeout_seconds']).toBe(30);
    expect(sql).toMatch(/'rate\.what_if_run_per_minute'[^)]*'default'', 10, ''min'', 0, ''max'', 600/);
    expect(sql).toMatch(/'what_if\.run_timeout_seconds'[^)]*'default'', 30, ''min'', 1, ''max'', 300/);
  });

  it('uses the saved per-minute number, and 0 means no limit', async () => {
    const a = stub();
    await a.svc.run(auth, { adjustments: [{ kind: 'supply_delay', days: 3 }] });
    expect(a.hits).toEqual([{ key: 'what-if-run:u1', limit: 10 }]);
    applyLimits({ 'rate.what_if_run_per_minute': 3 }, ['rate.what_if_run_per_minute']);
    expect(limit('rate.what_if_run_per_minute')).toBe(3);
    const b = stub();
    await b.svc.run(auth, { adjustments: [{ kind: 'supply_delay', days: 3 }] });
    expect(b.hits).toEqual([{ key: 'what-if-run:u1', limit: 3 }]);
    applyLimits({ 'rate.what_if_run_per_minute': 0 }, ['rate.what_if_run_per_minute']);
    const c = stub();
    await c.svc.run(auth, { adjustments: [{ kind: 'supply_delay', days: 3 }] });
    expect(c.hits).toEqual([]);
  });

  it('answers 429 when the limiter says wait', async () => {
    const s = stub({ wait: 17 });
    await expect(s.svc.run(auth, { adjustments: [{ kind: 'supply_delay', days: 3 }] })).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('sets the statement timeout for this transaction only, from the saved seconds, and puts it back', async () => {
    applyLimits({ 'what_if.run_timeout_seconds': 7 }, ['what_if.run_timeout_seconds']);
    const s = stub();
    await s.svc.run(auth, { adjustments: [{ kind: 'supply_delay', days: 3 }] });
    const sets = s.sql.filter((x) => x.includes('set_config'));
    expect(sets).toHaveLength(2);
    expect(sets[0]).toContain('7000');
    expect(sets[1]).toMatch(/:: 0$/);
    expect(sets.every((x) => x.includes(', true)'))).toBe(true); // the third argument of set_config is the literal true: transaction-local
  });

  it('a cancelled run is a 422 that says to narrow it, not a 500', async () => {
    const s = stub({ fail: 'timeout' });
    const err = await s.svc.run(auth, { adjustments: [{ kind: 'supply_delay', days: 3 }] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProblemException);
    expect((err as ProblemException).getStatus()).toBe(422);
  });

  it('region-null reads stay closed: a caller limited to some regions reads and writes no scenario or baseline row without a region', () => {
    expect(base).toContain('(regs IS NULL OR b.region_id = ANY (regs))');
    expect(base).toContain('(regs IS NULL OR s.region_id = ANY (regs))');
    expect(base).toContain('(regs IS NULL OR region_id = ANY (regs))');
    expect(base).toContain('IF wr IS NOT NULL AND (p_region IS NULL OR NOT (p_region = ANY (wr))) THEN');
    expect(base).toContain('IF wr IS NOT NULL AND (cur.region_id IS NULL OR NOT (cur.region_id = ANY (wr))) THEN');
    expect(base).toContain('IF wr IS NOT NULL AND (s.region_id IS NULL OR NOT (s.region_id = ANY (wr))) THEN');
  });
});
