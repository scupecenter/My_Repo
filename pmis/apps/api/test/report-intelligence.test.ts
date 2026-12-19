import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 10121 (R1-6, #837, #828): intelligence core — health inputs,
 * EVM and forecasting. The health score is the one dashboard-rollup
 * computation (#3921, thresholds store #1944), read never recomputed;
 * schedule + finance + scope + resources + risks + benefits are inputs.
 * The PMO adapters (J-1/J-3/J-4) are dormant here — this database is
 * main-shaped — so the suite covers the key gate, the main-table fallback
 * (scope subscore + weight renormalization), the stored snapshot, the
 * portfolio-unavailable path and the purge. The adapter paths are covered
 * by the scratch smoke (health 70.77 with the J-1 metric + J-3 EVM, the
 * EAC cone, the 12-point S-curve, the portfolio block and Monte Carlo).
 *
 * The settings row is toggled here with a direct UPDATE: the guarded
 * setter is admin_set_reports_intelligence, and until the settings page
 * (R1-2) lands there is no UI for it; the setter itself is covered by
 * the scratch smoke.
 */
const PREFIX = `r16${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;
let otherId: string;
let regionId: number | null = null;
let workflowVersionId: string | null = null;
let doneSiteId: string | null = null;
let openSiteId: string | null = null;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  otherId = (await makeUser(db)).id;
  const region = await db.query(`SELECT id FROM regions ORDER BY id LIMIT 1`);
  regionId = region.rows[0]?.id as number | undefined ?? null;
  const wf = await db.query(`SELECT id FROM workflow_definitions LIMIT 1`);
  workflowVersionId = wf.rows[0]?.id as string | undefined ?? null;
  if (regionId !== null && workflowVersionId !== null) {
    const mk = async (code: string, status: string): Promise<string> =>
      (await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, overall_status, is_active, updated_at) VALUES ($1, $2, $3, $4, $5::"OverallStatus", true, now()) RETURNING id`,
        [code, code, regionId, workflowVersionId, status])).rows[0].id as string;
    doneSiteId = await mk(`${PREFIX}-done`, 'completed');
    openSiteId = await mk(`${PREFIX}-open`, 'in_progress');
  }
});

afterAll(async () => {
  await db.end();
});

const setKeyEnabled = async (on: boolean): Promise<void> => {
  await db.query(
    `UPDATE settings SET value = jsonb_set(value, '{enabled}', $1::jsonb, true), updated_at = now() WHERE key = 'reports.intelligence'`,
    [JSON.stringify(on)]);
};

const begin = async (): Promise<void> => {
  await db.query('BEGIN');
  await beginAs(db, adminId);
};

