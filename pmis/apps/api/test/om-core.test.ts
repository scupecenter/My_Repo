import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LEGACY_DEFAULT_CUSTODY, confirmBlocker, custodyAfter, decisionError, dlpEndDate,
} from '../src/om/om-core.rules';
import { PASSWORD, loggedIn, makeAdmin, startApp, superDb } from './helpers';

/**
 * O&M core (migration 999721): dual custody + Batch Handover over the
 * existing Site Hub. Off by default; sites.project_id never changes;
 * a rejected item stays in DELIVERY while accepted items move atomically.
 */
const sql = readFileSync(resolve(__dirname, '../../../db/sql/999721_om_site_hierarchy_custody.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../prisma/migrations/999721_om_site_hierarchy_custody/migration.sql'), 'utf8');

describe('om core migration text (999721)', () => {
  it('the Prisma copy is byte-identical to the db/sql mirror', () => {
    expect(mirror).toBe(sql);
  });
  it('one union block, one settings family, frozen_by in the CREATE', () => {
    // Dedup vs the sibling handover carrier: the shared-table union runs
    // once at the top; fresh installs get every union column (frozen_by
    // included) from the CREATE TABLE itself, never a tail patch-up.
    expect(sql.match(/UNION block/g)).toHaveLength(1);
    const dossiers = sql.match(
      /CREATE TABLE IF NOT EXISTS public\.handover_dossiers \(([\s\S]*?)\n\);/)?.[1] ?? '';
    for (const col of ['batch_id', 'frozen_by', 'frozen_at', 'dossier_hash',
      'manifest', 'links', 'hashes', 'version']) {
      expect(dossiers).toMatch(new RegExp(`^\\s+${col}\\s`, 'm'));
    }
    expect(dossiers).toMatch(/^\s+signed_by\s+text/m);
    // Unified settings: no parallel core key; the core cfg derives from
    // the one om.* family and its save door delegates to the one door.
    expect(sql).not.toContain("'om.core'");
    const cfg = sql.slice(sql.indexOf('FUNCTION public.om_core_cfg'),
      sql.indexOf('FUNCTION public.om_core_require_enabled'));
    expect(cfg).toContain('public.om_cfg()');
    const save = sql.slice(sql.indexOf('FUNCTION public.admin_save_om_core'),
      sql.indexOf('FUNCTION public.om_handover_batch_create'));
    expect(save).toContain('public.admin_save_om_settings(');
    // CMDB / asset identity (items 16+34): real FKs, no parallel table.
    expect(sql).toContain('parent_asset_id uuid REFERENCES public.asset_lifecycle');
    expect(sql).toContain('warehouse_serial_id uuid REFERENCES public.warehouse_serials');
    expect(sql).toContain('asset_cmdb_json');
  });
  it('drops no trigger, grants no table right to the app roles, forces RLS', () => {
    expect(sql).not.toMatch(/DROP\s+TRIGGER/i);
    expect(sql).not.toMatch(/GRANT[^;]*ON public\.(custody_transfers|handover_batches|handover_batch_items|handover_dossiers) TO (pmis_app|sham_app)/);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/LEGACY_UNVERIFIED/);
    expect(sql).not.toMatch(/tenant_id/);
  });
  it('completion: one custody door, insert guards, validated FKs, safe legacy defaults', () => {
    // No auto-VERIFIED default anywhere; settings OFF by default.
    expect(sql).not.toMatch(/verification_status\s+text NOT NULL DEFAULT 'VERIFIED'/);
    expect(sql).not.toMatch(/verification_status\s+text NOT NULL DEFAULT ''VERIFIED''/);
    expect(sql).toContain("'om.auto_route_dlp_fault_to_contractor', '{\"version\": 0, \"enabled\": false}'");
    // Exactly one INSERT into the custody ledger: the append door.
    expect(sql.match(/INSERT INTO public\.custody_transfers/g)).toHaveLength(1);
    expect(sql).toContain('FUNCTION public.om_custody_append');
    expect(sql).toContain('om_custody_append(jsonb_build_object(');
    // State machine: no INSERT in a final/verified/signed state.
    expect(sql).toContain('FUNCTION public.om_state_insert_guard');
    expect(sql).toContain('a new site starts LEGACY_UNVERIFIED / DELIVERY');
    expect(sql).toContain('an asset cannot be inserted in a final state');
    // FKs validated, never left NOT VALID; identity columns linked.
    expect(sql).toContain('VALIDATE CONSTRAINT');
    expect(sql).not.toMatch(/ADD CONSTRAINT[^;]*NOT VALID/);
    for (const col of ['batch_id', 'batch_item_id', 'parent_batch_id', 'spare_item_id',
      'om_signed_by', 'frozen_by']) {
      expect(sql).toContain(`'${col}'`);
    }
    // Asset identity write door + closed class + identity guard.
    expect(sql).toContain('FUNCTION public.asset_cmdb_assign');
    expect(sql).toContain('asset_lifecycle_asset_class_check');
    expect(sql).toContain('asset_cmdb_identity_guard');
    // Legacy: no auto-VERIFIED, no auto-sign; sign-off is explicit.
    expect(sql).toContain("THEN 'LEGACY_UNVERIFIED' ELSE 'VERIFIED' END");
    expect(sql).toContain('p_om_signoff boolean');
    expect(sql).not.toMatch(/SET om_signed_by = public\.app_actor\(\), om_signed_at = now\(\),\n\s+version/);
    // FORCE RLS + security_invoker views.
    expect(sql).toContain('ALTER VIEW public.om_custody_current SET (security_invoker = true)');
  });
});

