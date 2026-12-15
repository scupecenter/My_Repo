import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin } from './wf-helpers';
import { PMO_LINKS, PMO_MODULES } from '../src/pmo-integration/pmo-integration.service';

/**
 * PMO-15 (migration 9614): the connector registry, the wiring verification and the unified error
 * states. The five-connector catalogue is probe-derived: a capability present in this
 * database reports active (ERP: not_configured until a link exists), an absent one reports
 * pending/unmerged_dependency, and no entry claims a pull-request state. Sibling PMO
 * modules report verified from their live probes (entry included); the rest stay pending
 * and the dashboard rule is data-unavailable, never zero. A connector state change works
 * through the guarded, audited writer: settings admin only, reason required.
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
  it('derives the five connectors from live probes, reports wiring, and changes a state through the audited writer', async () => {
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });

    const connectors = (await reader.api.call('get', '/pmo-integration/connectors')).body as {
      key: string; state: string; health: string; error_code: string | null; error_message: string | null;
      source_pr: number; updated_at: string; probe_present: boolean;
    }[];
    expect(connectors.map((c) => c.key)).toEqual(['erp', 'dashboard', 'connect', 'mobile', 'odata_bi']);
    for (const c of connectors) {
      // updated_at is required and non-null in the contract, and no entry claims a PR state.
      expect(typeof c.updated_at).toBe('string');
      expect(c.updated_at.length).toBeGreaterThan(0);
      expect(c.error_message ?? '').not.toMatch(/is open/);
      if (c.error_code === 'unmerged_dependency') expect(c.state).toBe('pending');
      if (c.state === 'active' && c.health === 'ok') expect(c.error_code).toBeNull();
    }
    // Connect and mobile capabilities are in this database (channels_features /
    // mobile_features), so their probes report them active with no error.
    for (const key of ['connect', 'mobile']) {
      const c = connectors.find((x) => x.key === key);
      expect(c?.probe_present).toBe(true);
      expect(['active', 'paused', 'down']).toContain(c?.state);
    }
    // ERP reflects integration_links: active when a link is configured, not_configured
    // while none is, pending only while the capability itself is absent.
    expect(['pending', 'not_configured', 'active', 'paused', 'down']).toContain(connectors.find((c) => c.key === 'erp')?.state);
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
    expect(errors.unavailable).toBe(wiring.gaps > 0);
    expect(errors.dashboard_rule).toMatch(/never zero/);
    // The entry module's probes are in this database, so it is verified and carries no error.
    expect(wiring.modules.find((m) => m.key === 'entry')?.status).toBe('verified');
    expect(errors.errors.find((e) => e.scope === 'module' && e.key === 'entry')).toBeUndefined();
    // A merged sibling (demand, 9612) reports verified and carries no module error; any module
    // still pending carries unmerged_dependency.
    for (const m of wiring.modules) {
      const err = errors.errors.find((e) => e.scope === 'module' && e.key === m.key);
      if (m.status === 'verified') expect(err).toBeUndefined();
      else if (m.status === 'pending') expect(err?.code).toBe('unmerged_dependency');
      else if (m.status === 'missing') expect(err?.code).toBe('data_unavailable');
    }

    // A reader cannot change a connector state; a settings admin can, with a reason,
    // through the audited writer, and the change is what the next read returns.
    expect((await reader.api.call('patch', '/pmo-integration/connectors/connect', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'Connect host unreachable', reason: 'PMO-15 test' })).status).toBe(403);
    const paused = await admin.api.call('patch', '/pmo-integration/connectors/connect', { state: 'paused', health: 'degraded', error_code: 'connector_down', error_message: 'Connect host unreachable', reason: 'PMO-15 test' });
    expect(paused.status).toBe(200);
    expect(paused.body).toMatchObject({ key: 'connect', state: 'paused', health: 'degraded', error_code: 'connector_down' });
    expect(typeof (paused.body as { updated_at: string }).updated_at).toBe('string');
    const afterPause = (await admin.api.call('get', '/pmo-integration/connectors')).body as { key: string; state: string; error_code: string | null }[];
    expect(afterPause.find((c) => c.key === 'connect')).toMatchObject({ state: 'paused', error_code: 'connector_down' });
    // Validation: an active and healthy connector carries no error; unknown keys 404;
    // a missing reason is refused. Then restore connect to active/ok.
    expect((await admin.api.call('patch', '/pmo-integration/connectors/connect', { state: 'active', health: 'ok', error_code: 'connector_down', error_message: 'x', reason: 'PMO-15 test' })).status).toBe(422);
    expect((await admin.api.call('patch', '/pmo-integration/connectors/nope', { state: 'active', health: 'ok', error_code: null, error_message: null, reason: 'PMO-15 test' })).status).toBe(404);
    expect((await admin.api.call('patch', '/pmo-integration/connectors/connect', { state: 'active', health: 'ok', error_code: null, error_message: null, reason: '' })).status).toBe(422);
    const restored = await admin.api.call('patch', '/pmo-integration/connectors/connect', { state: 'active', health: 'ok', error_code: null, error_message: null, reason: 'PMO-15 test restore' });
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ key: 'connect', state: 'active', health: 'ok', error_code: null, error_message: null });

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

