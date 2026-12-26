import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasForbiddenLabelField, printableLabel, scanTarget, thermalWidthMm } from '../src/qr/qr-labels.rules';
import { PASSWORD, loggedIn, makeAdmin, makeUser, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/**
 * QR labels (Master item 178, migration 999685): opaque token, rotate/revoke, scan log,
 * audit and Outbox over sites, warehouse lots/serials, tools_equipment, vehicles and the
 * as_built/deliverables registers. Off by default; the token grants nothing.
 */
const sql = readFileSync(resolve(__dirname, '../../../db/sql/999685_qr_labels.sql'), 'utf8');
const mirror = readFileSync(resolve(__dirname, '../prisma/migrations/999685_qr_labels/migration.sql'), 'utf8');

describe('qr labels migration text (999685)', () => {
  it('the Prisma copy is byte-identical to the db/sql mirror', () => {
    expect(mirror).toBe(sql);
  });
  it('drops no trigger and grants no table right to the app roles', () => {
    expect(sql).not.toMatch(/DROP\s+TRIGGER/i);
    expect(sql).not.toMatch(/GRANT[^;]*ON public\.qr_(labels|scan_log) TO (pmis_app|sham_app)/);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/qr_labels_one_active/);
  });
  it('never selects a price or sensitive field for a label', () => {
    expect(sql).not.toMatch(/unit_price|price|currency|salary|iban/i);
  });
});

describe('share/QR hardening migration text (999688)', () => {
  const hardening = readFileSync(
    resolve(__dirname, '../../../db/sql/999688_share_qr_hardening.sql'), 'utf8');
  const hardeningMirror = readFileSync(
    resolve(__dirname, '../prisma/migrations/999688_share_qr_hardening/migration.sql'), 'utf8');
  it('the Prisma copy is byte-identical to the db/sql mirror', () => {
    expect(hardeningMirror).toBe(hardening);
  });
  it('rate limit keeps a composite link+IP window and a whole-link window', () => {
    expect(hardening).toMatch(/'v', 2, 'link', link_arr, 'ips', ips/);
    expect(hardening).toMatch(/hits_ip >= r\.rate_limit_per_min OR hits_link >= total_limit/);
    expect(hardening).not.toMatch(/rate_state = jsonb_build_object\(coalesce\(p_ip_hash/);
  });
  it('QR party identity is proven by portal_member_gate, with no edit substitute', () => {
    expect(hardening).toMatch(/portal_member_gate\(a, assigned\)/);
    expect(hardening).toMatch(/portal_member_of\(a\)/);
    expect(hardening).not.toMatch(/qr_actor_can\(p_info - 'assigned_party_id', 'edit'\)/);
    expect(hardening).not.toMatch(/DROP\s+TRIGGER/i);
    expect(hardening).not.toMatch(/GRANT[^;]*TO (pmis_app|sham_app)/);
  });
});

describe('qr label rules', () => {
  it('reads a scanned address or a bare token, nothing else', () => {
    const token = 'a'.repeat(64);
    expect(scanTarget(`https://example.test/qr/${token}`)).toEqual({ token });
    expect(scanTarget(token)).toEqual({ token });
    expect(scanTarget('/sites/123')).toBeNull();
    expect(scanTarget('short')).toBeNull();
  });
  it('strips forbidden fields and the name when include_name is off', () => {
    const l = printableLabel({
      id: 'x', entity_type: 'site', entity_id: 'y', code: 'S1', name: 'Secret Site',
      include_name: false, price: 10, scan_path: '/qr/t', target_path: '/sites/y',
    }) as unknown as Record<string, unknown>;
    expect(l.name).toBeNull();
    expect('price' in l).toBe(false);
    expect(hasForbiddenLabelField({ price: 1 })).toBe(true);
    expect(hasForbiddenLabelField({ code: 'S1' })).toBe(false);
  });
  it('knows the thermal widths', () => {
    expect(thermalWidthMm('thermal_58')).toBe(58);
    expect(thermalWidthMm('thermal_80')).toBe(80);
    expect(thermalWidthMm('pdf')).toBeNull();
  });
});

let app: NestExpressApplication;
let db: PgClient;
let site: { id: string; site_code: string; name: string; project_id: string };
let labelId = '';
let token = '';

const tokenOf = (scanPath: string) => scanPath.replace('/qr/', '');

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const r = await db.query(
    `SELECT id, site_code, name, project_id FROM sites WHERE project_id IS NOT NULL ORDER BY site_code LIMIT 1`);
  site = r.rows[0];
  expect(site?.id).toBeTruthy();
});
afterAll(async () => {
  // Leave the switch as found (off by default) for the parallel suites.
  const admin = await makeAdmin(db);
  const api = await loggedIn(app, admin);
  await api.stepUp(PASSWORD);
  const cur = await api.call('get', '/settings/qr-labels');
  if (cur.body.enabled) {
    await api.call('put', '/settings/qr-labels', {
      reason: 'qr labels test cleanup', enabled: false, entities: cur.body.entities,
      label_size: cur.body.label_size, include_name: cur.body.include_name,
      allow_offline_scan_cache: cur.body.allow_offline_scan_cache,
    }, { 'if-match': `"${cur.body.version}"` });
  }
  await db.end();
});

