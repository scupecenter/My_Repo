import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 5062: GR-9, Regulatory approvals as gates. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('regulatory_gates', () => {
  it('adds the three regulatory permit types and the RF Design links', async () => {
    const t = await db.query(`SELECT count(*)::int AS n FROM permit_types WHERE code IN ('Frequency License', 'Aviation Height Clearance', 'Environmental Permit') AND kind = 'permit' AND has_expiry`);
    expect(t.rows[0].n).toBe(3);
    const l = await db.query(`SELECT count(*)::int AS n FROM register_links WHERE register_key = 'rf_design' AND target_register = 'permits_hse' AND field_code IN ('frequency_permit_id', 'aviation_permit_id', 'environment_permit_id')`);
    expect(l.rows[0].n).toBe(3);
  });
});
