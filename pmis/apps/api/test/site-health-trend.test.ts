import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { Api, startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor, plainAdmin } from "./wf-helpers";

/**
 * C5-10 (v2, migrations 10540-10541): health badge intelligence — the site
 * and project trend (score history, trend arrow, last computed) and the
 * score-change alerts. One source, one number: the trend score equals the
 * dashboard rollup's own health score (M5-6) for the same caller; the
 * snapshot is recorded on read, so the second call the same day does not
 * duplicate the row.
 */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const codesOf = (body: {
  errors?: { code: string; path?: string }[];
}): string[] => (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

describe("C5-10 health badge intelligence", () => {
  it("refuses a call without a session", async () => {
    const api = new Api(app);
    expect((await api.raw("get", "/dashboard/site-health/00000000-0000-0000-0000-000000000000/trend")).status).toBe(401);
    expect((await api.raw("get", "/dashboard/site-health/00000000-0000-0000-0000-000000000000/history")).status).toBe(401);
    expect((await api.raw("get", "/dashboard/project-health/trend")).status).toBe(401);
    expect((await api.raw("get", "/dashboard/project-health/history")).status).toBe(401);
    expect((await api.raw("get", "/dashboard/site-health/regions-trend?ids=7")).status).toBe(401);
    expect((await api.raw("get", "/settings/dashboard/health-alerts")).status).toBe(401);
  });

  it("the site trend is the rollup score of the site region, records one row a day, and the history serves it back", async () => {
    const sites = await q(db, `SELECT id::text AS id, region_id FROM sites WHERE region_id IS NOT NULL ORDER BY created_at LIMIT 1`);
    expect(sites.length).toBeGreaterThan(0);
    const site = sites[0] as { id: string; region_id: number };
    const a = await actor(app, db, { level: "view", grants: G("dashboard", "view"), regions: [site.region_id], modules: null });
    // yesterday's row: score 100, so a real rollup score below 100 reads 'down' against it
    await db.query(`INSERT INTO site_health_history (site_id, computed_date, score, band, factors, computed_at)
      VALUES ($1, CURRENT_DATE - 1, 100, 'green', '[]'::jsonb, now() - INTERVAL '1 day')
      ON CONFLICT (site_id, computed_date) DO NOTHING`, [site.id]);
    try {
      const res = await a.api.call("get", `/dashboard/site-health/${site.id}/trend`);
      expect(res.status).toBe(200);
      expect(res.body.site_id).toBe(site.id);
      expect(res.body.region_id).toBe(site.region_id);
      expect(typeof res.body.computed_at).toBe("string");
      expect(["up", "down", "flat", "none"]).toContain(res.body.direction);
      const health = await a.api.call("get", "/dashboard/health");
      expect(health.status).toBe(200);
      const region = (health.body.by_region as { region_id: number; score: number | null; band: string | null }[])
        .find((r) => r.region_id === site.region_id);
      expect(res.body.score).toBe(region?.score ?? null);
      expect(res.body.band).toBe(region?.band ?? null);
      expect(res.body.bands).toEqual(health.body.bands);
      if (res.body.score !== null) {
        expect(res.body.previous_score).toBe(100);
        expect(res.body.previous_band).toBe("green");
        expect(res.body.direction).toBe(res.body.score < 100 ? "down" : "flat");
        expect(res.body.delta).toBe(res.body.score - 100);
        // the alert is off by default: no notification is produced
        expect(res.body.alert.sent).toBe(false);
        expect(res.body.alert.reason).toBe("disabled");
      }
      // one row for today, however many times the trend is read
      await a.api.call("get", `/dashboard/site-health/${site.id}/trend`);
      const today = (await db.query(`SELECT count(*)::int AS n FROM site_health_history WHERE site_id = $1 AND computed_date = CURRENT_DATE`, [site.id])).rows;
      expect(today[0]!.n).toBe(1);
      const hist = await a.api.call("get", `/dashboard/site-health/${site.id}/history?limit=10`);
      expect(hist.status).toBe(200);
      expect(hist.body.history.length).toBeGreaterThanOrEqual(2);
      expect(hist.body.history[0].score).toBe(res.body.score);
      expect(hist.body.history[hist.body.history.length - 1].score).toBe(100);
    } finally {
      await db.query(`DELETE FROM site_health_history WHERE site_id = $1`, [site.id]);
      await db.query(`DELETE FROM region_health_history WHERE region_id = $1`, [site.region_id]);
    }
  });

  it("the project trend is the rollup score itself", async () => {
    const a = await actor(app, db, { level: "view", grants: G("dashboard", "view"), regions: [7], modules: null });
    await db.query(`INSERT INTO project_health_history (project_key, computed_date, score, band, factors, computed_at)
      VALUES ('project', CURRENT_DATE - 1, 100, 'green', '[]'::jsonb, now() - INTERVAL '1 day')
      ON CONFLICT (project_key, computed_date) DO NOTHING`);
    try {
      const res = await a.api.call("get", "/dashboard/project-health/trend");
      expect(res.status).toBe(200);
      const health = await a.api.call("get", "/dashboard/health");
      expect(res.body.score).toBe(health.body.score);
      expect(res.body.band).toBe(health.body.band);
      expect(res.body.components).toEqual(health.body.components);
      if (res.body.score !== null) {
        expect(res.body.previous_score).toBe(100);
        expect(res.body.direction).toBe(res.body.score < 100 ? "down" : "flat");
      }
      const hist = await a.api.call("get", "/dashboard/project-health/history");
      expect(hist.status).toBe(200);
      expect(hist.body.history.length).toBeGreaterThanOrEqual(1);
    } finally {
      await db.query(`DELETE FROM project_health_history WHERE project_key = 'project'`);
    }
  });

  it("the region trends answer the portfolio arrows, and bad ids are refused", async () => {
    const sites = await q(db, `SELECT region_id FROM sites WHERE region_id IS NOT NULL GROUP BY region_id ORDER BY region_id LIMIT 2`);
    const ids = (sites as { region_id: number }[]).map((s) => s.region_id);
    expect(ids.length).toBeGreaterThan(0);
    const a = await actor(app, db, { level: "view", grants: G("dashboard", "view"), regions: ids, modules: null });
    try {
      const res = await a.api.call("get", `/dashboard/site-health/regions-trend?ids=${ids.join(",")}`);
      expect(res.status).toBe(200);
      expect(res.body.regions.length).toBe(ids.length);
      for (const row of res.body.regions as { region_id: number; direction: string }[]) {
        expect(ids).toContain(row.region_id);
        expect(["up", "down", "flat", "none"]).toContain(row.direction);
      }
      expect((await a.api.call("get", "/dashboard/site-health/regions-trend")).status).toBe(422);
      expect((await a.api.call("get", "/dashboard/site-health/regions-trend?ids=abc")).status).toBe(422);
      expect((await a.api.call("get", "/dashboard/site-health/regions-trend?ids=0")).status).toBe(422);
    } finally {
      await db.query(`DELETE FROM region_health_history WHERE region_id = ANY($1::int[])`, [ids]);
    }
  });

  it("a caller with no dashboard right is refused, exactly like GET /dashboard/health", async () => {
    const none = await actor(app, db, { level: "view", grants: G("messages", "view"), regions: [7], modules: null });
    expect((await none.api.call("get", "/dashboard/project-health/trend")).status).toBe(403);
    expect((await none.api.call("get", "/settings/dashboard/health-alerts")).status).toBe(403);
  });

  it("health alerts (migration 10541): reads the default, admin-only write, range rules, version, audit, and one notification per user and day", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/dashboard/health-alerts");
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    expect(cur.body.threshold).toBe(10);
    expect(cur.body.stale_days).toBe(7);
    const v0 = cur.body.version as number;
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/health-alerts", b, h);
    const ok = { enabled: true, threshold: 1, stale_days: 7, reason: "Owner turns the health alerts on" };
    const sites = await q(db, `SELECT id::text AS id, region_id, site_code FROM sites WHERE region_id IS NOT NULL ORDER BY created_at LIMIT 1`);
    const site = sites[0] as { id: string; region_id: number; site_code: string };
    const admins = await q(db, `SELECT u AS id FROM notify_admin_ids() AS u LIMIT 1`);
    expect(admins.length).toBeGreaterThan(0);
    const watcher = (admins[0] as { id: string }).id;
    try {
      // a reader without admin.settings edit may read but not write
      const g = await actor(app, db, { level: "view", grants: G("dashboard", "view"), regions: [site.region_id], modules: null });
      expect((await g.api.call("put", "/settings/dashboard/health-alerts", ok, { "If-Match": etag })).status).toBe(403);
      // If-Match is required; a stale version is refused
      expect((await admin.api.call("put", "/settings/dashboard/health-alerts", ok)).status).toBe(428);
      expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
      // ranges; a key the contract does not know is refused before the database
      expect((await put({ enabled: true, threshold: 0, stale_days: 7, reason: "Range test" })).status).toBe(422);
      expect(codesOf((await put({ enabled: true, threshold: 0, stale_days: 7, reason: "Range test" })).body)).toContain("/threshold:invalid");
      expect((await put({ enabled: true, threshold: 10, stale_days: 0, reason: "Range test" })).status).toBe(422);
      expect((await put({ enabled: true, threshold: 10, stale_days: 7, reason: "Extra key", other: 1 })).status).toBe(422);
      expect((await put({ enabled: true, threshold: 10, stale_days: 7, reason: "" })).status).toBe(422);

      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.enabled).toBe(true);
      expect(saved.body.threshold).toBe(1);
      expect(saved.body.version).toBe(v0 + 1);
      expect((await put(ok)).status).toBe(412);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'health_alerts_update' AND entity_id = 'dashboard.health_alerts'`);
      expect(au.length).toBeGreaterThan(0);

      // the alert check itself, at the database level: a band change with a
      // follower notifies once a day; a second move the same day only updates
      // the unread notification's body and counts in the digest
      await db.query(`DELETE FROM watches WHERE user_id = $1 AND entity_type = 'site' AND entity_id = $2`, [watcher, site.id]);
      await db.query(`INSERT INTO watches (user_id, entity_type, entity_id) VALUES ($1, 'site', $2)`, [watcher, site.id]);
      const first = await q(db, `SELECT health_score_alert_check($1, $2, 60, 'red', 80, 'amber') AS j`, [site.id, site.region_id]);
      const fj = first[0]!.j as { sent: boolean; recipients: number; notified: number };
      expect(fj.sent).toBe(true);
      expect(fj.recipients).toBe(1);
      expect(fj.notified).toBe(1);
      const notes = await q(db, `SELECT id, title, body FROM notifications WHERE user_id = $1 AND kind = 'health_score_changed' AND created_at::date = CURRENT_DATE`, [watcher]);
      expect(notes.length).toBe(1);
      expect((notes[0] as { title: string }).title).toContain(site.site_code);
      expect((notes[0] as { body: string }).body).toContain("60 (red)");
      const dig = await q(db, `SELECT changes, last_score FROM health_score_alerts WHERE user_id = $1 AND site_id = $2 AND day = CURRENT_DATE`, [watcher, site.id]);
      expect(dig.length).toBe(1);
      expect((dig[0] as { changes: number }).changes).toBe(1);
      const second = await q(db, `SELECT health_score_alert_check($1, $2, 55, 'red', 60, 'red') AS j`, [site.id, site.region_id]);
      const sj = second[0]!.j as { sent: boolean; notified: number };
      expect(sj.notified).toBe(0);
      const notes2 = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'health_score_changed' AND created_at::date = CURRENT_DATE`, [watcher])).rows;
      expect(notes2[0]!.n).toBe(1);
      const dig2 = await q(db, `SELECT changes, last_score, body FROM health_score_alerts a JOIN notifications n ON n.id = a.notification_id WHERE a.user_id = $1 AND a.site_id = $2 AND a.day = CURRENT_DATE`, [watcher, site.id]);
      expect((dig2[0] as { changes: number }).changes).toBe(2);
      expect((dig2[0] as { last_score: number }).last_score).toBe(55);
      expect((dig2[0] as { body: string }).body).toContain("55 (red)");
    } finally {
      await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'health_score_changed'`, [watcher]);
      await db.query(`DELETE FROM health_score_alerts WHERE user_id = $1`, [watcher]);
      await db.query(`DELETE FROM watches WHERE user_id = $1 AND entity_type = 'site' AND entity_id = $2`, [watcher, site.id]);
      const now = await admin.api.call("get", "/settings/dashboard/health-alerts");
      await admin.api.call("put", "/settings/dashboard/health-alerts", { enabled: false, threshold: 10, stale_days: 7, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });
});
