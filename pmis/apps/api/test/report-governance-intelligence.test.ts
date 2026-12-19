import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 10122 (R1-7, #836, #838): intelligence governance — risk,
 * benefits-realization, stage-gate and resource governance snapshots. The
 * four blocks read the PMO sources (#3869 risks, #3864 benefits, #3871
 * gates, #3868 allocation, J-4 capacity) the moment those PRs land; this
 * database is main-shaped, so the suite covers the key gate, the seed
 * defaults, the all-unavailable governance snapshot, the stored snapshot,
 * the non-member path and the purge — plus the R1-6 wiring guard: with
 * the adapters absent the risks/benefits health subscores stay
 * pending_r1_7. The adapter paths are covered by the scratch smoke
 * (risk 78, benefits 80, gates 33.33, resources 86.67 as health inputs;
 * the health score itself is the one canonical computation, read).
 *
 * The settings row is toggled here with a direct UPDATE: the guarded
 * setter is admin_set_reports_intelligence_governance, and until the
 * settings page (R1-2) lands there is no UI for it; the setter itself is
 * covered by the scratch smoke.
 */
const PREFIX = `r17${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;
let otherId: string;
let regionId: number | null = null;
let workflowVersionId: string | null = null;
let doneSiteId: string | null = null;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  otherId = (await makeUser(db)).id;
  const region = await db.query(`SELECT id FROM regions ORDER BY id LIMIT 1`);
  regionId = region.rows[0]?.id as number | undefined ?? null;
  const wf = await db.query(`SELECT id FROM workflow_definitions LIMIT 1`);
  workflowVersionId = wf.rows[0]?.id as string | undefined ?? null;
  if (regionId !== null && workflowVersionId !== null) {
    doneSiteId = (await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, overall_status, is_active) VALUES ($1, $2, $3, $4, 'completed'::"OverallStatus", true) RETURNING id`,
      [`${PREFIX}-done`, `${PREFIX}-done`, regionId, workflowVersionId])).rows[0].id as string;
  }
});

afterAll(async () => {
  await db.end();
});

const setGovEnabled = async (on: boolean): Promise<void> => {
  await db.query(
    `UPDATE settings SET value = jsonb_set(value, '{enabled}', $1::jsonb, true), updated_at = now() WHERE key = 'reports.intelligence_governance'`,
    [JSON.stringify(on)]);
};

const setIntelEnabled = async (on: boolean): Promise<void> => {
  await db.query(
    `UPDATE settings SET value = jsonb_set(value, '{enabled}', $1::jsonb, true), updated_at = now() WHERE key = 'reports.intelligence'`,
    [JSON.stringify(on)]);
};

const begin = async (): Promise<void> => {
  await db.query('BEGIN');
  await beginAs(db, adminId);
};

type Gov = {
  risk: { available: boolean; reasons: string[]; subscore: { value: number | null; source: string } };
  benefits: { available: boolean; reasons: string[]; subscore: { value: number | null; source: string } };
  gates: { available: boolean; reasons: string[] };
  resources: { available: boolean; reasons: string[] };
  sources: Record<string, string>;
};

