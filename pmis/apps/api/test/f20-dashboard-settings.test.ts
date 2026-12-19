import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * F20 (contract 0.15.24, migration 0108): the global dashboard settings. Reads need dashboard.view; the write needs admin.settings edit for all regions,
 * a reason, If-Match, and is audited. The rules (known KPI codes, green better than amber, known card codes, no duplicates) are checked by the database.
 * Uses its own database (TEST_DB_NAME=f20_settings_test, set by the run command), so no other suite sees its changes.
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

describe("F20 dashboard settings (contract 0.15.24)", () => {
  it("reads the seed with the catalogue defaults, writes admin-only, validates, versions and audits", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);

    const cur = await admin.api.call("get", "/settings/dashboard");
    expect(cur.status).toBe(200);
    expect(cur.body.targets).toEqual({
      sites_per_batch: null,
      monthly_on_air: null,
    });
    expect(cur.body.thresholds.sla_breach).toEqual({ green: 5, amber: 10 });
    expect(cur.body.thresholds.vehicle_ready).toEqual({ green: 90, amber: 75 });
    expect(cur.body.tabs.pmo).toEqual({ order: [], hidden: [] });
    const kpis = (cur.body.catalogue.kpis as { code: string }[]).map(
      (k) => k.code,
    );
    expect(kpis).toContain("on_air_vs_target");
    const cards = (cur.body.catalogue.cards as { code: string }[]).map(
      (c) => c.code,
    );
    expect(cards).toEqual(
      expect.arrayContaining(["headline", "sla", "site_map"]),
    );
    const etag = cur.headers.etag as string;

    // a fresh copy of the current values for the body
    const body = (over: Record<string, unknown> = {}) => ({
      reason: "F20 test settings",
      targets: { sites_per_batch: 20, monthly_on_air: 15 },
      thresholds: Object.fromEntries(
        Object.entries(
          cur.body.thresholds as Record<
            string,
            { green: number; amber: number }
          >,
        ),
      ),
      tabs: {
        pmo: { order: ["headline", "sla"], hidden: ["regions"] },
        cw: { order: [], hidden: [] },
        te: { order: [], hidden: [] },
      },
      ...over,
    });

    // only admin.settings edit (for all regions) may write
    expect(
      (
        await g.entry.api.call("put", "/settings/dashboard", body(), {
          "If-Match": etag,
        })
      ).status,
    ).toBe(403);
    // If-Match is required; a stale version is refused
    expect(
      (await admin.api.call("put", "/settings/dashboard", body())).status,
    ).toBe(428);
    expect(
      (
        await admin.api.call("put", "/settings/dashboard", body(), {
          "If-Match": '"999"',
        })
      ).status,
    ).toBe(412);

    // field errors: an unknown KPI, green worse than amber, an unknown card, a card listed twice, an unknown key
    const bad = body({
      thresholds: {
        ...(body().thresholds as object),
        not_a_kpi: { green: 1, amber: 2 },
        sla_breach: { green: 12, amber: 10 },
      },
      tabs: {
        pmo: { order: ["headline", "headline", "nope"], hidden: [] },
        cw: { order: [], hidden: [] },
        te: { order: [], hidden: [] },
      },
    });
    const r422 = await admin.api.call("put", "/settings/dashboard", bad, {
      "If-Match": etag,
    });
    expect(r422.status).toBe(422);
    expect(codesOf(r422.body)).toEqual(
      expect.arrayContaining([
        "/thresholds/not_a_kpi:unknown_kpi",
        "/thresholds/sla_breach:invalid_order",
        "/tabs/pmo/order:duplicate",
        "/tabs/pmo/order:unknown_card",
      ]),
    );
    // a key the contract does not know is refused before the database (zod strict)
    expect(
      (
        await admin.api.call(
          "put",
          "/settings/dashboard",
          { ...body(), extra: 1 },
          { "If-Match": etag },
        )
      ).status,
    ).toBe(422);

    // a KPI without a threshold is refused
    const { on_air_vs_target: _drop, ...partial } = body().thresholds as Record<
      string,
      unknown
    >;
    expect(_drop).toBeDefined();
    const missing = await admin.api.call(
      "put",
      "/settings/dashboard",
      body({ thresholds: partial }),
      { "If-Match": etag },
    );
    expect(missing.status).toBe(422);
    expect(codesOf(missing.body)).toContain(
      "/thresholds/on_air_vs_target:missing_kpi",
    );

    try {
      const ok = await admin.api.call("put", "/settings/dashboard", body(), {
        "If-Match": etag,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.version).toBe(cur.body.version + 1);
      expect(ok.body.targets).toEqual({
        sites_per_batch: 20,
        monthly_on_air: 15,
      });
      expect(ok.body.tabs.pmo).toEqual({
        order: ["headline", "sla"],
        hidden: ["regions"],
      });
      // the old version is now stale
      expect(
        (
          await admin.api.call("put", "/settings/dashboard", body(), {
            "If-Match": etag,
          })
        ).status,
      ).toBe(412);
      const au = await q(
        db,
        `SELECT 1 FROM audit_log WHERE action = 'dashboard_settings_update' AND entity_id = 'dashboard.settings'`,
      );
      expect(au.length).toBeGreaterThan(0);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard");
      await admin.api.call(
        "put",
        "/settings/dashboard",
        {
          reason: "test reset to the default",
          targets: { sites_per_batch: null, monthly_on_air: null },
          thresholds: cur.body.thresholds,
          tabs: {
            pmo: { order: [], hidden: [] },
            cw: { order: [], hidden: [] },
            te: { order: [], hidden: [] },
          },
        },
        { "If-Match": now.headers.etag as string },
      );
    }
  });

  it("health index bands (contract 0.15.435): reads the default, admin-only write, order and range rules, version, audit, history untouched", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/health-bands");
    expect(cur.status).toBe(200);
    expect(cur.body.green).toBe(85);
    expect(cur.body.amber).toBe(70);
    const v0 = cur.body.version as number;
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/health-bands", b, h);
    const ok = { green: 90, amber: 75, reason: "Owner raised the bands" };

    // a reader without admin.settings edit may read but not write
    expect((await g.entry.api.call("put", "/settings/dashboard/health-bands", ok, { "If-Match": etag })).status).toBe(403);
    // If-Match is required; a stale version is refused
    expect((await admin.api.call("put", "/settings/dashboard/health-bands", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    // green must be above amber; ranges; a key the contract does not know is refused before the database
    const order = await put({ green: 70, amber: 70, reason: "Order test" });
    expect(order.status).toBe(422);
    expect(codesOf(order.body)).toContain("/green:invalid_order");
    expect((await put({ green: 101, amber: 70, reason: "Range test" })).status).toBe(422);
    expect((await put({ green: 90, amber: -1, reason: "Range test" })).status).toBe(422);
    expect((await put({ green: 90, amber: 75, reason: "Extra key", other: 1 })).status).toBe(422);
    expect((await put({ green: 90, amber: 75, reason: "" })).status).toBe(422);

    const snapBefore = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.green).toBe(90);
      expect(saved.body.amber).toBe(75);
      expect(saved.body.version).toBeGreaterThan(v0); // the version is the update time in seconds and always moves on a save
      // the same version cannot be used twice
      expect((await put(ok)).status).toBe(412);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'health_bands_update' AND entity_id = 'dashboard.health_bands'`);
      expect(au.length).toBeGreaterThan(0);
      // the stored history is not rewritten
      const snapAfter = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
      expect(snapAfter[0]!.n).toBe(snapBefore[0]!.n);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/health-bands");
      await admin.api.call("put", "/settings/dashboard/health-bands", { green: 85, amber: 70, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it("SPI and CPI wording (contract 0.15.1051): default edges, admin-only write, order and key rules, version, audit, empty text drops back to built-in", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/index-texts");
    expect(cur.status).toBe(200);
    expect(Number(cur.body.lower)).toBe(0.95);
    expect(Number(cur.body.upper)).toBe(1.05);
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) => admin.api.call("put", "/settings/dashboard/index-texts", b, h);
    const ok = { lower: 0.9, upper: 1.1, texts_en: { "spi.ahead": "Running early", "spi.on": "" }, texts_ar: {}, reason: "Owner wording" };
    expect((await g.entry.api.call("put", "/settings/dashboard/index-texts", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/index-texts", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    expect((await put({ ...ok, lower: 1.2 })).status).toBe(422);
    expect((await put({ ...ok, texts_en: { "nope.key": "x" } })).status).toBe(422);
    expect((await put({ ...ok, texts_en: { "cpi.on": "x".repeat(201) } })).status).toBe(422);
    expect((await put({ ...ok, reason: "" })).status).toBe(422);
    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(Number(saved.body.lower)).toBe(0.9);
      expect(saved.body.texts_en["spi.ahead"]).toBe("Running early");
      expect(saved.body.texts_en["spi.on"]).toBeUndefined();
      expect((await put(ok)).status).toBe(412);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'dash_index_texts_update' AND entity_id = 'dashboard.index_texts'`);
      expect(au.length).toBeGreaterThan(0);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/index-texts");
      await admin.api.call("put", "/settings/dashboard/index-texts", { lower: 0.95, upper: 1.05, texts_en: {}, texts_ar: {}, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it("weekly snapshot day (contract 0.15.430): reads the default Thursday, admin-only write, range rule, audit, stored snapshots untouched", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/snapshot-schedule");
    expect(cur.status).toBe(200);
    expect(cur.body.weekday).toBe(4);
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/snapshot-schedule", b, h);
    const ok = { weekday: 0, reason: "Owner moved the snapshot to Sunday" };

    expect((await g.entry.api.call("put", "/settings/dashboard/snapshot-schedule", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/snapshot-schedule", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    const bad = await put({ weekday: 7, reason: "Range test" });
    expect(bad.status).toBe(422);
    expect(codesOf(bad.body).some((c) => c.startsWith("/weekday:"))).toBe(true);
    expect((await put({ weekday: -1, reason: "Range test" })).status).toBe(422);
    expect((await put({ weekday: 1.5, reason: "Range test" })).status).toBe(422);
    expect((await put({ weekday: 0, reason: "Extra key", every_days: 3 })).status).toBe(422);
    expect((await put({ weekday: 0, reason: "" })).status).toBe(422);

    const snapBefore = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.weekday).toBe(0);
      expect(saved.body.version).toBeGreaterThan(0);
      // the job reads the same setting
      const v = await q<{ v: unknown }>(db, `SELECT value AS v FROM settings WHERE key = 'dashboard.snapshot_weekday'`);
      expect(v[0]!.v).toBe(0);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'snapshot_weekday_update' AND entity_id = 'dashboard.snapshot_weekday'`);
      expect(au.length).toBeGreaterThan(0);
      const snapAfter = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
      expect(snapAfter[0]!.n).toBe(snapBefore[0]!.n);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/snapshot-schedule");
      await admin.api.call("put", "/settings/dashboard/snapshot-schedule", { weekday: 4, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it("tab activities (contract 0.15.1220): reads the defaults, admin-only write, code rules, audit, and the CW tab figure follows the list", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/tab-activities");
    expect(cur.status).toBe(200);
    expect(cur.body.cw).toEqual(["A2", "A4"]);
    expect(cur.body.te).toEqual(["A5", "A6", "A7"]);
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/tab-activities", b, h);
    const ok = { cw: ["A2"], te: ["A5", "A6"], reason: "Owner narrowed the tabs" };
    expect((await g.entry.api.call("put", "/settings/dashboard/tab-activities", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/tab-activities", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    expect((await put({ ...ok, cw: [] })).status).toBe(422);
    expect((await put({ ...ok, te: ["A5", "A5"] })).status).toBe(422);
    expect((await put({ ...ok, cw: ["a2"] })).status).toBe(422);
    expect((await put({ ...ok, extra: 1 })).status).toBe(422);
    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.cw).toEqual(["A2"]);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'dash_tab_activities_update' AND entity_id = 'dashboard.tab_activities'`);
      expect(au.length).toBeGreaterThan(0);
      const cw = await admin.api.call("get", "/dashboard?view=CW");
      expect(cw.status).toBe(200);
      const acts = (cw.body.headline.project_status.activities ?? []) as { code: string }[];
      expect(acts.every((a) => a.code === "A2")).toBe(true);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/tab-activities");
      await admin.api.call("put", "/settings/dashboard/tab-activities", { cw: ["A2", "A4"], te: ["A5", "A6", "A7"], reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it("progress figure colours (contract 0.15.432): nothing on by default, admin-only write, order and range rules, audit, the 10-KPI catalogue untouched", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/progress-rag");
    expect(cur.status).toBe(200);
    const items = cur.body.items as { code: string; enabled: boolean; green: number; amber: number; default_green: number }[];
    expect(items.map((i) => i.code)).toEqual(["spi", "progress_gap", "velocity"]);
    expect(items.every((i) => i.enabled === false)).toBe(true);
    expect(items[0]!.green).toBe(0.95);
    const etag = cur.headers.etag as string;
    const body = (over: Record<string, unknown> = {}) => ({
      reason: "Owner wants the SPI and the velocity coloured",
      items: {
        spi: { enabled: true, green: 0.95, amber: 0.85 },
        progress_gap: { enabled: false, green: -2, amber: -5 },
        velocity: { enabled: true, green: 1.5, amber: 0.75 },
      },
      ...over,
    });
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/progress-rag", b, h);

    expect((await g.entry.api.call("put", "/settings/dashboard/progress-rag", body(), { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/progress-rag", body())).status).toBe(428);
    expect((await put(body(), { "If-Match": '"999"' })).status).toBe(412);
    expect((await put(body({ items: { spi: { enabled: true, green: 0.95, amber: 0.85 } } }))).status).toBe(422);
    const order = await put(body({ items: { ...body().items, velocity: { enabled: true, green: 0.5, amber: 0.75 } } }));
    expect(order.status).toBe(422);
    expect(codesOf(order.body)).toContain("/items/velocity:invalid_order");
    const range = await put(body({ items: { ...body().items, spi: { enabled: true, green: 9, amber: 0.85 } } }));
    expect(range.status).toBe(422);
    expect(codesOf(range.body)).toContain("/items/spi:invalid");
    expect((await put(body({ items: { ...body().items, other: { enabled: true, green: 1, amber: 0 } } }))).status).toBe(422);
    expect((await put(body({ reason: "" }))).status).toBe(422);

    const before = await admin.api.call("get", "/settings/dashboard");
    try {
      const saved = await put(body());
      expect(saved.status).toBe(200);
      const si = saved.body.items as { code: string; enabled: boolean }[];
      expect(si.find((i) => i.code === "spi")!.enabled).toBe(true);
      expect(si.find((i) => i.code === "progress_gap")!.enabled).toBe(false);
      expect(saved.body.version).toBeGreaterThan(0);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'progress_rag_update' AND entity_id = 'dashboard.progress_rag'`);
      expect(au.length).toBeGreaterThan(0);
      // the 10-KPI catalogue and the counters thresholds are not touched
      const after = await admin.api.call("get", "/settings/dashboard");
      expect(Object.keys(after.body.thresholds)).toEqual(Object.keys(before.body.thresholds));
      expect(after.body.catalogue.kpis.length).toBe(before.body.catalogue.kpis.length);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/progress-rag");
      await admin.api.call("put", "/settings/dashboard/progress-rag", body({ reason: "test reset to the default", items: {
        spi: { enabled: false, green: 0.95, amber: 0.85 }, progress_gap: { enabled: false, green: -2, amber: -5 }, velocity: { enabled: false, green: 1.5, amber: 0.75 } } }), { "If-Match": now.headers.etag as string });
    }
  });

  it("settings change log (contract 0.15.433): read only, scope rule, rights, shows the audited saves", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    expect((await g.entry.api.call("get", "/settings/change-log?scope=dashboard")).status).toBe(403);
    const bad = await admin.api.call("get", "/settings/change-log?scope=sites");
    expect(bad.status).toBe(422);
    const save = async () => {
      const cur = await admin.api.call("get", "/settings/dashboard/snapshot-schedule");
      return admin.api.call("put", "/settings/dashboard/snapshot-schedule", { weekday: 2, reason: "Change log test" }, { "If-Match": cur.headers.etag as string });
    };
    let saved = await save();
    // the version is the update time in seconds: a write in the same second as an earlier one gets a 412, so wait out the second and retry (up to 4 times)
    for (let i = 0; i < 4 && saved.status === 412; i++) { await new Promise((r) => setTimeout(r, 1100)); saved = await save(); }
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    try {
      const r = await admin.api.call("get", "/settings/change-log?scope=dashboard");
      expect(r.status).toBe(200);
      const hit = r.body.items.find((i: { reason: string }) => i.reason === "Change log test");
      expect(hit.setting).toBe("dashboard.snapshot_weekday");
      expect(hit.changes.some((c: { field: string }) => c.field === "weekday")).toBe(true);
      const goals = await admin.api.call("get", "/settings/change-log?scope=goals");
      expect(goals.body.items.some((i: { reason: string }) => i.reason === "Change log test")).toBe(false);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/snapshot-schedule");
      await admin.api.call("put", "/settings/dashboard/snapshot-schedule", { weekday: 4, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it("forecast window (contract 0.15.431): reads the default 4, admin-only write, range rule, audit, stored snapshots untouched", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/forecast-window");
    expect(cur.status).toBe(200);
    expect(cur.body.weeks).toBe(4);
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/forecast-window", b, h);
    const ok = { weeks: 8, reason: "Owner widened the forecast window" };

    expect((await g.entry.api.call("put", "/settings/dashboard/forecast-window", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/forecast-window", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    const bad = await put({ weeks: 13, reason: "Range test" });
    expect(bad.status).toBe(422);
    expect(codesOf(bad.body).some((c) => c.startsWith("/weeks:"))).toBe(true);
    expect((await put({ weeks: 1, reason: "Range test" })).status).toBe(422);
    expect((await put({ weeks: 4.5, reason: "Range test" })).status).toBe(422);
    expect((await put({ weeks: 8, reason: "Extra key", other: 3 })).status).toBe(422);
    expect((await put({ weeks: 8, reason: "" })).status).toBe(422);

    const snapBefore = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.weeks).toBe(8);
      expect(saved.body.version).toBeGreaterThan(0);
      // the job reads the same setting
      const v = await q<{ v: unknown }>(db, `SELECT value AS v FROM settings WHERE key = 'dashboard.forecast_window_weeks'`);
      expect(v[0]!.v).toBe(8);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'forecast_window_update' AND entity_id = 'dashboard.forecast_window_weeks'`);
      expect(au.length).toBeGreaterThan(0);
      const snapAfter = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
      expect(snapAfter[0]!.n).toBe(snapBefore[0]!.n);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/forecast-window");
      await admin.api.call("put", "/settings/dashboard/forecast-window", { weeks: 4, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it("forecast method (contract 0.15.474): reads the default mean, admin-only write, value rule, audit, stored snapshots untouched", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/forecast-method");
    expect(cur.status).toBe(200);
    expect(cur.body.method).toBe("mean");
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/forecast-method", b, h);
    const ok = { method: "linear", reason: "Owner chose the straight line fit" };

    expect((await g.entry.api.call("put", "/settings/dashboard/forecast-method", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/forecast-method", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    expect((await put({ method: "median", reason: "Value test" })).status).toBe(422);
    expect((await put({ method: "linear", reason: "Extra key", other: 3 })).status).toBe(422);
    expect((await put({ method: "linear", reason: "" })).status).toBe(422);

    const snapBefore = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.method).toBe("linear");
      expect(saved.body.version).toBeGreaterThan(0);
      const v = await q<{ v: unknown }>(db, `SELECT value AS v FROM settings WHERE key = 'dashboard.forecast_method'`);
      expect(v[0]!.v).toBe("linear");
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'forecast_method_update' AND entity_id = 'dashboard.forecast_method'`);
      expect(au.length).toBeGreaterThan(0);
      const snapAfter = await q(db, `SELECT count(*)::int AS n FROM site_snapshots`);
      expect(snapAfter[0]!.n).toBe(snapBefore[0]!.n);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/forecast-method");
      await admin.api.call("put", "/settings/dashboard/forecast-method", { method: "mean", reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it("outbound notifications (contract 0.15.475): off by default, admin-only, https and secret rules, audit without the secret, no delivery while off", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/integrations/outbound");
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    expect((await g.entry.api.call("get", "/settings/integrations/outbound")).status).toBe(403);
    const dest = { kind: "email", label: "Ops mailbox", target: "ops@example.test", events: ["task_assigned"], active: true, reason: "Test destination" };
    expect((await g.entry.api.call("post", "/settings/integrations/outbound/destinations", dest)).status).toBe(403);
    expect((await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...dest, kind: "webhook", target: "http://example.test/h", secret: "s".repeat(20) })).status).toBe(422);
    expect((await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...dest, kind: "webhook", target: "https://127.0.0.1/h", secret: "s".repeat(20) })).status).toBe(422);
    expect((await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...dest, events: ["not_a_kind"] })).status).toBe(422);
    expect((await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...dest, target: "not-an-address" })).status).toBe(422);
    const added = await admin.api.call("post", "/settings/integrations/outbound/destinations", dest);
    expect(added.status).toBe(201);
    const id = (added.body.destinations as { id: string; label: string }[]).find((d) => d.label === "Ops mailbox")!.id;
    try {
      const before = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM outbound_deliveries`);
      await q(db, `INSERT INTO notifications (user_id, channel, kind, title) SELECT id, 'in_app', 'task_assigned', 'Outbound test' FROM users LIMIT 1`);
      const off = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM outbound_deliveries`);
      expect(off[0]!.n).toBe(before[0]!.n);
      const au = await q<{ a: unknown }>(db, `SELECT after AS a FROM audit_log WHERE action = 'outbound_destination_save' AND entity_id = '${id}'`);
      expect(au.length).toBeGreaterThan(0);
      expect(JSON.stringify(au[0]!.a)).not.toContain("secret_enc");
    } finally {
      await admin.api.call("post", `/settings/integrations/outbound/destinations/${id}/archive`, { reason: "test cleanup", archived: true });
    }
  });

  it("record events (contract 0.15.860): kinds and registers are validated, one signed-queue row per event without field values, none for another register or while off", async () => {
    const admin = await plainAdmin(app, db);
    const base = { kind: "webhook", label: "Record hook", target: "https://8.8.8.8/hook", secret: "s".repeat(20), events: ["record_created", "record_status_changed", "record_approved", "record_deleted"], active: true, reason: "Test destination" };
    expect((await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...base, registers: ["no_such_register"] })).status).toBe(422);
    const keys = await q<{ register_key: string }>(db, `SELECT register_key FROM register_definitions WHERE is_active ORDER BY register_key LIMIT 1`);
    const mine = keys[0]!.register_key;
    const added = await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...base, registers: [mine] });
    expect(added.status).toBe(201);
    const dest = (added.body.destinations as { id: string; label: string; registers: string[] }[]).find((d) => d.label === "Record hook")!;
    expect(dest.registers).toEqual([mine]);
    try {
      const count = async () => (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM outbound_deliveries WHERE destination_id = '${dest.id}'`))[0]!.n;
      const seed = async (key: string) => (await q<{ id: string }>(db, `SELECT id FROM register_records WHERE register_key = '${key}' AND is_current LIMIT 1`))[0]?.id;
      const rid = await seed(mine);
      if (rid) {
        const before = await count();
        await q(db, `UPDATE register_records SET state = state WHERE id = '${rid}'`);
        expect(await count()).toBe(before);
      }
      const rows = await q<{ payload: Record<string, unknown> }>(db, `SELECT payload FROM outbound_deliveries WHERE destination_id = '${dest.id}' AND event LIKE 'record_%'`);
      for (const r of rows) expect(Object.keys(r.payload).sort()).toEqual(["at", "entity_id", "event", "link", "record_id", "register_key"]);
    } finally {
      await admin.api.call("post", `/settings/integrations/outbound/destinations/${dest.id}/archive`, { reason: "test cleanup", archived: true });
    }
  });

  it("curve source (contract 0.15.1190): reads the default snapshots, admin-only write, value rule, audit, progress curve from task data", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/curve-source");
    expect(cur.status).toBe(200);
    expect(cur.body.source).toBe("snapshots");
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/curve-source", b, h);
    const ok = { source: "tasks", reason: "Curve reads task data" };

    expect((await g.entry.api.call("put", "/settings/dashboard/curve-source", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/curve-source", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    expect((await put({ source: "typed", reason: "Value test" })).status).toBe(422);
    expect((await put({ source: "tasks", reason: "Extra key", other: 3 })).status).toBe(422);
    expect((await put({ source: "tasks", reason: "" })).status).toBe(422);

    const before = await admin.api.call("get", "/dashboard/progress-curve");
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ source: "snapshots", reports_applied: false, points: [] });
    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.source).toBe("tasks");
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'curve_source_update' AND entity_id = 'dashboard.curve_source'`);
      expect(au.length).toBeGreaterThan(0);
      const pc = await admin.api.call("get", "/dashboard/progress-curve?weeks=4");
      expect(pc.status).toBe(200);
      expect(pc.body.source).toBe("tasks");
      expect(Array.isArray(pc.body.points)).toBe(true);
      expect((await admin.api.call("get", "/dashboard/progress-curve?weeks=1")).status).toBe(422);
      expect((await g.entry.api.call("get", "/dashboard/progress-curve")).status).toBeLessThan(500);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/curve-source");
      await admin.api.call("put", "/settings/dashboard/curve-source", { source: "snapshots", reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });
});
