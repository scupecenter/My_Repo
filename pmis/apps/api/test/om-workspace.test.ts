import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guestMayCall } from '../src/auth/guest-routes';
import {
  askGate, checkinValid, defaultWorkspace, nextStage, settingsVisibility,
  transitionRefusal, OM_STAGES,
} from '../src/om/om-workspace.rules';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * O&M workspace (999746): Portfolio / Delivery / O&M over the existing
 * engines, the O&M dashboard inside the Dashboard engine, customer links,
 * Ask can_execute=false with external accounts blocked, settings visible
 * by permission, and the full site lifecycle E2E through the HTTP door:
 * IN_EXECUTION -> READINESS -> PAC (+spare) -> HYPERCARE_DLP -> FAULT ->
 * CUSTOMER_SITE (+SubWO) -> FAC -> RETENTION.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let omUser: Actor;
let plainUser: Actor;

const REASON = 'O&M lifecycle acceptance run';
const move = (who: Actor, siteId: string, body: Record<string, unknown>) =>
  who.api.call('post', `/dashboard/om-workspace/sites/${siteId}/lifecycle`, { reason: REASON, ...body });

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  // The union ships OFF by default (999744/999749); enable both keys for this suite.
  await db.query(
    `UPDATE settings SET value = value || '{"enabled": true}'::jsonb
      WHERE key IN ('om.workspace', 'dashboard.om_workspace')`);
  omUser = await actor(app, db, {
    level: 'approve',
    grants: [
      ['dashboard', 'view'], ['sites', 'view'], ['sites', 'edit'],
      ['readiness', 'view'], ['readiness', 'edit'],
      ['acceptance_tests', 'view'], ['acceptance_tests', 'edit'],
      ['warranty_dlp', 'view'], ['warranty_dlp', 'edit'],
      ['corrective_work_orders', 'view'], ['corrective_work_orders', 'edit'],
      ['admin.settings', 'view'],
    ],
    regions: [5],
    modules: null,
  });
  plainUser = await actor(app, db, {
    level: 'view',
    grants: [['dashboard', 'view']],
    regions: [5],
    modules: null,
  });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('O&M workspace read (999746)', () => {
  it('gives the admin all three workspaces, customer links, settings and hard Ask posture', async () => {
    const r = await admin.api.call('get', '/dashboard/om-workspace');
    expect(r.status).toBe(200);
    expect(r.body.enabled).toBe(true);
    expect(r.body.workspaces).toEqual([
      { key: 'portfolio', allowed: true, path: '/portfolio' },
      { key: 'delivery', allowed: true, path: '/sites?layout=hub' },
      { key: 'om', allowed: true, path: '/dashboard?workspace=om' },
    ]);
    expect(r.body.ask).toEqual({ can_execute: false, external_blocked: true, visible: true });
    expect(r.body.settings.ask_can_execute).toBe(false);
    expect(r.body.customer_links.map((l: { kind: string }) => l.kind)).toEqual(['portal', 'dashboard_share', 'site_hub']);
    expect(r.body.settings_visibility).toEqual({ visible: true, path: '/admin/settings/screens/om-workspace' });
    expect(r.body.dashboard.hypercare_days).toBeGreaterThan(0);
    expect(r.body.dashboard.registers).toHaveProperty('corrective_work_orders');
  });

  it('shows settings by admin.settings view permission and hides them without it', async () => {
    const om = await omUser.api.call('get', '/dashboard/om-workspace');
    expect(om.status).toBe(200);
    expect(om.body.settings_visibility.visible).toBe(true);
    expect(om.body.workspaces.find((w: { key: string }) => w.key === 'om').allowed).toBe(true);
    const plain = await plainUser.api.call('get', '/dashboard/om-workspace');
    expect(plain.status).toBe(200);
    expect(plain.body.settings_visibility.visible).toBe(false);
    expect(plain.body.ask.can_execute).toBe(false);
  });

  it('registers dashboard.om_workspace in the one settings registry', async () => {
    const rows = await q<{ screen: string; owner_door: string }>(
      db, `SELECT screen, owner_door FROM settings_registry WHERE key = 'dashboard.om_workspace'`);
    expect(rows).toEqual([{ screen: '/admin/settings/screens/om-workspace', owner_door: 'admin_save_setting' }]);
  });

  it('blocks Ask and lifecycle writes for guest/external accounts', () => {
    expect(guestMayCall('GET', '/ask')).toBe(false);
    expect(guestMayCall('POST', '/ask')).toBe(false);
    expect(guestMayCall('POST', '/ai/ask')).toBe(false);
    expect(guestMayCall('GET', '/ai/actions/state')).toBe(false);
    expect(guestMayCall('POST', '/dashboard/om-workspace/sites/00000000-0000-4000-8000-000000000001/lifecycle')).toBe(false);
  });
});