describe('qr labels doors (999685)', () => {
  it('is off by default and refuses to ensure a label', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const view = await api.call('get', '/qr-labels');
    expect(view.status).toBe(200);
    if (!view.body.enabled) {
      const res = await api.call('post', '/qr-labels/ensure', { entity_type: 'site', entity_id: site.id });
      expect(res.status).toBe(403);
    }
  });

  it('enables, ensures once (duplicate creates nothing) and resolves for the project', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    await api.stepUp(PASSWORD);
    const cur = await api.call('get', '/settings/qr-labels');
    const put = await api.call('put', '/settings/qr-labels', {
      reason: 'qr labels test enable', enabled: true,
      entities: ['site', 'warehouse_lot', 'warehouse_serial', 'tools_equipment', 'vehicle', 'as_built', 'deliverables'],
      label_size: 'thermal_80', include_name: true, allow_offline_scan_cache: false,
    }, { 'if-match': `"${cur.body.version}"` });
    expect(put.status).toBe(200);

    const one = await api.call('post', '/qr-labels/ensure', { entity_type: 'site', entity_id: site.id });
    expect(one.status).toBe(200);
    expect(one.body.code).toBe(site.site_code);
    expect(one.body.scan_path).toMatch(/^\/qr\/[0-9a-f]{64}$/);
    expect(JSON.stringify(one.body)).not.toMatch(/price/i);
    labelId = one.body.id;
    token = tokenOf(one.body.scan_path);

    const dup = await api.call('post', '/qr-labels/ensure', { entity_type: 'site', entity_id: site.id });
    expect(dup.status).toBe(200);
    expect(dup.body.id).toBe(labelId);
    expect(dup.body.created).toBe(false);
    const rows = await db.query(
      `SELECT count(*)::int AS n FROM qr_labels WHERE entity_type = 'site' AND entity_id = $1 AND status = 'active'`, [site.id]);
    expect(rows.rows[0].n).toBe(1);

    const ok = await api.call('post', '/qr-labels/resolve', { token, project_id: site.project_id, source: 'mobile' });
    expect(ok.status).toBe(200);
    expect(ok.body.target_path).toBe(`/sites/${site.id}`);
    expect(ok.body.scan_path).toBeNull();
  });

  it('refuses another project, an outsider and an unknown token, revealing no name', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const other = await db.query(`SELECT id FROM projects WHERE id <> $1 LIMIT 1`, [site.project_id]);
    if (other.rows[0]) {
      const wrong = await api.call('post', '/qr-labels/resolve', { token, project_id: other.rows[0].id });
      expect(wrong.status).toBe(403);
      expect(JSON.stringify(wrong.body)).not.toContain(site.name);
    }
    const outsider = await actor(app, db, { grants: [['sites', 'view']], regions: null, modules: null });
    const denied = await outsider.api.call('post', '/qr-labels/resolve', { token, project_id: site.project_id });
    expect(denied.status).toBe(403);
    expect(JSON.stringify(denied.body)).not.toContain(site.name);

    const unknown = await api.call('post', '/qr-labels/resolve', { token: 'b'.repeat(64), project_id: site.project_id });
    expect(unknown.status).toBe(403);
    const log = await db.query(
      `SELECT result, count(*)::int AS n FROM qr_scan_log WHERE label_id = $1 GROUP BY result`, [labelId]);
    expect(log.rows.find((r: { result: string }) => r.result === 'allowed')?.n).toBeGreaterThan(0);
    expect(log.rows.find((r: { result: string }) => r.result === 'denied')?.n).toBeGreaterThan(0);
  });

  it('prints a batch, rotates (old token dies at once) and revokes', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const batch = await api.call('post', '/qr-labels/print-batch', {
      items: [{ entity_type: 'site', entity_id: site.id }], format: 'thermal_80',
    });
    expect(batch.status).toBe(200);
    expect(batch.body.items).toHaveLength(1);

    const rotated = await api.call('post', `/qr-labels/${labelId}/rotate`, { reason: 'label damaged in the field' });
    expect(rotated.status).toBe(200);
    const newToken = tokenOf(rotated.body.scan_path);
    expect(newToken).not.toBe(token);
    expect((await api.call('post', '/qr-labels/resolve', { token, project_id: site.project_id })).status).toBe(403);
    expect((await api.call('post', '/qr-labels/resolve', { token: newToken, project_id: site.project_id })).status).toBe(200);
    token = newToken;

    const scans = await api.call('get', `/qr-labels/${labelId}/scans`);
    expect(scans.status).toBe(200);
    expect(scans.body.items.length).toBeGreaterThan(0);

    const revoked = await api.call('post', `/qr-labels/${labelId}/revoke`, { reason: 'site handed over, label retired' });
    expect(revoked.status).toBe(200);
    expect(revoked.body.status).toBe('revoked');
    expect((await api.call('post', '/qr-labels/resolve', { token, project_id: site.project_id })).status).toBe(403);
  });

  it('refuses a direct write by the app role and audits every step', async () => {
    await expect(db.query(`SET ROLE pmis_app; INSERT INTO qr_labels (entity_type, entity_id, token)
      VALUES ('site', $1, $2)`, [site.id, 'c'.repeat(64)])).rejects.toThrow();
    await db.query('RESET ROLE');
    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'qr_label' AND entity_id = $1`, [labelId]);
    const actions = audit.rows.map((r: { action: string }) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['qr_label_rotated', 'qr_label_revoked', 'qr_scan_allowed', 'qr_scan_denied']));
  });

  it('party-assigned record: the assigned party resolves, another/suspended party does not (999688)', async () => {
    // A current tools_equipment record assigned to an external party (seed).
    const rec = await db.query(
      `SELECT rr.entity_id, rr.external_party_id, s.project_id
         FROM register_records rr LEFT JOIN sites s ON s.id = rr.site_id
        WHERE rr.is_current AND rr.state <> 'voided' AND rr.register_key = 'tools_equipment'
          AND rr.external_party_id IS NOT NULL
        ORDER BY rr.version_no DESC LIMIT 1`);
    if (!rec.rows[0]) return; // no assigned record in this seed; text tests above still pin the gate
    const { entity_id: entityId, external_party_id: partyId, project_id: projectId } = rec.rows[0];

    const admin = await loggedIn(app, await makeAdmin(db));
    const ensured = await admin.call('post', '/qr-labels/ensure',
      { entity_type: 'tools_equipment', entity_id: entityId });
    expect(ensured.status).toBe(200);
    const partyToken = tokenOf(ensured.body.scan_path);
    const partyLabelId = ensured.body.id;

    const portalWas = (await db.query(
      `SELECT value FROM settings WHERE key = 'contractors_portal'`)).rows[0]?.value;
    await db.query(
      `UPDATE settings SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{enabled}', 'true')
        WHERE key = 'contractors_portal'`);
    try {
      // Positive: an active portal member of the assigned party resolves it,
      // with no module edit right and no project membership.
      const member = await makeUser(db, { assigned: false });
      await db.query("UPDATE users SET status = 'active' WHERE id = $1", [member.id]);
      await db.query(
        `INSERT INTO external_portal_members (user_id, party_id, role, status)
         VALUES ($1, $2, 'member', 'active')
         ON CONFLICT (user_id) DO UPDATE SET party_id = EXCLUDED.party_id, status = 'active'`,
        [member.id, partyId]);
      const memberApi = await loggedIn(app, member);
      const ok = await memberApi.call('post', '/qr-labels/resolve',
        { token: partyToken, project_id: projectId, source: 'mobile' });
      expect(ok.status).toBe(200);
      expect(ok.body.scan_path).toBeNull();

      // Party membership alone never grants an edit action.
      const rotate = await memberApi.call('post', `/qr-labels/${partyLabelId}/rotate`,
        { reason: 'party member must not rotate' });
      expect(rotate.status).toBe(403);

      // Negative: the same account suspended in the portal is refused.
      await db.query(
        "UPDATE external_portal_members SET status = 'suspended' WHERE user_id = $1", [member.id]);
      expect((await memberApi.call('post', '/qr-labels/resolve',
        { token: partyToken, project_id: projectId })).status).toBe(403);
      await db.query(
        "UPDATE external_portal_members SET status = 'active' WHERE user_id = $1", [member.id]);

      // Negative: an active member of a DIFFERENT party is refused.
      const otherParty = await db.query(
        'SELECT id FROM external_parties WHERE id <> $1 AND is_active LIMIT 1', [partyId]);
      if (otherParty.rows[0]) {
        const outsider = await makeUser(db, { assigned: false });
        await db.query("UPDATE users SET status = 'active' WHERE id = $1", [outsider.id]);
        await db.query(
          `INSERT INTO external_portal_members (user_id, party_id, role, status)
           VALUES ($1, $2, 'member', 'active')
           ON CONFLICT (user_id) DO UPDATE SET party_id = EXCLUDED.party_id, status = 'active'`,
          [outsider.id, otherParty.rows[0].id]);
        const outsiderApi = await loggedIn(app, outsider);
        const denied = await outsiderApi.call('post', '/qr-labels/resolve',
          { token: partyToken, project_id: projectId });
        expect(denied.status).toBe(403);
        expect(JSON.stringify(denied.body)).not.toContain(ensured.body.code);
      }

      // Negative: portal switched off fails closed for the external account.
      await db.query(
        `UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false')
          WHERE key = 'contractors_portal'`);
      expect((await memberApi.call('post', '/qr-labels/resolve',
        { token: partyToken, project_id: projectId })).status).toBe(403);
    } finally {
      if (portalWas !== undefined) {
        await db.query(
          `UPDATE settings SET value = $1::jsonb WHERE key = 'contractors_portal'`,
          [JSON.stringify(portalWas)]);
      }
    }
  });
});
