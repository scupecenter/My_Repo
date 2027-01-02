import type { NestExpressApplication } from '@nestjs/platform-express';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, beginAs, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Upload scan and page policy options (migration 1121 + file protection item 1): GET /settings/security-locks?view=options and PUT /settings/security-locks {security_options}. The ClamAV scan and the
 * page policy are ON by default with full admin settings. Only a System Admin changes them (a settings delegate does not), with a reason,
 * a step-up and If-Match; every change is audited. The suite always puts the options back to the defaults.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let delegateAll: Actor;
const REASON = 'turn the option on for the test';
/** The shipped defaults (item 1): scan ON, policy enforced, full ClamAV settings. */
const DEF = { malware_scan: true, csp_enforce: true };
const FULL = { ...DEF, malware_socket: null, malware_host: '127.0.0.1', malware_port: 3310, malware_timeout_ms: 120000,
  malware_failure_mode: 'fail_closed', malware_unscanned_download: 'block', malware_excluded_extensions: [], malware_excluded_max_bytes: 0,
  malware_retro_scan_batch: 200, malware_rescan_on_signature_update: true, malware_signature_check_minutes: 60, malware_alerts_enabled: true };
const RESET = `UPDATE settings SET value = '{"malware_scan": true, "csp_enforce": true}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.options'`;
const stored = async (): Promise<any> => (await q<{ value: any }>(db, `SELECT value FROM settings WHERE key = 'security.options'`))[0]?.value;