describe('report intelligence governance (10122)', () => {
  it('seeds the key OFF by default with the full defaults', async () => {
    const r = await db.query(`SELECT value FROM settings WHERE key = 'reports.intelligence_governance'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].value.enabled).toBe(false);
    expect(r.rows[0].value.risk).toMatchObject({ exposure_warn: 100, exposure_crit: 200, top_n: 10, trend_weeks: 12 });
    expect(r.rows[0].value.benefits).toMatchObject({ realization_warn: 50, review_due_days: 30 });
    expect(r.rows[0].value.gates).toMatchObject({ due_days: 30 });
    expect(r.rows[0].value.resources).toMatchObject({ load_warn: 85, load_crit: 100, forecast_horizon_weeks: 12 });
    expect(r.rows[0].value.snapshot_retention_days).toBe(365);
  });

  it('declares the key once in the central settings registry (9990)', async () => {
    const r = await db.query(
      `SELECT group_name, kind, owner_door, scopes FROM settings_registry WHERE key = 'reports.intelligence_governance'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      group_name: 'reports', kind: 'object',
      owner_door: 'admin_set_reports_intelligence_governance', scopes: ['global'],
    });
  });

  it('refuses to compute while the key is off', async () => {
    await begin();
    try {
      await expect(db.query(`SELECT report_governance_compute('all', CURRENT_DATE)`)).rejects.toThrow(/action_forbidden/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('computes all four blocks as unavailable on a main-shaped database and stores the snapshot', async () => {
    await begin();
    try {
      await setGovEnabled(true);
      const r = await db.query(`SELECT report_governance_compute('all', CURRENT_DATE) AS j`);
      const j = r.rows[0].j as Gov;
      expect(j.risk.available).toBe(false);
      expect(j.risk.reasons).toContain('pmo_risk_absent');
      expect(j.risk.subscore).toMatchObject({ value: null, source: 'pending_r1_7' });
      expect(j.benefits.available).toBe(false);
      expect(j.benefits.reasons).toContain('benefits_register_absent');
      expect(j.benefits.subscore).toMatchObject({ value: null, source: 'pending_r1_7' });
      expect(j.gates.available).toBe(false);
      expect(j.gates.reasons).toContain('pmo_gates_absent');
      expect(j.resources.available).toBe(false);
      expect(j.resources.reasons).toContain('pmo_allocation_absent');
      expect(j.sources.risk).toBe('absent');
      expect(j.sources.benefits).toBe('absent');
      const got = await db.query(`SELECT report_governance_get('all', CURRENT_DATE) AS j`);
      expect((got.rows[0].j as Gov).risk.available).toBe(false);
      const audit = await db.query(
        `SELECT action FROM audit_log WHERE entity_id = 'all' AND action = 'report_governance_compute'`);
      expect(audit.rows).toHaveLength(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('keeps the R1-6 risks/benefits subscores pending while the adapters are absent', async () => {
    await begin();
    try {
      await setGovEnabled(true);
      await setIntelEnabled(true);
      await db.query(`SELECT report_governance_compute('all', CURRENT_DATE)`);
      const r = await db.query(`SELECT report_intelligence_compute('all', CURRENT_DATE) AS j`);
      const j = r.rows[0].j as { subscores: Record<string, { value: number | null; source: string }> };
      expect(j.subscores.risks.source).toBe('pending_r1_7');
      expect(j.subscores.benefits.source).toBe('pending_r1_7');
      expect(j.subscores.risks.value).toBeNull();
      expect(j.subscores.benefits.value).toBeNull();
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('shows no governance snapshot to a non-member and none without a compute', async () => {
    await begin();
    try {
      await setGovEnabled(true);
      const portfolio = '11111111-1111-1111-1111-111111111111';
      await expect(db.query(`SELECT report_governance_get($1::text, CURRENT_DATE)`, [`portfolio:${portfolio}`]))
        .rejects.toThrow(/not_found/);
      await beginAs(db, otherId);
      await expect(db.query(`SELECT report_governance_get($1::text, CURRENT_DATE)`, [`portfolio:${portfolio}`]))
        .rejects.toThrow(/not_found/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('purges snapshots older than the retention', async () => {
    await begin();
    try {
      await db.query(
        `INSERT INTO report_governance_snapshots (scope_key, scope_kind, ref_date, computed_by) VALUES ('all', 'all', CURRENT_DATE - 400, $1)`,
        [adminId]);
      const r = await db.query(`SELECT report_governance_purge() AS j`);
      expect((r.rows[0].j as { purged: number }).purged).toBe(1);
      const left = await db.query(`SELECT count(*)::int AS n FROM report_governance_snapshots WHERE ref_date < CURRENT_DATE - 365`);
      expect(left.rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
