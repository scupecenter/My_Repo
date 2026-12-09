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
 * Upload scan and page policy options (migration 1121, contract 0.15.1121): GET / PUT /settings/security-options. Both options are off by default. Only a System Admin changes them
 * (a settings delegate does not), with a reason, a step-up and If-Match; every change is audited. The suite always puts the options back to off.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let delegateAll: Actor;
const REASON = 'turn the option on for the test';
/** The shipped default: the scan is off, the page policy is enforced. */
const DEF = { malware_scan: false, csp_enforce: true };
const RESET = `UPDATE settings SET value = '{"malware_scan": false, "csp_enforce": true}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.options'`;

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
const read = (who: Actor) => who.api.call('get', '/settings/security-options');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/security-options', body, tag === undefined ? {} : { 'If-Match': tag });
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

describe('GET and PUT /settings/security-options', () => {
  it('both options are off by default, the notices say so, every signed-in user reads them, only a System Admin can edit', async () => {
    await db.query(RESET);
    for (const [who, can] of [[plain, false], [delegateAll, false], [admin, true]] as [Actor, boolean][]) {
      const r = await read(who);
      expect(r.status).toBe(200);
      expect(etag(r)).toMatch(/^"\d{1,10}"$/);
      expect(r.body).toMatchObject({ ...DEF, updated_by: null, can_edit: can, notices: ['malware_scan_off'] });
    }
    expect((await new Api(app).raw('get', '/settings/security-options')).status).toBe(401);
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
    const body = { malware_scan: true, csp_enforce: true, reason: REASON };
    expect((await put(admin, body)).status).toBe(428);
    const stale = await put(admin, body, '"1"');
    expect(stale.status).toBe(412);
    expect(stale.body.code).toBe('precondition_failed');
    const noStepUp = await put(noStep, body, tag);
    expect(noStepUp.status).toBe(401);
    expect(noStepUp.body.code).toBe('step_up_required');
    for (const bad of [{ ...body, malware_scan: 'yes' }, { ...body, csp_enforce: null }, { malware_scan: true, reason: REASON }, { ...body, reason: 'ab' }, { ...body, extra: 1 }]) {
      expect((await put(admin, bad, tag)).status, JSON.stringify(bad)).toBe(422);
    }
    expect(await value()).toEqual(DEF);
  });

  it('saves with before and after in the audit log, drops the notice of an option that is on, refuses the same values (409), and turning an option off is as easy as turning it on', async () => {
    const cur = await read(admin);
    const on = await put(admin, { malware_scan: true, csp_enforce: true, reason: REASON }, etag(cur));
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ malware_scan: true, csp_enforce: true, notices: [], updated_by: { id: admin.user.id }, can_edit: true });
    expect(etag(on)).not.toBe(etag(cur));
    expect(await value()).toEqual({ malware_scan: true, csp_enforce: true });
    const a = await audits();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ actor_id: admin.user.id, reason: REASON, before: DEF, after: { malware_scan: true, csp_enforce: true } });
    const same = await put(admin, { malware_scan: true, csp_enforce: true, reason: REASON }, etag(on));
    expect(same.status).toBe(409);
    expect(same.body.code).toBe('invalid_transition');
    const off = await put(admin, { ...DEF, reason: REASON }, etag(on));
    expect(off.status).toBe(200);
    expect(off.body.notices).toEqual(['malware_scan_off']);
    // the notice reflects the option: it appears once the enforcement is turned off (report-only)
    const csp = await put(admin, { malware_scan: true, csp_enforce: false, reason: REASON }, etag(off));
    expect(csp.status).toBe(200);
    expect(csp.body.notices).toEqual(['csp_report_only']);
    expect((await put(admin, { ...DEF, reason: REASON }, etag(csp))).status).toBe(200);
    expect(await value()).toEqual(DEF);
    expect(await audits()).toHaveLength(4);
  });

  it('the database answers the scan check, and an unknown option is an error, never "off"', async () => {
    await expect(optionActive('malware_scan', null)).rejects.toThrow(/no signed-in actor/);
    expect(await optionActive('malware_scan')).toBe(false);
    await db.query(`UPDATE settings SET value = '{"malware_scan": true, "csp_enforce": false}'::jsonb WHERE key = 'security.options'`);
    try {
      expect(await optionActive('malware_scan')).toBe(true);
    } finally {
      await db.query(RESET);
    }
    await expect(optionActive('malware_scann')).rejects.toThrow(/unknown security option/);
  });

  it('the setting cannot be written around the door: a direct write by the application role changes nothing', async () => {
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE pmis_app');
      await db.query(`UPDATE settings SET value = '{"malware_scan": true, "csp_enforce": true}'::jsonb WHERE key = 'security.options'`).catch(() => undefined);
    } finally {
      await db.query('ROLLBACK');
    }
    expect(await value()).toEqual(DEF);
  });
});
