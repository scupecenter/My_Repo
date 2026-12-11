import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';
import { PMO_LINKS, PMO_MODULES } from '../src/pmo-integration/pmo-integration.service';

/**
 * PMO-15 (migration 9614): the connector registry, the wiring verification and the unified error
 * states. The seed holds the five connectors verified live 2026-12-11 (ERP #3781/#3854, Dashboard
 * #3784, Connect #3812/#3813/#3814, mobile #3856, OData/BI #3849), all pending with
 * unmerged_dependency because every source PR is open and unmerged. With none of the thirteen
 * sibling PMO PRs merged, every module and every link reports pending and the dashboard rule is
 * data-unavailable, never zero. A connector state change needs a settings admin and a reason.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`DELETE FROM pmo_wiring_checks`);
  await db.query(`UPDATE pmo_connectors SET state = 'pending', health = 'unknown', error_code = 'unmerged_dependency', error_since = NULL WHERE key = 'erp'`);
  await db.end();
  await app.close();
});

describe('pmo integration wiring', () => {
  it('seeds the five connectors pending, reports every module and link pending, and guards state changes', async () => {
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });

    const connectors = (await reader.api.call('get', '/pmo-integration/connectors')).body as {
      key: string; state: string; health: string; error_code: string | null; source_pr: number;
    }[];
    expect(connectors.map((c) => c.key)).toEqual(['erp', 'dashboard', 'connect', 'mobile', 'odata_bi']);
    for (const c of connectors) {
      expect(c.state).toBe('pending');
      expect(c.health).toBe('unknown');
      expect(c.error_code).toBe('unmerged_dependency');
    }
    expect(connectors.find((c) => c.key === 'erp')?.source_pr).toBe(3781);

    const wiring = (await reader.api.call('get', '/pmo-integration/wiring')).body as {
      modules: { key: string; status: string }[]; links: { key: string; status: string }[]; gaps: number;
    };
    expect(wiring.modules).toHaveLength(13);
    expect(wiring.links).toHaveLength(11);
    for (const m of wiring.modules) expect(['pending', 'verified']).toContain(m.status);
    for (const l of wiring.links) expect(['pending', 'verified']).toContain(l.status);
    const nonVerified = wiring.modules.filter((m) => m.status !== 'verified').length
      + wiring.links.filter((l) => l.status !== 'verified').length + connectors.length;
    expect(wiring.gaps).toBe(nonVerified);

    const errors = (await reader.api.call('get', '/pmo-integration/error-states')).body as {
      unavailable: boolean; dashboard_rule: string; errors: { scope: string; key: string; code: string }[];
    };
    expect(errors.unavailable).toBe(true);
    expect(errors.dashboard_rule).toMatch(/never zero/);
    expect(errors.errors.find((e) => e.scope === 'connector' && e.key === 'erp')?.code).toBe('unmerged_dependency');
    expect(errors.errors.find((e) => e.scope === 'module' && e.key === 'demand')?.code).toBe('unmerged_dependency');

    // a reader cannot change a connector state; an admin can, with a reason, and it is journaled
    expect((await reader.api.call('patch', '/pmo-integration/connectors/erp', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'ERP host unreachable.', reason: 'PMO-15 test' })).status).toBe(403);
    expect((await admin.api.call('patch', '/pmo-integration/connectors/erp', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'ERP host unreachable.', reason: 'PMO-15 test' })).status).toBe(200);
    const after = (await admin.api.call('get', '/pmo-integration/connectors')).body as { key: string; state: string; error_code: string | null }[];
    expect(after.find((c) => c.key === 'erp')).toMatchObject({ state: 'paused', error_code: 'connector_down' });
    expect((await admin.api.call('patch', '/pmo-integration/connectors/erp', { state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'ERP backend PR #3781 is open and unmerged; ERP data is not live yet.', reason: 'PMO-15 test restore' })).status).toBe(200);

    const before = (await db.query(`SELECT count(*)::int AS n FROM pmo_wiring_checks`)).rows[0].n as number;
    const verified = (await admin.api.call('post', '/pmo-integration/wiring/verify', {})).body as {
      modules: unknown[]; links: unknown[];
    };
    expect(verified.modules).toHaveLength(13);
    expect(verified.links).toHaveLength(11);
    const afterCount = (await db.query(`SELECT count(*)::int AS n FROM pmo_wiring_checks`)).rows[0].n as number;
    expect(afterCount - before).toBe(24);
  });

  it('every link carries a flow check, and with the ends unmerged every link stays pending with no flow proven', async () => {
    expect(PMO_MODULES).toHaveLength(13);
    expect(PMO_LINKS).toHaveLength(11);
    for (const l of PMO_LINKS) expect(l.flow).toBeTruthy();
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
    const wiring = (await reader.api.call('get', '/pmo-integration/wiring')).body as {
      links: { key: string; status: string; flow_proven: boolean; flow_rows: number | null }[];
    };
    expect(wiring.links).toHaveLength(11);
    for (const l of wiring.links) {
      expect(l.status).toBe('pending');
      expect(l.flow_proven).toBe(false);
      expect(l.flow_rows).toBeNull();
    }
  });

  it('proves a flow end to end: with the allocation and WBS probe tables present, the link is verified with rows flowing', async () => {
    const admin = await plainAdmin(app, db);
    const site = await makeSite(db, 1);
    // minimal probe tables (the siblings are unmerged): only the columns the probes and the flow query read
    await db.query(`CREATE TABLE pmo_allocations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), site_id uuid NOT NULL, skill_code text NOT NULL, status text NOT NULL DEFAULT 'requested')`);
    await db.query(`CREATE TABLE pmo_allocation_simulations (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`);
    await db.query(`CREATE TABLE pmo_wbs_nodes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), site_id uuid NOT NULL, skill_code text, removed_at timestamptz)`);
    await db.query(`CREATE TABLE pmo_wbs_dependencies (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`);
    await db.query(`CREATE TABLE pmo_schedule_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`);
    await db.query(`GRANT SELECT ON pmo_allocations, pmo_allocation_simulations, pmo_wbs_nodes, pmo_wbs_dependencies, pmo_schedule_runs TO sham_app`);
    try {
      await db.query(`INSERT INTO pmo_allocations (site_id, skill_code, status) VALUES ($1, 'carpentry', 'committed')`, [site.id]);
      await db.query(`INSERT INTO pmo_wbs_nodes (site_id, skill_code) VALUES ($1, 'carpentry')`, [site.id]);
      const wiring = (await admin.api.call('get', '/pmo-integration/wiring')).body as {
        modules: { key: string; status: string }[]; links: { key: string; status: string; flow_proven: boolean; flow_rows: number | null }[];
      };
      expect(wiring.modules.find((m) => m.key === 'allocation')?.status).toBe('verified');
      expect(wiring.modules.find((m) => m.key === 'wbs')?.status).toBe('verified');
      const link = wiring.links.find((l) => l.key === 'allocation->wbs');
      expect(link?.status).toBe('verified');
      expect(link?.flow_proven).toBe(true);
      expect(link?.flow_rows).toBeGreaterThanOrEqual(1);
    } finally {
      await db.query(`DROP TABLE IF EXISTS pmo_allocations, pmo_allocation_simulations, pmo_wbs_nodes, pmo_wbs_dependencies, pmo_schedule_runs`);
      await db.query(`DELETE FROM sites WHERE id = $1`, [site.id]);
    }
  });
});
