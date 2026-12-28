import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  batchOutcome, custodyMoves, dlpThresholdsCrossed, isFrozenLink, OM_HANDOVER_AI,
  readinessScore, scopeMatches,
} from '../src/om/handover.rules';
import { PASSWORD, loggedIn, makeAdmin, startApp, superDb } from './helpers';

/**
 * O&M/ALM PR3 (migration 999722): PAC/DLP/FAC batch handover. Independent per-item
 * ACCEPT/ACCEPT_WITH_SNAGS/REJECT with a mandatory reason, frozen dossier, atomic
 * custody for accepted items only, DLP alerts 60/30/7, readiness/Go-No-Go/hypercare.
 * Negative cases: reject 1 of 5 (partial, custody for 4), CW item in a TE batch,
 * decision without a reason, finalize before Go/No-Go, legacy unsigned backfill.
 */
const sql = readFileSync(resolve(__dirname, '../../../db/sql/999722_om_pac_dlp_fac_handover.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../prisma/migrations/999722_om_pac_dlp_fac_handover/migration.sql'), 'utf8');

describe('om handover migration text (999722)', () => {
  it('the Prisma copy is byte-identical to the db/sql mirror', () => {
    expect(mirror).toBe(sql);
  });
  it('drops no trigger, forces RLS and grants no table right to the app roles', () => {
    expect(sql).not.toMatch(/DROP\s+TRIGGER/i);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).not.toMatch(/GRANT[^;]*ON public\.(handover_\w+|custody_transfers) TO (pmis_app|sham_app)/);
  });
  it('carries the closed vocabularies and the append-only custody ledger', () => {
    for (const v of ['PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL', 'ACCEPT_WITH_SNAGS',
      'LEGACY_UNVERIFIED', 'PARTIAL_HANDOVER', 'custody_transfers', 'dlp_expiring',
      'pac_issued', 'fac_issued']) {
      expect(sql).toContain(v);
    }
    // The four handover/custody tables are created once by 999721 (#4466);
    // 999722 only expands them and refuses to run before 999721.
    for (const t of ['handover_batches', 'handover_batch_items', 'handover_dossiers', 'custody_transfers']) {
      expect(sql).not.toMatch(new RegExp(`CREATE TABLE[^;]*public\\.${t}\\b`));
    }
    expect(sql).toContain('999722 requires the 999721 (#4466) handover/custody tables');
    expect(sql).not.toMatch(/CREATE TABLE IF NOT EXISTS public\.handover_readiness/);
    expect(sql).not.toContain('om.batch_handover');
    expect(sql).toContain('VALIDATE CONSTRAINT');
    expect(sql).toContain("status IN ('OPEN', 'DECIDED', 'CLOSED', 'CANCELLED'");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.handover_dlp_alerts/);
  });
});

describe('om handover dedup + items 15/16/17/33 text (999722)', () => {
  it('defines no om.core door (single owner #4466 / 999721)', () => {
    expect(sql).not.toContain('admin_save_om_core');
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION public.om_handover_batch_create');
    expect(sql).not.toContain('CREATE OR REPLACE VIEW public.om_custody_current');
  });
  it('one handover door and one settings key only', () => {
    expect(sql).not.toContain('admin_save_batch_handover');
    expect(sql).not.toContain('handover_batch_create_batch');
    const openapi = readFileSync(resolve(__dirname, '../../../contracts/openapi.yaml'), 'utf8');
    const ids = [...openapi.matchAll(/^\s+operationId: (\S+)$/gm)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['listOmHandoverBatches', 'createOmHandoverBatch', 'getOmHandoverBatch',
      'addOmHandoverItems', 'decideOmHandoverItem', 'freezeOmHandoverDossier',
      'saveOmHandoverReadiness', 'finalizeOmHandoverBatch']) {
      expect(ids.filter((x) => x === id)).toHaveLength(1);
    }
  });
  it('links readiness, asset and BIM inside the dossier, with the asset state machine', () => {
    for (const v of ['readiness_record_id', "register_key = 'readiness_handover'",
      'asset_lifecycle_id', 'BIM_IFC', '49534f2d31303330332d3231',
      'asset_lifecycle_state_guard', 'handover_dossier_bim_guard',
      // Wired through the doors, not only declared as columns:
      "nullif(p_payload ->> 'readiness_record_id', '')::uuid",
      "nullif(item ->> 'asset_lifecycle_id', '')::uuid",
      'b.readiness_record_id', 'open custody']) {
      expect(sql).toContain(v);
    }
  });
});

