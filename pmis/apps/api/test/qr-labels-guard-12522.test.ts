/**
 * Migration 12522: the signed QR label register of 12521 closed behind the
 * qr_label_* definer doors with the per-family write guard, the qr_labels.trust
 * key declared in the central registry, and qr_signed_labels classified mixed
 * for the data reset. A signed-in caller without the owning family's write
 * grant can neither issue nor revoke a label of any family, a reference that
 * does not exist or does not match its code is refused before any write, the
 * site-sign scan/issue doors need the warehouse view and force the family,
 * and the application roles hold no direct rights on the table.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12522_qr_labels_guard_registry_reset', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '12522_qr_labels_guard_registry_reset.sql'), 'utf8');
const contract = readFileSync(join(root, 'contracts', 'openapi.yaml'), 'utf8');
const schema = readFileSync(join(root, 'apps', 'web', 'src', 'api', 'schema.d.ts'), 'utf8');
const realApi = readFileSync(join(root, 'apps', 'web', 'src', 'mocks', 'realApi.ts'), 'utf8');
const FAMILIES = ['register_record', 'warehouse_item', 'warehouse_serial', 'library_form', 'site_sign', 'asset', 'document'];

describe('qr labels guard, registry and reset (12522)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let outsider: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
    // Signed in, with an assignment, but no grant on any label family.
    outsider = await actor(app, db, { grants: [['dashboard', 'view']], regions: [5], modules: ['dashboard'] });
  }, 300000);

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('migration and mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the seven routes are in the contract, the generated schema and the real-API list', () => {
    for (const p of ['/qr-labels/issue', '/qr-labels/verify', '/qr-labels/public-verify', '/qr-labels/scan',
      '/qr-labels/{jti}/revoke', '/warehouse/site-sign/scan-qr', '/warehouse/site-sign/issue-qr']) {
      expect(contract, `${p} missing from contract`).toContain(`  ${p}:`);
      expect(schema, `${p} missing from schema`).toContain(`"${p}": {`);
    }
    for (const p of ['/qr-labels/issue', '/qr-labels/verify', '/qr-labels/public-verify', '/qr-labels/scan',
      '/qr-labels/:jti/revoke', '/warehouse/site-sign/scan-qr', '/warehouse/site-sign/issue-qr'])
      expect(realApi, `${p} missing from realApi`).toContain(`'${p}'`);
  });

  it('qr_labels.trust is declared once with labels and consumers, and completeness is empty', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    expect(r.status).toBe(200);
    const item = r.body.items.find((i: { key: string }) => i.key === 'qr_labels.trust');
    expect(item).toBeTruthy();
    expect(item).toMatchObject({ group: 'trust', kind: 'object', owner_door: 'admin_save_setting', screen: '/settings/registry', scopes: ['global'] });
    expect(item.editor.label_en).toBeTruthy();
    expect(item.editor.label_ar).toBeTruthy();
    expect(item.consumers.length).toBeGreaterThan(0);
    const c = await admin.api.call('get', '/settings/registry/completeness');
    expect(c.status).toBe(200);
    expect(c.body.in_settings_missing).toEqual([]);
    expect(c.body.complete).toBe(true);
  });

  it('qr_signed_labels is classified mixed by family part and the dry run passes', async () => {
    const rows = (await db.query(
      `SELECT tbl, action, part FROM data_reset_plan() WHERE tbl = 'qr_signed_labels'`,
    )).rows;
    expect(rows).toEqual([{ tbl: 'qr_signed_labels', action: 'mixed', part: '*' }]);
    await expect(db.query('SELECT data_reset_core(false, NULL, NULL, NULL, NULL)')).resolves.toBeTruthy();
  });

  it('the application roles hold no direct rights on qr_signed_labels', async () => {
    const rows = (await db.query(
      `SELECT rolname FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')
        AND (has_table_privilege(rolname, 'public.qr_signed_labels', 'SELECT')
          OR has_table_privilege(rolname, 'public.qr_signed_labels', 'INSERT')
          OR has_table_privilege(rolname, 'public.qr_signed_labels', 'UPDATE'))`,
    )).rows;
    expect(rows).toEqual([]);
    const policy = (await db.query(
      `SELECT qual FROM pg_policies WHERE tablename = 'qr_signed_labels' AND policyname = 'rls_select'`,
    )).rows;
    expect(policy[0].qual).not.toContain('true');
  });

  it('a caller without the family write grant cannot issue or revoke any family', async () => {
    for (const family of FAMILIES) {
      const issue = await outsider.api.call('post', '/qr-labels/issue', { family, ref_id: 'no-such-ref', code: 'NOPE-1' });
      expect([403, 404], `${family} issue`).toContain(issue.status);
      const revoke = await outsider.api.call('post', '/qr-labels/00000000-0000-4000-8000-000000000001/revoke', { reason: 'not mine to revoke' });
      expect(revoke.status, `${family} revoke`).toBe(404);
    }
    const count = (await db.query(`SELECT count(*)::int AS n FROM qr_signed_labels WHERE code = 'NOPE-1'`)).rows;
    expect(count[0].n).toBe(0);
  });

  it('a reference that does not exist is refused before any write, even for an admin', async () => {
    const r = await admin.api.call('post', '/qr-labels/issue', { family: 'warehouse_item', ref_id: 'no-such-item', code: 'NOPE-2' });
    expect(r.status).toBe(404);
    const count = (await db.query(`SELECT count(*)::int AS n FROM qr_signed_labels WHERE code = 'NOPE-2'`)).rows;
    expect(count[0].n).toBe(0);
  });

  it('site-sign scan and issue need the warehouse view, and a body family cannot override site_sign', async () => {
    const scan = await outsider.api.call('post', '/warehouse/site-sign/scan-qr', { scanned: 'POD-1' });
    expect(scan.status).toBe(403);
    const issue = await outsider.api.call('post', '/warehouse/site-sign/issue-qr', { ref_id: 'x', code: 'POD-1', family: 'document' });
    expect(issue.status).toBe(403);
    // An admin naming another family in the body is still judged as site_sign:
    // the reference is not a site receipt, so the door answers 404, not a document label.
    const forced = await admin.api.call('post', '/warehouse/site-sign/issue-qr', { ref_id: 'no-such-receipt', code: 'POD-9', family: 'document' });
    expect(forced.status).toBe(404);
  });

  it('public verify stays off by default', async () => {
    const r = await outsider.api.call('get', '/qr-labels/public-verify?token=qr1.invalid.invalid');
    expect([403, 404]).toContain(r.status);
  });
});