beforeAll(async () => {
  app = await startApp({ cspStateFile: join(tmpdir(), `csp-mode-test-${process.pid}.conf`) });
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateAll.user.id, [['settings', 'edit']]);
});
afterAll(async () => {
  await db.query(RESET);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/security-locks?view=options');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/security-locks', { security_options: body }, tag === undefined ? {} : { 'If-Match': tag });
const value = async (): Promise<unknown> => (await q<{ value: unknown }>(db, `SELECT value FROM settings WHERE key = 'security.options'`))[0]?.value;
const audits = () => q<{ before: any; after: any; reason: string; actor_id: string }>(db,
  `SELECT before, after, reason, actor_id::text AS actor_id FROM audit_log WHERE action = 'security_options_update' AND entity_id = 'security.options' ORDER BY id`);

const optionActive = async (key: string, job: string | null = 'bi_feed'): Promise<boolean> => {
  await db.query('BEGIN');
  try {
    if (job) await beginAs(db, null, { via: 'job', jobName: job });
    const r = (await db.query(`SELECT security_option_active($1::text) AS "on"`, [key])).rows[0].on as boolean;
    await db.query('COMMIT');
    return r;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

describe('security options on the security-locks door', () => {
  it('scan and policy are ON by default with full settings, no notices, every signed-in user reads them, only a System Admin can edit', async () => {
    await db.query(RESET);
    for (const [who, can] of [[plain, false], [delegateAll, false], [admin, true]] as [Actor, boolean][]) {
      const r = await read(who);
      expect(r.status).toBe(200);
      expect(etag(r)).toMatch(/^"\d{1,10}"$/);
      expect(r.body).toMatchObject({ ...FULL, updated_by: null, can_edit: can });
      expect(r.body.notices).not.toContain('malware_scan_off');
      expect(typeof r.body.malware_unscanned_count).toBe('number');
      expect(r.body.scan_counts).toMatchObject({ clean: expect.any(Number), unscanned: expect.any(Number),
        pending_rescan: expect.any(Number), infected: expect.any(Number), rescan_due: expect.any(Number) });
    }
    expect((await new Api(app).raw('get', '/settings/security-locks?view=options')).status).toBe(401);
    const tag = etag(await read(admin));
    for (const who of [plain, delegateAll]) {
      const r = await put(who, { malware_scan: true, csp_enforce: true, reason: REASON }, tag);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('action_forbidden');
    }
    expect(await value()).toEqual(DEF);
  });

  it('checks the body, If-Match and the step-up', async () => {
    const tag = etag(await read(admin));
    const body = { malware_scan: false, csp_enforce: true, reason: REASON };
    expect((await put(admin, body)).status).toBe(428);
    const stale = await put(admin, body, '"1"');
    expect(stale.status).toBe(412);
    expect(stale.body.code).toBe('precondition_failed');
    const noStepUp = await put(noStep, body, tag);
    expect(noStepUp.status).toBe(401);
    expect(noStepUp.body.code).toBe('step_up_required');
    for (const bad of [{ ...body, malware_scan: 'yes' }, { ...body, csp_enforce: null }, { malware_scan: true, reason: REASON }, { ...body, reason: 'ab' }, { ...body, extra: 1 }, { ...body, malware_unscanned_download: 'maybe' }]) {
      expect((await put(admin, bad, tag)).status, JSON.stringify(bad)).toBe(422);
    }
    expect(await value()).toEqual(DEF);
  });

  it('saves with before and after in the audit log, notices follow the switches, same values refused (409), full settings save and enabling requests a retro scan', async () => {
    const cur = await read(admin);
    const off = await put(admin, { malware_scan: false, csp_enforce: true, reason: REASON }, etag(cur));
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ malware_scan: false, csp_enforce: true, updated_by: { id: admin.user.id }, can_edit: true });
    expect(off.body.notices).toContain('malware_scan_off');
    expect(etag(off)).not.toBe(etag(cur));
    expect(await stored()).toMatchObject({ malware_scan: false, csp_enforce: true, malware_port: 3310 });
    const a = await audits();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ actor_id: admin.user.id, reason: REASON });
    expect(a[0]!.before).toMatchObject(FULL);
    expect(a[0]!.after).toMatchObject({ ...FULL, malware_scan: false });
    const same = await put(admin, { malware_scan: false, csp_enforce: true, reason: REASON }, etag(off));
    expect(same.status).toBe(409);
    expect(same.body.code).toBe('invalid_transition');
    // full ClamAV settings + re-enable: retro scan requested in the database
    await db.query(`UPDATE settings SET value = value || '{"retro_scan_requested": false}'::jsonb WHERE key = 'security.malware_signature'`);
    const on = await put(admin, { malware_scan: true, csp_enforce: true, malware_port: 3311, malware_failure_mode: 'fail_open',
      malware_unscanned_download: 'allow', malware_excluded_extensions: ['png'], malware_alerts_enabled: false, reason: REASON }, etag(off));
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ malware_scan: true, malware_port: 3311, malware_failure_mode: 'fail_open',
      malware_unscanned_download: 'allow', malware_excluded_extensions: ['png'], malware_alerts_enabled: false });
    expect(on.body.notices).not.toContain('malware_scan_off');
    expect((await q<{ v: boolean }>(db, `SELECT malware_retro_scan_requested() AS v`))[0]?.v).toBe(true);
    // the notice reflects the option: it appears once the enforcement is turned off (report-only)
    const csp = await put(admin, { malware_scan: true, csp_enforce: false, reason: REASON }, etag(on));
    expect(csp.status).toBe(200);
    expect(csp.body.notices).toContain('csp_report_only');
    expect((await put(admin, { ...DEF, reason: REASON }, etag(csp))).status).toBe(200);
    await db.query(RESET);
    expect(await audits()).toHaveLength(4);
  });

  it('scan now is System Admin only and refuses while no scanner is installed', async () => {
    const rescan = (who: Actor) => who.api.call('put', '/settings/security-locks', { security_options_rescan: { reason: REASON } });
    expect((await rescan(plain)).status).toBe(403);
    expect((await rescan(noStep)).status).toBe(401);
    const cur = await read(admin);
    if (!cur.body.malware_scanner_installed) {
      const r = await rescan(admin);
      expect(r.status).toBe(503);
      expect(r.body.code).toBe('malware_scan_unavailable');
    }
  });

  it('the database answers the scan check, and an unknown option is an error, never "off"', async () => {
    await expect(optionActive('malware_scan', null)).rejects.toThrow(/no signed-in actor/);
    expect(await optionActive('malware_scan')).toBe(true);
    await db.query(`UPDATE settings SET value = '{"malware_scan": false, "csp_enforce": false}'::jsonb WHERE key = 'security.options'`);
    try {
      expect(await optionActive('malware_scan')).toBe(false);
    } finally {
      await db.query(RESET);
    }
    await expect(optionActive('malware_scann')).rejects.toThrow(/unknown security option/);
  });

  it('the setting cannot be written around the door: a direct write by the application role changes nothing', async () => {
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE pmis_app');
      await db.query(`UPDATE settings SET value = '{"malware_scan": false, "csp_enforce": false}'::jsonb WHERE key = 'security.options'`).catch(() => undefined);
    } finally {
      await db.query('ROLLBACK');
    }
    expect(await value()).toEqual(DEF);
  });
});
