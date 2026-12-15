import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin } from './wf-helpers';
import { PMO_LINKS, PMO_MODULES } from '../src/pmo-integration/pmo-integration.service';

/**
 * PMO-15 (migration 9614): the connector registry, the wiring verification and the unified error
 * states. The five-connector catalogue is derived read-only: the ERP entry reflects
 * integration_links (#3862, merged) and the other entries report their source PR pending.
 * Sibling PMO modules that have merged report verified from their live probes; the rest stay
 * pending and the dashboard rule is data-unavailable, never zero. Connector state is read-only
 * here: every PATCH is refused.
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
  it('derives the five connectors read-only, reports wiring from live probes, and refuses state changes', async () => {
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });

    const connectors = (await reader.api.call('get', '/pmo-integration/connectors')).body as {
      key: string; state: string; health: string; error_code: string | null; source_pr: number;
    }[];
    expect(connectors.map((c) => c.key)).toEqual(['erp', 'dashboard', 'connect', 'mobile', 'odata_bi']);
    for (const c of connectors.filter((x) => x.key !== 'erp')) {
      expect(c.state).toBe('pending');
      expect(c.health).toBe('unknown');
      expect(c.error_code).toBe('unmerged_dependency');
    }
    // ERP reflects integration_links (#3862 merged): active when a link is configured,
    // not_configured while none is; never a stored state of this module.
    expect(['pending', 'not_configured', 'active']).toContain(connectors.find((c) => c.key === 'erp')?.state);
    expect(connectors.find((c) => c.key === 'erp')?.source_pr).toBe(3862);

    const wiring = (await reader.api.call('get', '/pmo-integration/wiring')).body as {
      modules: { key: string; status: string }[]; links: { key: string; status: string }[]; gaps: number;
    };
    expect(wiring.modules).toHaveLength(13);
    expect(wiring.links).toHaveLength(11);
    for (const m of wiring.modules) expect(['pending', 'verified', 'missing']).toContain(m.status);
    for (const l of wiring.links) expect(['pending', 'verified', 'missing']).toContain(l.status);
    const nonVerified = wiring.modules.filter((m) => m.status !== 'verified').length
      + wiring.links.filter((l) => l.status !== 'verified').length + connectors.filter((c) => c.error_code).length;
    expect(wiring.gaps).toBe(nonVerified);

    const errors = (await reader.api.call('get', '/pmo-integration/error-states')).body as {
      unavailable: boolean; dashboard_rule: string; errors: { scope: string; key: string; code: string }[];
    };
    expect(errors.unavailable).toBe(true);
    expect(errors.dashboard_rule).toMatch(/never zero/);
    expect(errors.errors.find((e) => e.scope === 'connector' && e.key === 'connect')?.code).toBe('unmerged_dependency');
    // A merged sibling (demand, 9612) reports verified and carries no module error; any module
    // still pending carries unmerged_dependency.
    for (const m of wiring.modules) {
      const err = errors.errors.find((e) => e.scope === 'module' && e.key === m.key);
      if (m.status === 'verified') expect(err).toBeUndefined();
      else if (m.status === 'pending') expect(err?.code).toBe('unmerged_dependency');
      else if (m.status === 'missing') expect(err?.code).toBe('data_unavailable');
    }

    // connector state is read-only over #3862: every PATCH is refused, nothing is stored here
    expect((await reader.api.call('patch', '/pmo-integration/connectors/erp', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'x', reason: 'PMO-15 test' })).status).toBe(400);
    expect((await admin.api.call('patch', '/pmo-integration/connectors/erp', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'x', reason: 'PMO-15 test' })).status).toBe(400);
    const after = (await admin.api.call('get', '/pmo-integration/connectors')).body as { key: string; state: string; error_code: string | null }[];
    const erpBefore = connectors.find((c) => c.key === 'erp');
    expect(after.find((c) => c.key === 'erp')).toMatchObject({ state: erpBefore?.state, error_code: erpBefore?.error_code });

    const before = (await db.query(`SELECT count(*)::int AS n FROM pmo_wiring_checks`)).rows[0].n as number;
    const verified = (await admin.api.call('post', '/pmo-integration/wiring/verify', {})).body as {
      modules: unknown[]; links: unknown[];
    };
    expect(verified.modules).toHaveLength(13);
    expect(verified.links).toHaveLength(11);
    const afterCount = (await db.query(`SELECT count(*)::int AS n FROM pmo_wiring_checks`)).rows[0].n as number;
    expect(afterCount - before).toBe(24);
  });

  it('every link carries a flow check; verified links prove their flow, pending links prove nothing', async () => {
    expect(PMO_MODULES).toHaveLength(13);
    expect(PMO_LINKS).toHaveLength(11);
    for (const l of PMO_LINKS) expect(l.flow).toBeTruthy();
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
    const wiring = (await reader.api.call('get', '/pmo-integration/wiring')).body as {
      links: { key: string; status: string; flow_proven: boolean; flow_rows: number | null }[];
    };
    expect(wiring.links).toHaveLength(11);
    for (const l of wiring.links) {
      if (l.status === 'verified') {
        expect(l.flow_proven).toBe(true);
        expect(typeof l.flow_rows).toBe('number');
      } else {
        expect(l.flow_proven).toBe(false);
        expect(l.flow_rows).toBeNull();
      }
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
      expect(['pending', 'missing']).toContain(link?.status);
      expect(link?.flow_proven).toBe(false);
    }
  });
});