describe('report intelligence core (10121)', () => {
  it('seeds the key OFF by default', async () => {
    const r = await db.query(`SELECT value FROM settings WHERE key = 'reports.intelligence'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].value.enabled).toBe(false);
    expect(r.rows[0].value).not.toHaveProperty('health_weights');
    expect(r.rows[0].value).not.toHaveProperty('health_bands');
  });

  it('refuses to compute while the key is off', async () => {
    await begin();
    try {
      await expect(db.query(`SELECT report_intelligence_compute('all', CURRENT_DATE)`)).rejects.toThrow(/action_forbidden/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('contributes a completed site scope input of 100 and reads the canonical health (unknown until the history lands)', async () => {
    if (doneSiteId === null) {
      // No workflow/region seed in this database: the empty-estate path instead.
      await begin();
      try {
        await setKeyEnabled(true);
        const r = await db.query(`SELECT report_intelligence_compute('portfolio:11111111-1111-1111-1111-111111111111', CURRENT_DATE) AS j`);
        const j = r.rows[0].j as { health_score: number | null; health_band: string };
        expect(j.health_score).toBeNull();
        expect(j.health_band).toBe('unknown');
      } finally {
        await db.query('ROLLBACK');
      }
      return;
    }
    await begin();
    try {
      await setKeyEnabled(true);
      const r = await db.query(`SELECT report_intelligence_compute($1::text, CURRENT_DATE) AS j`, [`site:${doneSiteId}`]);
      const j = r.rows[0].j as { health_score: number | null; health_band: string; health_source: string; subscores: Record<string, { value: number | null; source: string }> };
      // no site_health_history on this branch: the one computation has no
      // site score to read yet, and none is invented from the inputs
      expect(j.health_score).toBeNull();
      expect(j.health_band).toBe('unknown');
      expect(j.health_source).toBe('canonical_unavailable');
      expect(j.subscores.scope).toMatchObject({ value: 100, source: 'main_sites' });
      expect(j.subscores.schedule?.value).toBeNull();
      expect(j.subscores.finance?.value).toBeNull();
      expect(j.subscores.risks?.source).toBe('pending_r1_7');
      expect(j.subscores.benefits?.source).toBe('pending_r1_7');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('contributes an in-progress site scope input of 0 and stores the snapshot', async () => {
    if (openSiteId === null) return;
    await begin();
    try {
      await setKeyEnabled(true);
      const r = await db.query(`SELECT report_intelligence_compute($1::text, CURRENT_DATE) AS j`, [`site:${openSiteId}`]);
      const j = r.rows[0].j as { health_score: number | null; health_band: string; subscores: Record<string, { value: number | null }> };
      expect(j.health_score).toBeNull();
      expect(j.health_band).toBe('unknown');
      expect(j.subscores.scope?.value).toBe(0);
      const got = await db.query(`SELECT report_intelligence_get($1::text, CURRENT_DATE) AS j`, [`site:${openSiteId}`]);
      expect((got.rows[0].j as { health_score: number | null }).health_score).toBeNull();
      const audit = await db.query(
        `SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'report_intelligence_compute'`, [`site:${openSiteId}`]);
      expect(audit.rows).toHaveLength(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('reports a missing portfolio as unavailable instead of failing the compute', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      const portfolio = '11111111-1111-1111-1111-111111111111';
      const present = await db.query(`SELECT to_regclass('public.pmo_portfolios') IS NOT NULL AS present`);
      const r = await db.query(`SELECT report_intelligence_compute($1::text, CURRENT_DATE) AS j`, [`portfolio:${portfolio}`]);
      const j = r.rows[0].j as {
        health_score: number | null; health_band: string;
        portfolio: { available: boolean; reasons: string[] };
        monte_carlo: { available: boolean };
        sources: { portfolio: string };
      };
      expect(j.health_score).toBeNull();
      expect(j.health_band).toBe('unknown');
      expect(j.portfolio.available).toBe(false);
      // J-1 may or may not have landed on this database: either the table
      // is absent, or it is present and this portfolio id does not exist.
      expect(j.portfolio.reasons).toContain(
        present.rows[0].present ? 'portfolio_not_found' : 'pmo_portfolios_absent');
      expect(j.monte_carlo.available).toBe(false);
      expect(j.sources.portfolio).toBe(present.rows[0].present ? 'present' : 'absent');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('shows no snapshot to a non-member and no snapshot at all without a compute', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      // An expected error aborts the transaction in PostgreSQL; roll back
      // to a savepoint after each one so the next assertion can still run.
      await db.query('SAVEPOINT before_missing_snapshot');
      await expect(db.query(`SELECT report_intelligence_get('portfolio:11111111-1111-1111-1111-111111111111', CURRENT_DATE)`))
        .rejects.toThrow(/not_found/);
      await db.query('ROLLBACK TO SAVEPOINT before_missing_snapshot');
      await beginAs(db, otherId);
      await db.query('SAVEPOINT before_non_member');
      await expect(db.query(`SELECT report_intelligence_get('portfolio:11111111-1111-1111-1111-111111111111', CURRENT_DATE)`))
        .rejects.toThrow(/not_found/);
      await db.query('ROLLBACK TO SAVEPOINT before_non_member');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('refuses the shared all scope to a non-admin, for compute and for read', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      await beginAs(db, otherId);
      await db.query('SAVEPOINT before_all_compute');
      await expect(db.query(`SELECT report_intelligence_compute('all', CURRENT_DATE)`))
        .rejects.toThrow(/not_found/);
      await db.query('ROLLBACK TO SAVEPOINT before_all_compute');
      await db.query('SAVEPOINT before_all_get');
      await expect(db.query(`SELECT report_intelligence_get('all', CURRENT_DATE)`))
        .rejects.toThrow(/not_found/);
      await db.query('ROLLBACK TO SAVEPOINT before_all_get');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('withholds stored project Monte Carlo from a non-portfolio-member reader', async () => {
    await begin();
    try {
      const project = '22222222-2222-2222-2222-222222222222';
      const portfolio = '33333333-3333-3333-3333-333333333333';
      // The PMO tables/function are absent on this main-shaped database;
      // stub them inside the transaction (rolled back with it) so the
      // reader paths run exactly as they will once J-1 lands. The stored
      // row simulates a snapshot computed by a portfolio member or admin.
      await db.query(`CREATE TABLE IF NOT EXISTS pmo_portfolio_projects (portfolio_id uuid, project_id uuid)`);
      await db.query(`CREATE TABLE IF NOT EXISTS pmo_portfolio_members (portfolio_id uuid, user_id uuid)`);
      await db.query(
        `CREATE OR REPLACE FUNCTION pmo_can_view_project(uuid, uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$`);
      await db.query(`INSERT INTO pmo_portfolio_projects (portfolio_id, project_id) VALUES ($1, $2)`,
        [portfolio, project]);
      await db.query(
        `INSERT INTO report_intelligence_snapshots (scope_key, scope_kind, ref_date, health_band, monte_carlo, computed_by)
         VALUES ($1, 'project', CURRENT_DATE, 'unknown', '{"available": true, "p80_cost": 123}'::jsonb, $2)`,
        [`project:${project}`, adminId]);
      // A project viewer who is not a portfolio member must not read the
      // stored Monte Carlo through the shared snapshot row.
      await beginAs(db, otherId);
      const got = await db.query(`SELECT report_intelligence_get($1::text, CURRENT_DATE) AS j`,
        [`project:${project}`]);
      expect((got.rows[0].j as { monte_carlo: { available: boolean; reasons: string[] } }).monte_carlo)
        .toMatchObject({ available: false, reasons: ['portfolio_membership_required'] });
      // A portfolio member reads the stored Monte Carlo back.
      await db.query(`INSERT INTO pmo_portfolio_members (portfolio_id, user_id) VALUES ($1, $2)`,
        [portfolio, otherId]);
      const gotMember = await db.query(`SELECT report_intelligence_get($1::text, CURRENT_DATE) AS j`,
        [`project:${project}`]);
      expect((gotMember.rows[0].j as { monte_carlo: { available: boolean; p80_cost: number } }).monte_carlo)
        .toMatchObject({ available: true, p80_cost: 123 });
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('names snapshot policy roles explicitly, never PUBLIC', async () => {
    const r = await db.query(
      `SELECT policyname, roles FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'report_intelligence_snapshots'
        ORDER BY policyname`);
    expect(r.rows.map((x: { policyname: string }) => x.policyname))
      .toEqual(['rls_seed_write', 'rls_select']);
    for (const row of r.rows as { roles: string[] }[]) {
      expect(row.roles.length).toBeGreaterThan(0);
      expect(row.roles).not.toContain('public');
    }
  });

  it('purges snapshots older than the retention', async () => {
    await begin();
    try {
      await db.query(
        `INSERT INTO report_intelligence_snapshots (scope_key, scope_kind, ref_date, health_band, computed_by) VALUES ('all', 'all', CURRENT_DATE - 400, 'unknown', $1)`,
        [adminId]);
      const r = await db.query(`SELECT report_intelligence_purge() AS j`);
      expect((r.rows[0].j as { purged: number }).purged).toBe(1);
      const left = await db.query(`SELECT count(*)::int AS n FROM report_intelligence_snapshots WHERE ref_date < CURRENT_DATE - 365`);
      expect(left.rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
