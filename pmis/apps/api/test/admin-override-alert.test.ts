import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 9540 (LG-05): the alert `admin_override` for each admin override a person made. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const TAG = `ao${Date.now().toString(36)}`;

describe('admin_override alert', () => {
  it('is a known rule, high by default, and the older rules stay', async () => {
    const r = (await db.query(`SELECT sec_rule_default_severities() AS s`)).rows[0].s as Record<string, string>;
    expect(r.admin_override).toBe('high');
    expect(r.break_glass_used).toBe('critical');
    expect(r.job_failed).toBe('medium');
    const c = (await db.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'security_alerts'::regclass AND conname = 'security_alerts_rule_check'`)).rows[0].d as string;
    for (const k of ['admin_override', 'backup_late', 'job_failed', 'break_glass_used']) expect(c).toContain(k);
  });

  it('its mail is mandatory, like break_glass_used', async () => {
    const d = (await db.query(`SELECT pg_get_functiondef('sec_alert_raise_at(text,text,text,jsonb,text,uuid,text)'::regprocedure) AS d`)).rows[0].d as string;
    expect(d).toContain(`'break_glass_used', 'admin_override'`);
  });

  it('raises one alert for an admin override made by a person, once, and none for a row without an actor', async () => {
    const u = (await db.query(`SELECT id FROM users WHERE status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.id as string | undefined;
    expect(u).toBeTruthy();
    const action = `task_override_${TAG}`;
    await db.query(`INSERT INTO audit_log (action, entity_type, entity_id, reason, is_admin_override, actor_id) VALUES ($1, 'task', $2, 'test', true, $3), ($1, 'task', $2, 'test', true, $3)`, [action, TAG, u]);
    await db.query(`INSERT INTO audit_log (action, entity_type, entity_id, reason, is_admin_override, actor_id) VALUES ($1, 'task', $2, 'system', true, NULL)`, [`task_override_sys_${TAG}`, TAG]);
    expect((await db.query(`SELECT admin_override_alert_scan() AS n`)).rows[0].n).toBeGreaterThanOrEqual(1);
    const rows = (await db.query(`SELECT severity, detail FROM security_alerts WHERE rule = 'admin_override' AND detail ->> 'action' = $1`, [action])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].severity).toBe('high');
    expect(Number(rows[0].detail.rows)).toBe(2);
    expect((await db.query(`SELECT count(*)::int AS n FROM security_alerts WHERE rule = 'admin_override' AND detail ->> 'action' = $1`, [`task_override_sys_${TAG}`])).rows[0].n).toBe(0);
    await db.query(`SELECT admin_override_alert_scan()`);
    expect((await db.query(`SELECT count(*)::int AS n FROM security_alerts WHERE rule = 'admin_override' AND detail ->> 'action' = $1`, [action])).rows[0].n).toBe(1);
  });

  it('the app role may run the scan', async () => {
    const r = await db.query(`SELECT has_function_privilege('sham_app', 'admin_override_alert_scan()', 'EXECUTE') AS a, has_function_privilege('public', 'admin_override_alert_scan()', 'EXECUTE') AS p`);
    expect(r.rows[0].a).toBe(true);
    expect(r.rows[0].p).toBe(false);
  });
});