describe('O&M lifecycle E2E (999746)', () => {
  it('runs IN_EXECUTION to RETENTION one gated step at a time', async () => {
    const site = await makeSite(db, 5, { prefix: 'OM' });
    const faultRef = `FLT-${site.code}`;

    // Skipping the start is refused.
    expect((await move(omUser, site.id, { to_stage: 'READINESS' })).status).toBe(409);

    let r = await move(omUser, site.id, { to_stage: 'IN_EXECUTION' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ site_id: site.id, from_stage: null, stage: 'IN_EXECUTION', version: 1 });
    expect(r.body.ask).toEqual({ can_execute: false, external_blocked: true });

    // Skipping a stage is refused.
    expect((await move(omUser, site.id, { to_stage: 'PAC', spare_status: 'available', spare_ref: 'SPR-1' })).status).toBe(409);

    r = await move(omUser, site.id, { to_stage: 'READINESS', evidence_ref: 'RDY-1' });
    expect(r.status).toBe(201);
    expect(r.body.stage).toBe('READINESS');

    // PAC without an available spare is refused.
    expect((await move(omUser, site.id, { to_stage: 'PAC' })).status).toBe(422);
    expect((await move(omUser, site.id, { to_stage: 'PAC', spare_status: 'missing', spare_ref: 'SPR-1' })).status).toBe(422);
    r = await move(omUser, site.id, { to_stage: 'PAC', spare_status: 'available', spare_ref: 'SPR-1', evidence_ref: 'PAC-1' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ stage: 'PAC', spare_status: 'available', spare_ref: 'SPR-1' });

    r = await move(omUser, site.id, { to_stage: 'HYPERCARE_DLP' });
    expect(r.status).toBe(201);
    expect(r.body.stage).toBe('HYPERCARE_DLP');

    // FAULT needs its reference and opens one corrective work order draft.
    expect((await move(omUser, site.id, { to_stage: 'FAULT' })).status).toBe(422);
    r = await move(omUser, site.id, { to_stage: 'FAULT', fault_ref: faultRef });
    expect(r.status).toBe(201);
    expect(r.body.stage).toBe('FAULT');
    expect(r.body.work_order_record_id).toBeTruthy();
    const wo = await q<{ state: string; data: Record<string, unknown> }>(
      db,
      `SELECT state, data FROM register_records
        WHERE register_key = 'corrective_work_orders' AND site_id = $1
          AND data ->> 'source_register' = 'om_lifecycle' AND data ->> 'fault_ref' = $2`,
      [site.id, faultRef]);
    expect(wo).toHaveLength(1);
    expect(wo[0]!.state).toBe('entry');
    expect(wo[0]!.data.source_entity_id).toBe(site.id);

    // CUSTOMER_SITE needs the customer site and the SubWO reference.
    expect((await move(omUser, site.id, { to_stage: 'CUSTOMER_SITE', customer_site_ref: 'CUST-1' })).status).toBe(422);
    r = await move(omUser, site.id, { to_stage: 'CUSTOMER_SITE', customer_site_ref: 'CUST-1', sub_wo_ref: 'SUBWO-1' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ stage: 'CUSTOMER_SITE', customer_site_ref: 'CUST-1', sub_wo_ref: 'SUBWO-1' });

    // FAC needs acceptance evidence.
    expect((await move(omUser, site.id, { to_stage: 'FAC' })).status).toBe(422);
    r = await move(omUser, site.id, { to_stage: 'FAC', evidence_ref: 'FAC-1' });
    expect(r.status).toBe(201);
    expect(r.body.stage).toBe('FAC');

    r = await move(omUser, site.id, { to_stage: 'RETENTION', retention_percent: 5 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ stage: 'RETENTION', version: 8, retention_percent: 5 });

    // The dashboard read carries the finished site and its stage count.
    const ws = await omUser.api.call('get', '/dashboard/om-workspace');
    expect(ws.status).toBe(200);
    const row = ws.body.dashboard.sites.find((s: { site_id: string }) => s.site_id === site.id);
    expect(row).toMatchObject({ stage: 'RETENTION', site_code: site.code, version: 8 });
    expect(ws.body.dashboard.stages.RETENTION).toBeGreaterThanOrEqual(1);

    // Append-only events and audit rows prove every step.
    const events = await q<{ to_stage: string }>(
      db, `SELECT to_stage FROM om_site_lifecycle_events WHERE site_id = $1 ORDER BY created_at, id`, [site.id]);
    expect(events.map((e) => e.to_stage)).toEqual([
      'IN_EXECUTION', 'READINESS', 'PAC', 'HYPERCARE_DLP', 'FAULT', 'CUSTOMER_SITE', 'FAC', 'RETENTION',
    ]);
    const audits = await q<{ n: string }>(
      db, `SELECT count(*)::text AS n FROM audit_log WHERE action = 'om_lifecycle_transition' AND entity_id = $1`, [site.id]);
    expect(Number(audits[0]!.n)).toBe(8);
  });

  it('refuses a lifecycle move without the owning module edit right', async () => {
    const site = await makeSite(db, 5, { prefix: 'OMX' });
    const r = await move(plainUser, site.id, { to_stage: 'IN_EXECUTION' });
    expect(r.status).toBe(403);
  });
});

