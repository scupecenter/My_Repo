import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin } from './helpers';
import { regCell } from './reg-helpers';

/**
 * Migration 9372 (ML-04): the cached forecast now fires. weather_poor_access_notify() notifies the entry holders of a live site whose
 * forecast blocks access today or tomorrow (rain or wind, the web's risksOf/accessOf rule — heat alone does not block), once per site and
 * day; dp_needs_action() gains the same sites as a top-level 'weather' array for the Create-plan dialog.
 *
 * Uses the repo's SQL-level helpers (makeAdmin/beginAs/regCell); no HTTP, no app start.
 */
let db: PgClient;
beforeAll(async () => {
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

const tripoliDay = (offset: number): string => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tripoli', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value);
  const d = new Date(Date.UTC(get('year'), get('month') - 1, get('day') + offset));
  return d.toISOString().slice(0, 10);
};

const CONFIG = JSON.stringify({ enabled: true, provider: 'open_meteo', days: 3, refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42 });

async function makeSite(code: string, region: number): Promise<string> {
  const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
  const r = await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, delivery_scenario, overall_status, updated_at)
     VALUES ($1, $2, $3, $4, 'new_build', 'in_progress', now()) RETURNING id`,
    [code, `Site ${code}`, region, wf.rows[0].id],
  );
  return r.rows[0].id as string;
}

async function setForecast(siteId: string, days: Record<string, unknown>[]): Promise<void> {
  await db.query(
    `INSERT INTO site_weather (site_id, provider, latitude, longitude, forecast, fetched_at)
     VALUES ($1, 'open_meteo', 32.9, 13.2, $2::jsonb, now())
     ON CONFLICT (site_id) DO UPDATE SET forecast = EXCLUDED.forecast, fetched_at = now()`,
    [siteId, JSON.stringify(days)],
  );
}

const day = (date: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  date, cond: 'clear', tmax: 24, tmin: 16, rain_mm: 0, rain_prob: 0, wind_kmh: 10, gust_kmh: 15, ...over,
});

describe('weather poor-access alerts (9372)', () => {
  it('notifies once per site and day for rain or wind, never for heat alone, and flags the sites in dp_needs_action', async () => {
    const admin = await makeAdmin(db);
    const today = tripoliDay(0);
    const tomorrow = tripoliDay(1);
    await db.query('BEGIN');
    try {
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at) VALUES ('weather.config', $1::jsonb, 'ML-04 test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [CONFIG],
      );
      await regCell(db, 'daily_plan', 1, 'entry', { user: [admin.id] });
      const rain = await makeSite('ML04-RAIN', 1);
      const heat = await makeSite('ML04-HEAT', 1);
      const wind = await makeSite('ML04-WIND', 1);
      await setForecast(rain, [day(today, { cond: 'rain', rain_mm: 15, rain_prob: 80 }), day(tomorrow)]);
      await setForecast(heat, [day(today), day(tomorrow, { tmax: 45, tmin: 28 })]);
      await setForecast(wind, [day(today, { cond: 'cloud', wind_kmh: 30, gust_kmh: 50 }), day(tomorrow)]);
      // the shared read: rain and wind today, heat alone nowhere
      const poor = await db.query('SELECT site_code, day::text AS day, risks FROM weather_poor_access_days(1) ORDER BY site_code');
      expect(poor.rows.map((r) => [r.site_code, r.day, r.risks])).toEqual([
        ['ML04-RAIN', today, ['rain']],
        ['ML04-WIND', today, ['wind']],
      ]);
      // the notify: one notice per holder, site and day; a second run writes nothing
      // 9485: the notify is job-gated, so the test signs the job context it expects (the document-ocr pattern)
      await beginAs(db, null, { via: 'job', jobName: 'weather_poor_access' });
      expect((await db.query('SELECT weather_poor_access_notify() AS n')).rows[0].n).toBe(2);
      expect((await db.query('SELECT weather_poor_access_notify() AS n')).rows[0].n).toBe(0);
      const notes = await db.query(`SELECT title, link, region_id, module_key FROM notifications WHERE kind = 'weather_poor_access' ORDER BY title`);
      expect(notes.rows).toHaveLength(2);
      expect(notes.rows[0].title).toBe(`Poor site access: ML04-RAIN — ${today}`);
      expect(notes.rows[0].link).toBe(`/sites/${rain}`);
      expect(notes.rows[0].region_id).toBe(1);
      expect(notes.rows[0].module_key).toBe('weather');
      // the flag leg: the same sites in dp_needs_action
      await beginAs(db, admin.id);
      const needs = (await db.query('SELECT dp_needs_action(1) AS j')).rows[0].j as { weather: { site_code: string; day: string; risks: string[] }[] };
      expect(needs.weather.map((w) => [w.site_code, w.day, w.risks])).toEqual([
        ['ML04-RAIN', today, ['rain']],
        ['ML04-WIND', today, ['wind']],
      ]);
      // off: nothing is flagged and nothing is notified
      await db.query(`UPDATE settings SET value = value || '{"enabled": false}'::jsonb WHERE key = 'weather.config'`);
      await beginAs(db, null, { via: 'job', jobName: 'weather_poor_access' });
      expect((await db.query('SELECT weather_poor_access_notify() AS n')).rows[0].n).toBe(0);
      await beginAs(db, admin.id);
      const off = (await db.query('SELECT dp_needs_action(1) AS j')).rows[0].j as { weather: unknown[] };
      expect(off.weather).toEqual([]);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('patches dp_needs_action in place: after replay it still carries the 1077 blockers and the 9372 weather key', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.dp_needs_action(integer)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain("'blockers', public.trip_blockers(s.id)"); // 1077 (runs before 9372)
    expect(def).toContain("'weather'");
    expect(def).toContain('weather_poor_access_days(p_region)');
    expect(def.split("'weather'").length - 1).toBe(1); // patched once, never twice
  });
});
