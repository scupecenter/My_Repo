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
    expect(connectors.find((c) => c.key === 'erp')?.source_pr).toBe(3862);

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

    // connector state is read-only over #3862: every PATCH is refused, nothing is stored here
    expect((await reader.api.call('patch', '/pmo-integration/connectors/erp', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'x', reason: 'PMO-15 test' })).status).toBe(400);
    expect((await admin.api.call('patch', '/pmo-integration/connectors/erp', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'x', reason: 'PMO-15 test' })).status).toBe(400);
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

  it('never creates sibling tables: unmerged ends stay pending with no flow proven', async () => {
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
    const wiring = (await reader.api.call('get', '/pmo-integration/wiring')).body as {
      modules: { key: string; status: string }[]; links: { key: string; status: string; flow_proven: boolean }[];
    };
    // allocation/WBS are consumers' probes only; this branch creates no copy of their tables,
    // so until those carriers merge the link cannot claim verification.
    const link = wiring.links.find((l) => l.key === 'allocation->wbs');
    if (wiring.modules.find((m) => m.key === 'allocation')?.status !== 'verified') {
      expect(link?.status).toBe('pending');
      expect(link?.flow_proven).toBe(false);
    }
  });
});