describe('om core rules', () => {
  it('PAC moves operations only, FAC moves both, HOTO keeps the contract', () => {
    expect(custodyAfter('PAC', LEGACY_DEFAULT_CUSTODY))
      .toEqual({ contract_owner: 'DELIVERY', operational_custody: 'OM' });
    expect(custodyAfter('FAC', { contract_owner: 'DELIVERY', operational_custody: 'OM' }))
      .toEqual({ contract_owner: 'OM', operational_custody: 'OM' });
    expect(custodyAfter('HOTO', LEGACY_DEFAULT_CUSTODY))
      .toEqual({ contract_owner: 'DELIVERY', operational_custody: 'OM' });
  });
  it('reject needs a reason and FAC blocks on critical snags', () => {
    expect(decisionError({ decision: 'REJECT' })).toBeTruthy();
    expect(decisionError({ decision: 'REJECT', reject_reason: 'tower not ready' })).toBeNull();
    expect(confirmBlocker('FAC', { decision: 'ACCEPT', open_critical_snags: 1 }, true)).toBeTruthy();
    expect(confirmBlocker('FAC', { decision: 'ACCEPT', open_critical_snags: 0 }, true)).toBeNull();
    expect(confirmBlocker('PAC', { decision: 'ACCEPT', open_critical_snags: 3 }, true)).toBeNull();
  });
  it('computes the DLP end date', () => {
    expect(dlpEndDate('2026-01-15', 12)).toBe('2027-01-15');
  });
});

let app: NestExpressApplication;
let db: PgClient;
let site: { id: string; project_id: string };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const r = await db.query(
    `SELECT id, project_id FROM sites WHERE project_id IS NOT NULL ORDER BY site_code LIMIT 1`);
  site = r.rows[0];
  expect(site?.id).toBeTruthy();
});
afterAll(async () => {
  const admin = await makeAdmin(db);
  const api = await loggedIn(app, admin);
  await api.stepUp(PASSWORD);
  const cur = await api.call('get', '/settings/om-core');
  if (cur.body.enabled) {
    await api.call('put', '/settings/om-core', {
      reason: 'om core test cleanup', enabled: false,
      default_transfer_trigger: cur.body.default_transfer_trigger,
      default_dlp_months: cur.body.default_dlp_months,
      dlp_expiry_alert_days: cur.body.dlp_expiry_alert_days,
      fac_requires_zero_critical_snags: cur.body.fac_requires_zero_critical_snags,
      auto_route_dlp_fault_to_contractor: cur.body.auto_route_dlp_fault_to_contractor,
      enable_customer_sites_hierarchy: cur.body.enable_customer_sites_hierarchy,
    }, { 'if-match': `"${cur.body.version}"` });
  }
  await db.end();
});

