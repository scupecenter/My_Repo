import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { regCell } from './reg-helpers';

/**
 * Migration 6207 (ML-04): the weather risk alert. The functions answer only inside the signed job context `weather_risk_alert` with no signed-in person.
 * The rule is that of lib/weather.ts risksOf: rain_mm or a storm, the larger of wind and gust, tmax; nothing happens while the overlay is off.
 */
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const asJob = async () => { await db.query('BEGIN'); await beginAs(db, null, { via: 'job', jobName: 'weather_risk_alert' }); };
const cfg = async (v: Record<string, unknown>) => {
  await db.query('SET LOCAL session_replication_role = replica');
  await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('weather.config', $1::jsonb, 'test', now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(v)]);
  await db.query('SET LOCAL session_replication_role = origin');
};
const ON = { enabled: true, provider: 'open_meteo', days: 3, refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42 };

describe('weather risk alert job functions (6207)', () => {
  it('refuse a signed-in admin, an admin in the job context, another job and a plain request', async () => {
    for (const q of ['SELECT weather_risk_job_run()', 'SELECT weather_risk_job_sites(1, current_date)']) {
      for (const setup of [() => beginAs(db, adminId), () => beginAs(db, adminId, { via: 'job', jobName: 'weather_risk_alert' }), () => beginAs(db, null, { via: 'job', jobName: 'alert_rules' }), () => beginAs(db, null, { via: 'manual' })]) {
        await db.query('BEGIN');
        await setup();
        await expect(db.query(q)).rejects.toThrow(/weather_risk_alert job only/);
        await db.query('ROLLBACK');
      }
    }
  });

  it('does nothing while the overlay is off', async () => {
    await asJob();
    await cfg({ ...ON, enabled: false });
    expect((await db.query('SELECT weather_risk_job_run() AS n')).rows[0].n).toBe(0);
    expect((await db.query('SELECT weather_risk_job_sites(1, current_date) AS j')).rows[0].j).toEqual([]);
    await db.query('ROLLBACK');
  });

  it('flags a planned site whose forecast crosses a threshold, by the rule of risksOf, and nothing under the thresholds', async () => {
    await asJob();
    await cfg(ON);
    const today = (await db.query('SELECT cal_today()::text AS d')).rows[0].d as string;
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    const mk = async (code: string, day: Record<string, unknown>) => {
      const id = (await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, delivery_scenario, overall_status, updated_at)
         VALUES ($1, $1, 1, $2, 'new_build', 'in_progress', now()) RETURNING id`, [code, wf.rows[0].id])).rows[0].id as string;
      await db.query(`INSERT INTO site_weather (site_id, provider, latitude, longitude, forecast) VALUES ($1, 'open_meteo', 32.9, 13.1, $2::jsonb)`,
        [id, JSON.stringify([{ date: today, cond: 'clear', tmax: 25, tmin: 15, rain_mm: 0, rain_prob: 0, wind_kmh: 5, gust_kmh: 8, ...day }])]);
      return id;
    };
    const tag = `WR${Date.now().toString(36).toUpperCase()}`;
    await mk(`${tag}A`, { rain_mm: 12 });
    await mk(`${tag}B`, { cond: 'storm' });
    await mk(`${tag}C`, { gust_kmh: 55 });
    await mk(`${tag}D`, { tmax: 44 });
    await mk(`${tag}E`, {});
    // plan rows: the live rows of dp_rows list the sites of the plan; a site is on the plan through an 'added' row of today's plan
    const plan = (await db.query(`INSERT INTO daily_plans (region_id, plan_date) VALUES (1, $1::date) ON CONFLICT (region_id, plan_date) DO UPDATE SET region_id = 1 RETURNING id`, [today])).rows[0].id as string;
    for (const s of ['A', 'B', 'C', 'D', 'E']) {
      await db.query(`INSERT INTO daily_plan_rows (plan_id, region_id, site_id, origin) SELECT $1, 1, id, 'added' FROM sites WHERE site_code = $2`, [plan, `${tag}${s}`]);
    }
    const j = (await db.query('SELECT weather_risk_job_sites(1, $1::date) AS j', [today])).rows[0].j as { site_code: string; risks: string[] }[];
    const mine = Object.fromEntries(j.filter((x) => x.site_code.startsWith(tag)).map((x) => [x.site_code.slice(-1), x.risks]));
    expect(mine).toEqual({ A: ['rain'], B: ['rain'], C: ['wind'], D: ['heat'] });
    await db.query('ROLLBACK');
  });
  it('flags the poor-access sites (rain or wind today or tomorrow, never heat alone) in dp_needs_action', async () => {
    await db.query('BEGIN');
    try {
      await cfg(ON);
      await regCell(db, 'daily_plan', 1, 'entry', { user: [adminId] });
      const today = (await db.query(`SELECT (now() AT TIME ZONE 'Africa/Tripoli')::date::text AS d`)).rows[0].d as string;
      const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
      const tag = `WF${Date.now().toString(36).toUpperCase()}`;
      const mk = async (code: string, day: Record<string, unknown>) => {
        const id = (await db.query(
          `INSERT INTO sites (site_code, name, region_id, workflow_version_id, delivery_scenario, overall_status, updated_at)
           VALUES ($1, $1, 1, $2, 'new_build', 'in_progress', now()) RETURNING id`, [code, wf.rows[0].id])).rows[0].id as string;
        await db.query(`INSERT INTO site_weather (site_id, provider, latitude, longitude, forecast) VALUES ($1, 'open_meteo', 32.9, 13.1, $2::jsonb)`,
          [id, JSON.stringify([{ date: today, cond: 'clear', tmax: 25, tmin: 15, rain_mm: 0, rain_prob: 0, wind_kmh: 5, gust_kmh: 8, ...day }])]);
      };
      await mk(`${tag}R`, { rain_mm: 15 });
      await mk(`${tag}H`, { tmax: 45 });
      await beginAs(db, adminId);
      const needs = (await db.query('SELECT dp_needs_action(1) AS j')).rows[0].j as { weather: { site_code: string; risks: string[] }[] };
      expect((needs as unknown as { sites: { blockers?: unknown }[] }).sites.every((x) => 'blockers' in x)).toBe(true);
      expect(needs.weather.filter((w) => w.site_code.startsWith(tag)).map((w) => [w.site_code, w.risks])).toEqual([[`${tag}R`, ['rain']]]);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('the scheduler registry holds the toggle: switched off, the job writes nothing', async () => {
    expect((await db.query(`SELECT cadence, is_active FROM job_registry WHERE code = 'weather_poor_access'`)).rows[0]).toMatchObject({ cadence: 'daily', is_active: true });
    await asJob();
    await cfg(ON);
    await db.query('SET LOCAL session_replication_role = replica');
    await db.query(`UPDATE job_registry SET is_active = false WHERE code = 'weather_poor_access'`);
    await db.query('SET LOCAL session_replication_role = origin');
    expect((await db.query(`SELECT job_enabled('weather_poor_access') AS on`)).rows[0].on).toBe(false);
    expect((await db.query('SELECT weather_risk_job_run() AS n')).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
  });
});