describe('om handover rules', () => {
  const item = (decision: 'PENDING' | 'ACCEPT' | 'ACCEPT_WITH_SNAGS' | 'REJECT') =>
    ({ decision, scope: 'CW' as const });
  it('rejecting 1 of 5 is a partial handover and custody moves for the other 4', () => {
    const items = [item('ACCEPT'), item('ACCEPT'), item('ACCEPT_WITH_SNAGS'), item('ACCEPT'), item('REJECT')];
    expect(batchOutcome(items)).toBe('PARTIAL_HANDOVER');
    expect(items.filter(custodyMoves)).toHaveLength(4);
    expect(batchOutcome([item('ACCEPT'), item('PENDING')])).toBeNull();
    expect(batchOutcome([item('REJECT')])).toBe('NO_HANDOVER');
  });
  it('CW and TE never mix in one batch', () => {
    expect(scopeMatches('CW', 'TE')).toBe(false);
    expect(scopeMatches('TE', 'CW')).toBe(false);
    expect(scopeMatches('CW', 'CW')).toBe(true);
  });
  it('DLP thresholds cross at 60/30/7 and readiness ignores NA', () => {
    expect(dlpThresholdsCrossed(61)).toEqual([]);
    expect(dlpThresholdsCrossed(60)).toEqual([60]);
    expect(dlpThresholdsCrossed(7)).toEqual([60, 30, 7]);
    expect(dlpThresholdsCrossed(-1)).toEqual([]);
    expect(readinessScore([{ state: 'PASS' }, { state: 'FAIL' }, { state: 'NA' }])).toBe(50);
  });
  it('a frozen link needs label, url and a lowercase SHA-256; AI cannot execute', () => {
    expect(isFrozenLink({ label: 'PAC', url: '/docs/1', sha256: 'a'.repeat(64) })).toBe(true);
    expect(isFrozenLink({ label: 'PAC', url: '/docs/1', sha256: 'A'.repeat(64) })).toBe(false);
    expect(OM_HANDOVER_AI.can_execute).toBe(false);
  });
});