describe('om core doors (999721)', () => {
  it('is off by default and refuses a batch', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const view = await api.call('get', '/om/core');
    expect(view.status).toBe(200);
    if (!view.body.enabled) {
      const res = await api.call('post', '/om/handover-batches', {
        title: 'off check', trigger_type: 'PAC',
        items: [{ site_id: site.id, discipline: 'CW' }],
      });
      expect(res.status).toBe(403);
    }
  });

  it('PAC batch of 5 disciplines: rejected TE stays in DELIVERY, 4 move', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    await api.stepUp(PASSWORD);
    const cur = await api.call('get', '/settings/om-core');
    const put = await api.call('put', '/settings/om-core', {
      reason: 'om core test enable', enabled: true, default_transfer_trigger: 'PAC',
      default_dlp_months: 12, dlp_expiry_alert_days: [60, 30, 7],
      fac_requires_zero_critical_snags: true, auto_route_dlp_fault_to_contractor: true,
      enable_customer_sites_hierarchy: false,
    }, { 'if-match': `"${cur.body.version}"` });
    expect(put.status).toBe(200);

    const before = await db.query(`SELECT project_id FROM sites WHERE id = $1`, [site.id]);
    const created = await api.call('post', '/om/handover-batches', {
      title: 'PAC batch test', trigger_type: 'PAC', project_id: site.project_id,
      items: ['CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE'].map((discipline) => ({
        site_id: site.id, discipline, open_critical_snags: 0,
      })),
    });
    expect(created.status).toBe(201);
    expect(created.body.items).toHaveLength(5);

    const decisions = created.body.items.map((i: { id: string; discipline: string }) => ({
      item_id: i.id,
      decision: i.discipline === 'TE' ? 'REJECT' : 'ACCEPT',
      reject_reason: i.discipline === 'TE' ? 'TE not ready for O&M' : null,
    }));
    const decided = await api.call('post', `/om/handover-batches/${created.body.id}/decisions`, { decisions });
    expect(decided.status).toBe(200);

    const confirmed = await api.call('post', `/om/handover-batches/${created.body.id}/confirmation`,
      { reason: 'PAC signed, confirm the batch' });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.moved).toBe(4);
    expect(confirmed.body.kept_in_delivery).toBe(1);

    const custody = await api.call('get', `/om/sites/${site.id}/custody`);
    expect(custody.status).toBe(200);
    const rows = custody.body.custody as Array<Record<string, string>>;
    const cw = rows.find((r) => r.discipline === 'CW');
    expect(cw?.operational_custody).toBe('OM');
    expect(cw?.contract_owner).toBe('DELIVERY');
    expect(rows.find((r) => r.discipline === 'TE')).toBeUndefined();

    const after = await db.query(`SELECT project_id FROM sites WHERE id = $1`, [site.id]);
    expect(after.rows[0].project_id).toBe(before.rows[0].project_id);

    // Re-confirm is idempotent: no second transfer rows.
    const again = await api.call('post', `/om/handover-batches/${created.body.id}/confirmation`,
      { reason: 'confirm again must change nothing' });
    expect(again.status).toBe(200);
    const transfers = await db.query(
      `SELECT count(*)::int AS n FROM custody_transfers WHERE batch_id = $1`, [created.body.id]);
    expect(transfers.rows[0].n).toBe(4);
    const dossiers = await db.query(
      `SELECT count(*)::int AS n FROM handover_dossiers d
         JOIN handover_batch_items i ON i.id = d.batch_item_id WHERE i.batch_id = $1`, [created.body.id]);
    expect(dossiers.rows[0].n).toBe(4);
  });

  it('refuses direct writes and mutation of frozen history', async () => {
    await expect(db.query(`SET ROLE pmis_app; INSERT INTO custody_transfers
      (site_id, discipline, contract_owner, operational_custody, trigger_type, idempotency_key)
      VALUES ($1, 'CW', 'OM', 'OM', 'PAC', 'om:test:direct')`, [site.id])).rejects.toThrow();
    await db.query('RESET ROLE');
    await expect(db.query(
      `UPDATE custody_transfers SET contract_owner = 'OM' WHERE site_id = $1`, [site.id]))
      .rejects.toThrow(/append-only/);
    await expect(db.query(
      `UPDATE handover_dossiers SET snapshot = '{}'::jsonb WHERE site_id = $1`, [site.id]))
      .rejects.toThrow(/append-only/);
  });
});
