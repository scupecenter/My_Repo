import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 8045 (P-31 / F5): one seed alert rule per kind of the closed catalogue, all OFF. Other suites clear or edit alert_rules on the shared
 * database, so the migration file is run again here (it is idempotent) and the assertions are about the seed rows only.
 */
const SQL = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '8045_seed_alert_rules', 'migration.sql'), 'utf8');
const KINDS = [
  'weekly_status_missing', 'record_idle', 'kpi_threshold', 'advance_unsettled', 'invoice_due_soon', 'link_orphans', 'sla_breach', 'link_empty',
  'dlp_ending', 'result_failed', 'date_approaching', 'stock_below_reorder', 'region_progress_drop', 'stuck_site', 'contractor_rejection_spike',
  'link_conflict', 'company_doc_expiry', 'wiki_verification_due',
];
let db: PgClient;
type Seed = { code: string; kind: string; enabled: boolean; locked: boolean; params: unknown; audience: unknown; title_en: string; title_ar: string; body_en: string; body_ar: string };
const seeds = async () => (await db.query(`SELECT code, kind, enabled, locked, params, audience, title_en, title_ar, body_en, body_ar FROM alert_rules WHERE code LIKE 'seed-%' ORDER BY kind`)).rows as Seed[];

beforeAll(async () => {
  db = await superDb();
  await db.query(`DELETE FROM alert_rules WHERE code LIKE 'seed-%'`);
  await db.query(SQL);
});
afterAll(async () => {
  await db.end();
});

describe('seed alert rules (8045)', () => {
  it('seeds exactly one rule for each kind of the catalogue, and every one is switched off', async () => {
    const rows = await seeds();
    expect(rows.map((r) => r.kind).sort()).toEqual([...KINDS].sort());
    for (const r of rows) {
      expect(r.enabled, r.code).toBe(false);
      expect(r.locked, r.code).toBe(false);
      expect(r.audience, r.code).toEqual({ type: 'system_admin' });
      for (const t of [r.title_en, r.title_ar, r.body_en, r.body_ar]) expect(t.length, r.code).toBeGreaterThan(3);
    }
  });

  it('every kind of the closed catalogue has a seed (the table check admits exactly these kinds)', async () => {
    const def = (await db.query(`SELECT pg_get_constraintdef(c.oid) AS d FROM pg_constraint c WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%'`)).rows[0].d as string;
    const inCheck = [...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!).sort();
    expect(inCheck).toEqual([...KINDS].sort());
  });

  it('each seed passes the params check of the admin save', async () => {
    for (const r of await seeds()) {
      const e = (await db.query(`SELECT alert_rule_params_errs($1, $2::jsonb) AS e`, [r.kind, JSON.stringify(r.params)])).rows[0].e as unknown[];
      expect(e, r.code).toHaveLength(0);
    }
  });

  it('running it again changes nothing, and never switches on a rule or resets an edit', async () => {
    await db.query(`UPDATE alert_rules SET enabled = true, title_en = 'Edited by an admin' WHERE code = 'seed-stuck-site'`);
    const before = (await db.query(`SELECT count(*)::int AS n FROM alert_rules WHERE code LIKE 'seed-%'`)).rows[0].n as number;
    await db.query(SQL);
    const after = (await db.query(`SELECT count(*)::int AS n FROM alert_rules WHERE code LIKE 'seed-%'`)).rows[0].n as number;
    expect(after).toBe(before);
    const edited = (await db.query(`SELECT enabled, title_en FROM alert_rules WHERE code = 'seed-stuck-site'`)).rows[0];
    expect(edited).toEqual({ enabled: true, title_en: 'Edited by an admin' });
    await db.query(`UPDATE alert_rules SET enabled = false, title_en = 'Stuck site: {{site}}' WHERE code = 'seed-stuck-site'`);
  });

  it('the daily run sends nothing for a switched-off seed', async () => {
    const n = async () => (await db.query(`SELECT count(*)::int AS n FROM alert_rule_fires f JOIN alert_rules r ON r.id = f.rule_id WHERE r.code LIKE 'seed-%'`)).rows[0].n as number;
    const before = await n();
    await db.query(`SELECT alert_rules_run(current_date)`);
    expect(await n()).toBe(before);
  });
});