// --- Pure rules (999749, folded from #4476) ---
const cfg = { require_spare_at_pac: true, require_customer_site_for_fault: true };

describe("O&M workspace/mobile/QR (999749)", () => {
  it("walks the full chain IN_EXECUTION -> ... -> RETENTION one step at a time", () => {
    const payloads: Record<string, object> = {
      READINESS: {},
      PAC: { spare_status: "available", spare_ref: "SP-1" },
      HYPERCARE_DLP: {},
      FAULT: { fault_ref: "FLT-1" },
      CUSTOMER_SITE: { customer_site_ref: "CUST-1", sub_wo_ref: "SUBWO-1" },
      FAC: { evidence_ref: "EV-1" },
      RETENTION: { retention_percent: 5 },
    };
    for (let i = 0; i < OM_STAGES.length - 1; i++) {
      const from = OM_STAGES[i];
      const to = OM_STAGES[i + 1];
      expect(nextStage(from)).toBe(to);
      expect(transitionRefusal(from, to, payloads[to], cfg)).toBeNull();
    }
    expect(nextStage("RETENTION")).toBeNull();
  });

  it("refuses skipped, backwards and ungated steps (negative)", () => {
    expect(transitionRefusal("IN_EXECUTION", "PAC", { spare_status: "available" }, cfg)).toMatch(/illegal/);
    expect(transitionRefusal("PAC", "READINESS", {}, cfg)).toMatch(/illegal/);
    expect(transitionRefusal("READINESS", "PAC", {}, cfg)).toMatch(/spare/);
    expect(transitionRefusal("READINESS", "PAC", { spare_status: "missing" }, cfg)).toMatch(/spare/);
    expect(transitionRefusal("HYPERCARE_DLP", "FAULT", {}, cfg)).toMatch(/fault_ref/);
    expect(transitionRefusal("FAULT", "CUSTOMER_SITE", { customer_site_ref: "C1" }, cfg)).toMatch(/Sub-WO/);
    expect(transitionRefusal("CUSTOMER_SITE", "FAC", {}, cfg)).toMatch(/evidence/);
    expect(transitionRefusal("FAC", "RETENTION", { retention_percent: 0 }, cfg)).toMatch(/retention/);
    expect(transitionRefusal("FAC", "RETENTION", { retention_percent: 101 }, cfg)).toMatch(/retention/);
    expect(transitionRefusal("IN_EXECUTION", "READINESS", { discipline: "solar" }, cfg)).toMatch(/discipline/);
    expect(transitionRefusal("IN_EXECUTION", "READINESS", { discipline: "optical_fiber" }, cfg)).toBeNull();
    expect(transitionRefusal("IN_EXECUTION", "READINESS", { discipline: "grid_power" }, cfg)).toBeNull();
  });

  it("requires the QR token while the setting is on", () => {
    expect(checkinValid({ qr_token_ref: null, latitude: null, longitude: null }, true)).toBe(false);
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 32.9, longitude: 13.18 }, true)).toBe(true);
    expect(checkinValid({ qr_token_ref: null, latitude: null, longitude: null }, false)).toBe(true);
  });

  it("refuses half or out-of-range coordinates", () => {
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 32.9, longitude: null }, true)).toBe(false);
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 99, longitude: 13 }, true)).toBe(false);
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 32.9, longitude: 999 }, true)).toBe(false);
  });

  it("routes by role: external -> O&M, steering/PMO -> Portfolio, else Delivery", () => {
    const base = { external: false, systemAdmin: false, pmoViewer: false, sitesViewer: false, projectMember: true };
    expect(defaultWorkspace({ ...base, external: true, systemAdmin: true })).toBe("om");
    expect(defaultWorkspace({ ...base, systemAdmin: true })).toBe("portfolio");
    expect(defaultWorkspace({ ...base, pmoViewer: true })).toBe("portfolio");
    expect(defaultWorkspace({ ...base, sitesViewer: true, projectMember: false })).toBe("om");
    expect(defaultWorkspace(base)).toBe("delivery");
  });

  it("hides Ask from external accounts and hard-false can_execute for all", () => {
    expect(askGate(true)).toEqual({ visible: false, can_execute: false });
    expect(askGate(false)).toEqual({ visible: true, can_execute: false });
  });

  it("shows om.* settings by permission only", () => {
    expect(settingsVisibility({ external: true, systemAdmin: true, sitesViewer: true })).toBe("none");
    expect(settingsVisibility({ external: false, systemAdmin: true, sitesViewer: false })).toBe("all");
    expect(settingsVisibility({ external: false, systemAdmin: false, sitesViewer: true })).toBe("flags");
    expect(settingsVisibility({ external: false, systemAdmin: false, sitesViewer: false })).toBe("none");
  });
});