let app: NestExpressApplication;
let db: PgClient;
let site: { id: string; project_id: string };
let readinessId: string;
const stamp = Date.now().toString(36);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const r = await db.query(
    `SELECT id, project_id FROM sites WHERE project_id IS NOT NULL ORDER BY site_code LIMIT 1`);
  site = r.rows[0];
  expect(site?.id).toBeTruthy();
  const region = (await db.query(`SELECT region_id FROM sites WHERE id = $1`, [site.id])).rows[0];
  readinessId = (await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, is_current, version_no, data, approved_at)
     VALUES (gen_random_uuid(), 'readiness_handover', $1, $2, 'approved', true, 1, '{}'::jsonb, now())
     RETURNING id`, [site.id, region.region_id])).rows[0].id;
});
afterAll(async () => {
  const admin = await makeAdmin(db);
  const api = await loggedIn(app, admin);
  await api.stepUp(PASSWORD);
  const cur = await api.call('get', '/settings/om-handover');
  if (cur.body.enabled) {
    await api.call('put', '/settings/om-handover', {
      reason: 'om handover test cleanup', enabled: false,
      dlp_alert_days: cur.body.dlp_alert_days, dlp_months: cur.body.dlp_months, hypercare_days: cur.body.hypercare_days, readiness_threshold: cur.body.readiness_threshold,
      require_go_no_go: cur.body.require_go_no_go, require_dossier: cur.body.require_dossier,
    }, { 'if-match': `"${cur.body.version}"` });
  }
  await db.end();
});

describe('om handover doors (999722)', () => {
  it('is off by default, then enables for the flow', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    await api.stepUp(PASSWORD);
    const view = await api.call('get', '/om/handover');
    expect(view.status).toBe(200);
    const cur = await api.call('get', '/settings/om-handover');
    const put = await api.call('put', '/settings/om-handover', {
      reason: 'om handover test enable', enabled: true, dlp_alert_days: [60, 30, 7], dlp_months: 12,
      hypercare_days: 30, readiness_threshold: 80, require_go_no_go: true, require_dossier: true,
    }, { 'if-match': `"${cur.body.version}"` });
    expect(put.status).toBe(200);
    expect(put.body.enabled).toBe(true);
  });

  it('PAC batch: reject 1 of 5, custody for 4, DLP starts, hypercare opens', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const created = await api.call('post', '/om/handover/batches', {
      site_id: site.id, code: `PAC-${stamp}`, title: 'PAC CW handover',
      trigger_type: 'PAC', scope: 'CW', contract_owner: 'Delivery Co',
      operational_custodian: 'OM Team', dlp_months: 12, readiness_record_id: readinessId,
    });
    expect(created.status).toBe(201);
    const batch = created.body;
    expect(batch.project_id).toBe(site.project_id);
    expect(batch.verification_status).toBe('VERIFIED');

    // CW batch refuses a TE item (independent partial handovers).
    const mixed = await api.call('post', `/om/handover/batches/${batch.id}/items`, {
      items: [{ entity_type: 'ASSET', entity_id: 'te-1', entity_ref: 'TE-1', name: 'Radio', scope: 'TE' }],
    });
    expect(mixed.status).toBeGreaterThanOrEqual(400);

    const added = await api.call('post', `/om/handover/batches/${batch.id}/items`, {
      items: [1, 2, 3, 4, 5].map((n) => ({
        entity_type: 'ASSET', entity_id: `cw-${stamp}-${n}`, entity_ref: `CW-${n}`,
        name: `Tower section ${n}`, scope: 'CW',
      })),
    });
    expect(added.status).toBe(200);
    const items = added.body.items;
    expect(items).toHaveLength(5);

    // A decision without a reason is refused.
    const noReason = await api.call('post', `/om/handover/items/${items[0].id}/decide`,
      { decision: 'ACCEPT', reason: '' });
    expect(noReason.status).toBeGreaterThanOrEqual(400);
    // ACCEPT_WITH_SNAGS without snag refs is refused.
    const noSnags = await api.call('post', `/om/handover/items/${items[2].id}/decide`,
      { decision: 'ACCEPT_WITH_SNAGS', reason: 'minor paint damage', snag_refs: [] });
    expect(noSnags.status).toBeGreaterThanOrEqual(400);

    for (const [idx, decision] of [[0, 'ACCEPT'], [1, 'ACCEPT'], [3, 'ACCEPT'], [4, 'REJECT']] as const) {
      const r = await api.call('post', `/om/handover/items/${items[idx].id}/decide`,
        { decision, reason: decision === 'REJECT' ? 'foundation crack, rework required' : 'inspected and accepted' });
      expect(r.status).toBe(200);
    }
    const snagged = await api.call('post', `/om/handover/items/${items[2].id}/decide`,
      { decision: 'ACCEPT_WITH_SNAGS', reason: 'accepted with paint snag', snag_refs: ['SNAG-1'] });
    expect(snagged.status).toBe(200);

    // Finalize before dossier + Go/No-Go is refused.
    const early = await api.call('post', `/om/handover/batches/${batch.id}/finalize`,
      { reason: 'trying too early' });
    expect(early.status).toBeGreaterThanOrEqual(400);

    const readiness = await api.call('post', `/om/handover/batches/${batch.id}/readiness`, {
      kind: 'OPERATIONAL_READINESS',
      checklist: [{ key: 'power', state: 'PASS' }, { key: 'alarms', state: 'PASS' }, { key: 'spares', state: 'NA' }],
    });
    expect(readiness.status).toBe(200);
    expect(Number(readiness.body.score_pct)).toBe(100);
    const go = await api.call('post', `/om/handover/batches/${batch.id}/readiness`,
      { kind: 'GO_NO_GO', decision: 'GO', reason: 'readiness complete' });
    expect(go.status).toBe(200);

    const dossier = await api.call('post', `/om/handover/batches/${batch.id}/dossier`, {
      manifest: [{ label: 'PAC certificate', url: '/docs/pac.pdf', sha256: 'b'.repeat(64) }],
      signed_by: 'Customer Rep',
    });
    expect(dossier.status).toBe(200);
    expect(dossier.body.version).toBe(1);
    expect(dossier.body.dossier_hash).toMatch(/^[0-9a-f]{64}$/);

    const fin = await api.call('post', `/om/handover/batches/${batch.id}/finalize`,
      { reason: 'PAC issued, DLP starts' });
    expect(fin.status).toBe(200);
    expect(fin.body.status).toBe('DECIDED');
    expect(fin.body.outcome).toBe('PARTIAL_HANDOVER');
    expect(fin.body.pac_date).toBeTruthy();
    expect(fin.body.dlp_end > fin.body.dlp_start).toBe(true);
    expect(fin.body.custody_transfers).toHaveLength(4);
    expect(fin.body.custody_transfers.every(
      (c: { custody_kind: string }) => c.custody_kind === 'OPERATIONAL')).toBe(true);
    const rejected = fin.body.items.find((i: { decision: string }) => i.decision === 'REJECT');
    expect(rejected.custody_status).toBe('RETAINED');
    expect(fin.body.readiness.some(
      (r: { kind: string; status: string }) => r.kind === 'HYPERCARE' && r.status === 'ACTIVE')).toBe(true);

    // A repeat finalize creates nothing twice.
    const again = await api.call('post', `/om/handover/batches/${batch.id}/finalize`,
      { reason: 'repeat finalize' });
    expect(again.status).toBeGreaterThanOrEqual(400);
    const rows = await db.query(
      `SELECT count(*)::int AS n FROM custody_transfers WHERE batch_id = $1`, [batch.id]);
    expect(rows.rows[0].n).toBe(4);
  });

  it('legacy backfill stays LEGACY_UNVERIFIED until a signed dossier', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const created = await api.call('post', '/om/handover/batches', {
      site_id: site.id, code: `LEG-${stamp}`, title: 'Legacy TE backfill',
      trigger_type: 'LEGACY_HOTO_BACKFILL', scope: 'TE', contract_owner: 'Delivery Co',
      operational_custodian: 'OM Team', dlp_months: 0, readiness_record_id: readinessId,
    });
    expect(created.status).toBe(201);
    expect(created.body.verification_status).toBe('LEGACY_UNVERIFIED');
    const batch = created.body;
    const added = await api.call('post', `/om/handover/batches/${batch.id}/items`, {
      items: [{ entity_type: 'ASSET', entity_id: `leg-${stamp}`, entity_ref: 'LEG-1', name: 'Legacy radio', scope: 'TE' }],
    });
    const item = added.body.items[0];
    // Legacy acceptance without sign-off/dossier is refused (safe legacy).
    const noSignoff = await api.call('post', `/om/handover/items/${item.id}/decide`,
      { decision: 'ACCEPT', reason: 'legacy asset verified on site' });
    expect(noSignoff.status).toBeGreaterThanOrEqual(400);
    await api.call('post', `/om/handover/batches/${batch.id}/dossier`, {
      manifest: [{ label: 'Legacy list', url: '/docs/legacy.pdf', sha256: 'c'.repeat(64) }],
    });
    const decided = await api.call('post', `/om/handover/items/${item.id}/decide`,
      { decision: 'ACCEPT', reason: 'legacy asset verified on site',
        om_signoff: { name: 'OM Lead', date: '2026-12-26' } });
    expect(decided.status).toBe(200);
    const unsigned = await api.call('post', `/om/handover/batches/${batch.id}/finalize`,
      { reason: 'unsigned legacy finalize' });
    expect(unsigned.status).toBeGreaterThanOrEqual(400);
    await api.call('post', `/om/handover/batches/${batch.id}/dossier`, {
      manifest: [{ label: 'Signed legacy list', url: '/docs/legacy-signed.pdf', sha256: 'd'.repeat(64) }],
      signed_by: 'Customer Rep',
    });
    const fin = await api.call('post', `/om/handover/batches/${batch.id}/finalize`,
      { reason: 'signed legacy backfill' });
    expect(fin.status).toBe(200);
    expect(fin.body.verification_status).toBe('VERIFIED');
    expect(fin.body.status).toBe('CLOSED');
  });

  it('item 33 readiness link, BIM/IFC dossier and asset state machine', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const siteRow = (await db.query(
      `SELECT region_id FROM sites WHERE id = $1`, [site.id])).rows[0];
    const readiness = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, is_current, version_no, data, approved_at)
       VALUES (gen_random_uuid(), 'readiness_handover', $1, $2, 'approved', true, 1, '{}'::jsonb, now())
       RETURNING id`, [site.id, siteRow.region_id])).rows[0];
    // A non-readiness register record is refused as the link.
    const wrong = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, is_current, version_no, data)
       VALUES (gen_random_uuid(), 'as_built', $1, $2, 'entry', true, 1, '{}'::jsonb) RETURNING id`,
      [site.id, siteRow.region_id])).rows[0];
    const badLink = await api.call('post', '/om/handover/batches', {
      site_id: site.id, code: `BAD-${stamp}`, title: 'Wrong readiness link',
      trigger_type: 'HOTO', scope: 'CW', contract_owner: 'Delivery Co',
      operational_custodian: 'OM Team', readiness_record_id: wrong.id,
    });
    expect(badLink.status).toBeGreaterThanOrEqual(400);

    const created = await api.call('post', '/om/handover/batches', {
      site_id: site.id, code: `BIM-${stamp}`, title: 'BIM handover',
      trigger_type: 'HOTO', scope: 'CW', contract_owner: 'Delivery Co',
      operational_custodian: 'OM Team', readiness_record_id: readiness.id,
    });
    expect(created.status).toBe(201);
    expect(created.body.readiness_record_id).toBe(readiness.id);
    const batch = created.body;

    const user = (await db.query(`SELECT id FROM users ORDER BY created_at LIMIT 1`)).rows[0];
    const asset = (await db.query(
      `INSERT INTO asset_lifecycle (code, asset_ref, title_en, status, created_by, updated_by)
       VALUES ($1, $2, 'BIM asset', 'planned', $3, $3) RETURNING id`,
      [`BIM-${stamp}`, `bim-${stamp}`, user.id])).rows[0];
    // Illegal jump planned -> disposed is refused by the state machine.
    await expect(db.query(
      `UPDATE asset_lifecycle SET status = 'disposed' WHERE id = $1`, [asset.id]))
      .rejects.toThrow(/illegal asset lifecycle transition/);
    await db.query(`UPDATE asset_lifecycle SET status = 'in_service' WHERE id = $1`, [asset.id]);

    const added = await api.call('post', `/om/handover/batches/${batch.id}/items`, {
      items: [{ entity_type: 'ASSET', entity_id: `bim-${stamp}`, entity_ref: 'BIM-1',
        name: 'BIM asset', scope: 'CW', asset_lifecycle_id: asset.id }],
    });
    expect(added.status).toBe(200);
    expect(added.body.items[0].asset_lifecycle_id).toBe(asset.id);
    // Retirement is refused while the handover item is still pending.
    await expect(db.query(
      `UPDATE asset_lifecycle SET status = 'retired' WHERE id = $1`, [asset.id]))
      .rejects.toThrow(/pending handover item or open custody/);

    const bim = {
      label: 'Tower BIM model', url: '/docs/tower.ifc', sha256: 'e'.repeat(64),
      kind: 'BIM_IFC', version: 'v3', header_hex: '49534f2d31303330332d3231',
    };
    // Unsigned BIM entry is refused; a bad IFC header is refused.
    const unsignedBim = await api.call('post', `/om/handover/batches/${batch.id}/dossier`,
      { manifest: [bim] });
    expect(unsignedBim.status).toBeGreaterThanOrEqual(400);
    const badHeader = await api.call('post', `/om/handover/batches/${batch.id}/dossier`,
      { manifest: [{ ...bim, header_hex: '255044462d312e37' }], signed_by: 'Customer Rep' });
    expect(badHeader.status).toBeGreaterThanOrEqual(400);
    // Server-side BIM upload: bytes are sniffed and hashed by the server;
    // a wrong client hash is refused.
    const ifc = Buffer.from('ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'IFC4\'));\nENDSEC;');
    const badHash = await api.call('post', `/om/handover/batches/${batch.id}/dossier`, {
      manifest: [{ label: 'Tower BIM model', url: '/docs/tower.ifc', kind: 'BIM_IFC',
        version: 'v3', sha256: 'f'.repeat(64), content_base64: ifc.toString('base64') }],
      signed_by: 'Customer Rep' });
    expect(badHash.status).toBeGreaterThanOrEqual(400);
    const dossier = await api.call('post', `/om/handover/batches/${batch.id}/dossier`, {
      manifest: [{ label: 'Tower BIM model', url: '/docs/tower.ifc', kind: 'BIM_IFC',
        version: 'v3', content_base64: ifc.toString('base64') }],
      signed_by: 'Customer Rep' });
    expect(dossier.status).toBe(200);
    expect(dossier.body.readiness_record_id).toBe(readiness.id);
    expect(dossier.body.manifest[0]).toMatchObject(
      { kind: 'BIM_IFC', version: 'v3', signed_by: 'Customer Rep' });
    expect(dossier.body.manifest[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(dossier.body.manifest[0].header_hex).toMatch(/^49534f2d31303330332d3231/);

    // After rejection the custody is settled and retirement is legal.
    const item = added.body.items[0];
    await api.call('post', `/om/handover/items/${item.id}/decide`,
      { decision: 'REJECT', reason: 'asset stays with delivery' });
    await db.query(`UPDATE asset_lifecycle SET status = 'retired' WHERE id = $1`, [asset.id]);
    await db.query(`UPDATE asset_lifecycle SET status = 'disposed' WHERE id = $1`, [asset.id]);
    await expect(db.query(
      `UPDATE asset_lifecycle SET status = 'in_service' WHERE id = $1`, [asset.id]))
      .rejects.toThrow(/illegal asset lifecycle transition/);
  });

  it('refuses a direct write by the app role', async () => {
    await expect(db.query(`SET ROLE pmis_app; INSERT INTO handover_batches
      (project_id, site_id, code, title, trigger_type, scope, contract_owner, operational_custodian)
      VALUES ($1, $2, 'X', 'X', 'PAC', 'CW', 'A', 'B')`, [site.project_id, site.id])).rejects.toThrow();
    await db.query('RESET ROLE');
  });

describe('AUTO-11 migration text (12842)', () => {
  it('mirror identical, templates/assets/readiness doors present, settings OFF', () => {
    const sql12842 = readFileSync(resolve(__dirname, '../../../db/sql/12842_handover_assets.sql'), 'utf8');
    const mirror12842 = readFileSync(
      resolve(__dirname, '../prisma/migrations/12842_handover_assets/migration.sql'), 'utf8');
    expect(mirror12842).toBe(sql12842);
    expect(sql12842).toContain('om_pm_templates');
    expect(sql12842).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql12842).toContain('handover_assets_apply');
    expect(sql12842).toContain('acceptance_readiness_apply');
    expect(sql12842).toContain("'create_assets', coalesce((v ->> 'create_assets')::boolean, false)");
    expect(sql12842).not.toContain('pg_get_functiondef');
    expect(sql12842).not.toContain('pmis_definer');
  });
  it('AUTO-11 tail 12892: asset_type from item_type, readiness current', () => {
    const sql = readFileSync(resolve(__dirname, '../../../db/sql/12892_handover_assets_tail.sql'), 'utf8');
    const mirror = readFileSync(
      resolve(__dirname, '../prisma/migrations/12892_handover_assets_tail/migration.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).toContain('btrim(i.item_type)');
    expect(sql).toContain('false, true, \'entry\'');
    expect(sql).not.toContain('pg_get_functiondef');
    expect(sql).not.toContain('pmis_definer');
  });
});
