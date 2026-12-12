import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';
import { MODULES, RIGHT_GRANTS } from '../src/permissions/catalogue';

/**
 * R1-1 (migration 10000): Report Center foundation on the existing export engine (Path B) — the delivery register
 * (0813), run snapshots, six notification kinds, five permission actions, guarded settings doors, audit events.
 * No public link is built anywhere here (refused); signed embed is the default (R1-9).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let user: Actor;
const U = randomBytes(3).toString('hex');

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  user = await actor(app, db, { level: 'entry', grants: [], regions: [5] });
}, 120_000);

afterAll(async () => {
  // leave the two keys at their seed defaults, whatever a failure left behind
  await db.query(`UPDATE settings SET value = '{"version": 0, "retention_days": 365, "snapshot_retention_days": 90, "default_format": "pdf", "mail_language": "recipient", "row_limit": 5000, "hidden": [], "formats": {}, "favourites": {}, "default_recipients_per_team": {}, "logo": false, "header_en": "", "header_ar": ""}'::jsonb WHERE key = 'reports.config'`);
  await db.query(`UPDATE settings SET value = '{"version": 0, "enabled": false, "max_contacts_per_send": 20, "require_contact_opt_in": true, "notify_sender_summary": true, "sender_identity": "system", "notice_template_ar": "إشعار بتقرير {report_name} كما في {as_of}.", "notice_template_en": "Notice about report {report_name} as of {as_of}."}'::jsonb WHERE key = 'reports.company_contacts'`);
  await db.query(`DELETE FROM report_deliveries WHERE report_key LIKE $1`, [`r11-%`]);
  await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind LIKE 'report_%'`, [admin.user.id]);
  await db.end();
  await app.close();
});

type Cfg = { version: number; retention_days: number; snapshot_retention_days: number; default_format: string; mail_language: string; row_limit: number };

async function cfgPut(a: Actor, body: unknown, version: number | null) {
  const headers: Record<string, string> = {};
  if (version !== null) headers['If-Match'] = `"${version}"`;
  return a.api.call('put', '/settings/reports-config', body, headers);
}

describe('Report Center foundation (R1-1, 10000)', () => {
  it('reports.config ships with full defaults, reads only for admin.settings, and changes only with reason + If-Match + audit', async () => {
    const got = await admin.api.call('get', '/settings/reports-config');
    expect(got.status).toBe(200);
    const c = got.body as Cfg;
    expect(c).toMatchObject({ retention_days: 365, snapshot_retention_days: 90, default_format: 'pdf', mail_language: 'recipient', row_limit: 5000 });
    expect((await user.api.call('get', '/settings/reports-config')).status).toBe(403);
    expect((await cfgPut(admin, { retention_days: 730, reason: 'Keep longer' }, null)).status).toBe(428); // no If-Match
    expect((await cfgPut(admin, { retention_days: 5, reason: 'Too short' }, c.version)).status).toBe(422); // out of range
    expect((await cfgPut(admin, { bogus: 1, reason: 'Bad key' }, c.version)).status).toBe(422); // closed schema
    expect((await cfgPut(user, { retention_days: 730, reason: 'Not an admin' }, c.version)).status).toBe(403);
    const ok = await cfgPut(admin, { retention_days: 730, reason: 'Keep deliveries two years' }, c.version);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as Cfg).retention_days).toBe(730);
    expect((ok.body as Cfg).version).toBe(c.version + 1);
    expect((await cfgPut(admin, { retention_days: 365, reason: 'Stale' }, c.version)).status).toBe(412); // the version moved
    const audit = await db.query(`SELECT action, reason FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'reports.config' ORDER BY id`);
    expect(audit.rows).toEqual([{ action: 'reports_config_update', reason: 'Keep deliveries two years' }]);
    const back = await cfgPut(admin, { retention_days: 365, reason: 'Back to the default' }, c.version + 1);
    expect(back.status).toBe(200);
  });

  it('company-contact notices are OFF by default and their template is machine-checked (no figures)', async () => {
    const got = await admin.api.call('get', '/settings/reports-company-contacts');
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ enabled: false, max_contacts_per_send: 20, require_contact_opt_in: true });
    const v = (got.body as { version: number }).version;
    const put = (body: unknown, version: number) => admin.api.call('put', '/settings/reports-company-contacts', body, { 'If-Match': `"${version}"` });
    expect((await put({ notice_template_en: 'Report {report_name} has {count} rows as of {as_of}.', reason: 'Figure in template' }, v)).status).toBe(422);
    expect((await put({ notice_template_en: 'Report {report_name} ready.', reason: 'Missing as_of' }, v)).status).toBe(422);
    expect((await put({ max_contacts_per_send: 99, reason: 'Too many' }, v)).status).toBe(422);
    const on = await put({ enabled: true, reason: 'Enable contact notices' }, v);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect((on.body as { enabled: boolean }).enabled).toBe(true);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'reports_company_contacts_update'`);
    expect(audit.rows[0].n).toBeGreaterThan(0);
    const off = await put({ enabled: false, reason: 'Back to off' }, v + 1);
    expect(off.status).toBe(200);
  });

  it('a due schedule run is recorded in the delivery register with its snapshot, and only its owner sees it', async () => {
    const key = `r11-${U}`;
    const made = await admin.api.call('put', '/exports/schedules', { name: key, cadence: 'daily', spec: { parts: ['sites'] } });
    expect(made.status).toBe(200);
    const id = (made.body.items as { id: string; name: string }[]).find((i) => i.name === key)?.id as string;
    expect(id).toBeTruthy();
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{items}', (SELECT jsonb_agg(CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('created_at', (now() - interval '3 days')::text) ELSE x END) FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'master_export.schedules'`, [id]);
    expect((await admin.api.call('get', '/exports/master')).status).toBe(200);
    const list = await admin.api.call('get', '/exports/deliveries?report_key=master');
    expect(list.status).toBe(200);
    const row = (list.body.items as { schedule_id: string; run_kind: string; status: string; snapshot_id: string | null; recipients: unknown }[]).find((i) => i.schedule_id === id);
    expect(row).toMatchObject({ run_kind: 'scheduled', status: 'sent' });
    expect(row?.snapshot_id).not.toBeNull();
    const one = await admin.api.call('get', `/exports/deliveries/${(list.body.items as { id: string }[]).find((i) => i.schedule_id === id)?.id}`);
    expect(one.status).toBe(200);
    expect(one.body).toHaveProperty('contacts', []);
    const other = await plainAdmin(app, db);
    expect(((await other.api.call('get', '/exports/deliveries?report_key=master')).body.items as { schedule_id: string }[]).some((i) => i.schedule_id === id)).toBe(false);
    expect((await other.api.call('get', `/exports/deliveries/${(list.body.items as { id: string }[]).find((i) => i.schedule_id === id)?.id}`)).status).toBe(404);
    await db.query(`DELETE FROM report_deliveries WHERE schedule_id = $1`, [id]);
    expect((await admin.api.call('delete', `/exports/schedules/${id}`)).status).toBe(200);
  });

  it('the six new notification kinds are accepted by the closed KINDS set and listed', async () => {
    await db.query('BEGIN');
    await beginAs(db, admin.user.id);
    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], 'report_schedule_failed', 'A scheduled report failed', NULL, '/exports/deliveries')`, [admin.user.id]);
    await db.query('COMMIT');
    const list = await admin.api.call('get', '/notifications?kind=report_schedule_failed');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect((list.body.items as { kind: string; title: string }[]).some((i) => i.kind === 'report_schedule_failed' && i.title === 'A scheduled report failed')).toBe(true);
    expect((await admin.api.call('get', '/notifications?kind=bogus_kind')).status).toBe(422);
    const kinds = await db.query(`SELECT count(*)::int AS n FROM jsonb_array_elements(notif_catalogue()) t WHERE t ->> 'kind' LIKE 'report_%'`);
    expect(kinds.rows[0].n).toBe(6);
  });

  it('the reports unit has the five new actions and rights, and the new tables are KEEP in the data-reset plan', async () => {
    const reports = MODULES.find((m) => m.key === 'reports');
    expect(reports?.actions).toEqual(['view', 'export', 'schedule', 'share', 'alert', 'notify_contacts', 'configure']);
    expect(RIGHT_GRANTS['reports.schedule']).toEqual([['reports', 'schedule']]);
    expect(RIGHT_GRANTS['reports.share']).toEqual([['reports', 'share']]);
    expect(RIGHT_GRANTS['reports.alert']).toEqual([['reports', 'alert']]);
    expect(RIGHT_GRANTS['reports.notify_contacts']).toEqual([['reports', 'notify_contacts']]);
    expect(RIGHT_GRANTS['reports.configure']).toEqual([['reports', 'configure']]);
    const plan = await db.query(`SELECT tbl, action FROM data_reset_plan() WHERE tbl IN ('report_deliveries', 'report_run_snapshots', 'report_delivery_contacts', 'report_alert_hits') ORDER BY tbl`);
    expect(plan.rows).toEqual([
      { tbl: 'report_alert_hits', action: 'keep' },
      { tbl: 'report_deliveries', action: 'keep' },
      { tbl: 'report_delivery_contacts', action: 'keep' },
      { tbl: 'report_run_snapshots', action: 'keep' },
    ]);
  });

  it('the record doors write delivery + snapshot + alert hit with audit, and the purge drops expired rows', async () => {
    const owner = admin.user.id;
    await db.query('BEGIN');
    await beginAs(db, owner);
    const d = await db.query(`SELECT report_delivery_record('r11-${U}', NULL, $1::uuid, 'manual', 'sent', 'pdf', 7, '[]'::jsonb, NULL, '{"spec": {"parts": ["sites"]}}'::jsonb) AS id`, [owner]);
    const did = d.rows[0].id as string;
    const h = await db.query(`SELECT report_alert_hit_record(NULL, 'r11-${U}', 'count', 'gt', 100, 142, true, '[]'::jsonb, 'both') AS id`);
    expect(h.rows[0].id).toBeTruthy();
    await db.query('COMMIT');
    const snap = await db.query(`SELECT count(*)::int AS n FROM report_run_snapshots s JOIN report_deliveries d ON d.snapshot_id = s.id WHERE d.id = $1`, [did]);
    expect(snap.rows[0].n).toBe(1);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_type IN ('report_delivery', 'report_alert_hit') AND entity_id IN ($1, $2)`, [did, h.rows[0].id as string]);
    expect(audit.rows[0].n).toBe(2);
    await db.query('BEGIN');
    await beginAs(db, owner);
    await db.query(`UPDATE report_run_snapshots SET expires_at = now() - interval '1 day' WHERE id = (SELECT snapshot_id FROM report_deliveries WHERE id = $1)`, [did]);
    await db.query(`UPDATE report_deliveries SET created_at = now() - interval '800 days' WHERE id = $1`, [did]);
    const purged = await db.query(`SELECT report_delivery_purge() AS j`);
    await db.query('COMMIT');
    expect(purged.rows[0].j).toMatchObject({ snapshots_deleted: 1, deliveries_deleted: 1 });
    const gone = await db.query(`SELECT count(*)::int AS n FROM report_deliveries WHERE id = $1`, [did]);
    expect(gone.rows[0].n).toBe(0);
  });
});
