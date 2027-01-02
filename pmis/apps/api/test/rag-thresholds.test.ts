import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { actor, plainAdmin } from "./wf-helpers";

/**
 * ENG-19 (contract 0.15.4918, migration 4918): the one home of every red/amber/green threshold. Any signed-in user reads the
 * catalogue (off by default, the agreed numbers as suggestions); the write needs admin.settings edit for all regions, a reason
 * and If-Match, and is audited as rag_thresholds_update. The engine rag_colour is checked directly in the database.
 * The suite restores every context it touches, so the shared test database keeps the all-off defaults.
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

const codesOf = (body: { errors?: { code: string; path?: string }[] }): string[] =>
  (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

describe("RAG thresholds (contract 0.15.4918)", () => {
  it("reads the catalogue (all off, agreed defaults), writes admin-only with If-Match, validates, versions and audits", async () => {
    const admin = await plainAdmin(app, db);
    // a signed-in reader without admin.settings: the catalogue is readable, the write is not
    const reader = await actor(app, db, { level: "entry", grants: [["sites", "view"]], regions: [7], modules: null });

    const cur = await admin.api.call("get", "/settings/rag-thresholds");
    expect(cur.status).toBe(200);
    expect(cur.body.items.length).toBe(28);
    // 4918 carries the previously enabled thresholds over unchanged (nothing resets on deploy): the four contractor_*
    // items and the health bands stay enabled, every new context starts off. The kpi_* items carry the dashboard KPI
    // thresholds, so they are enabled once those thresholds are stored (the seed, or any dashboard settings save in
    // this shared database) and off before that; either state is the carried behaviour.
    const carried = new Set(["contractor_snag_return_pct", "contractor_quality_fail_pct", "contractor_snag_overdue_pct", "contractor_contract_expiry_days", "health_score"]);
    for (const it of cur.body.items as { code: string; enabled: boolean }[]) {
      if (it.code.startsWith("kpi_")) continue;
      expect(it.enabled, it.code).toBe(carried.has(it.code));
    }
    const byCode = new Map(
      (cur.body.items as { code: string; green: number; amber: number; direction: string }[]).map((x) => [x.code, x]),
    );
    // the carried-over defaults of the migrated implementations and the new contexts
    expect(byCode.get("risk_matrix")).toMatchObject({ green: 4, amber: 9, direction: "lower" });
    expect(byCode.get("site_open_snags")).toMatchObject({ green: 0, amber: 3, direction: "lower" });
    expect(byCode.get("warehouse_receive_rate")).toMatchObject({ green: 90, amber: 75, direction: "higher" });
    expect(byCode.get("delay_risk")).toMatchObject({ green: 29, amber: 59, direction: "lower" });
    // the health and contractor-ranking bands are contexts of the one store
    expect(byCode.get("health_score")).toMatchObject({ green: 85, amber: 70, direction: "higher", enabled: true });
    expect(byCode.get("contractor_ranking")).toMatchObject({ green: 80, amber: 60, direction: "higher", enabled: false });
    // any signed-in user reads the numbers (they only colour what the reader already sees)
    const read = await reader.api.call("get", "/settings/rag-thresholds");
    expect(read.status).toBe(200);
    const etag = cur.headers.etag as string;

    const body = (items: Record<string, unknown>) => ({ reason: "ENG-19 test thresholds", items });

    // only admin.settings edit (for all regions) may write
    expect(
      (await reader.api.call("put", "/settings/rag-thresholds", body({}), { "If-Match": etag })).status,
    ).toBe(403);
    // If-Match is required; a stale version is refused
    expect((await admin.api.call("put", "/settings/rag-thresholds", body({}))).status).toBe(428);
    // a stale version is refused before the new values are applied; the body must be valid, the database validates first
    expect(
      (await admin.api.call("put", "/settings/rag-thresholds", body({ site_open_snags: { enabled: true, green: 1, amber: 4 } }), { "If-Match": '"999"' })).status,
    ).toBe(412);

    // the database validates: an unknown context, the order per direction, the range
    const bad = await admin.api.call(
      "put",
      "/settings/rag-thresholds",
      body({
        not_a_context: { enabled: true, green: 1, amber: 2 },
        site_open_snags: { enabled: true, green: 5, amber: 2 },
        warehouse_receive_rate: { enabled: true, green: 50, amber: 80 },
        site_tasks_late_pct: { enabled: true, green: 101, amber: 3 },
      }),
      { "If-Match": etag },
    );
    expect(bad.status).toBe(422);
    expect(codesOf(bad.body)).toEqual(
      expect.arrayContaining([
        "/items/not_a_context:unknown_key",
        "/items/site_open_snags:invalid_order",
        "/items/warehouse_receive_rate:invalid_order",
        "/items/site_tasks_late_pct:invalid",
      ]),
    );
    // a key the contract does not know is refused before the database (zod strict)
    expect(
      (await admin.api.call("put", "/settings/rag-thresholds", { ...body({}), extra: 1 }, { "If-Match": etag })).status,
    ).toBe(422);

    try {
      const ok = await admin.api.call(
        "put",
        "/settings/rag-thresholds",
        body({ site_open_snags: { enabled: true, green: 1, amber: 4 } }),
        { "If-Match": etag },
      );
      expect(ok.status).toBe(200);
      expect(ok.body.version).toBeGreaterThanOrEqual(cur.body.version + 1); // the version is the settings etag (epoch seconds), not a counter
      const snags = (ok.body.items as { code: string }[]).find((x) => x.code === "site_open_snags");
      expect(snags).toMatchObject({ enabled: true, green: 1, amber: 4 });
      // a partial write leaves the other contexts as they were
      const matrix = (ok.body.items as { code: string }[]).find((x) => x.code === "risk_matrix");
      expect(matrix).toMatchObject({ enabled: false, green: 4, amber: 9 });
      // the old version is now stale
      expect(
        (
          await admin.api.call(
            "put",
            "/settings/rag-thresholds",
            body({ site_open_snags: { enabled: true, green: 1, amber: 4 } }),
            { "If-Match": etag },
          )
        ).status,
      ).toBe(412);
      const au = await q(
        db,
        `SELECT 1 FROM audit_log WHERE action = 'rag_thresholds_update' AND entity_id = 'rag.thresholds'`,
      );
      expect(au.length).toBeGreaterThan(0);
      // the resolved store the consumers read carries the stored numbers while the context is on
      const resolved = await q(db, `SELECT rag_contexts_resolved() AS j`);
      const ctxs = resolved[0]!.j as { code: string; enabled: boolean; green: number; amber: number }[];
      expect(ctxs.find((x) => x.code === "site_open_snags")).toMatchObject({ enabled: true, green: 1, amber: 4 });
    } finally {
      const now = await admin.api.call("get", "/settings/rag-thresholds");
      await admin.api.call(
        "put",
        "/settings/rag-thresholds",
        { reason: "test reset to the default", items: { site_open_snags: { enabled: false, green: 0, amber: 3 } } },
        { "If-Match": now.headers.etag as string },
      );
    }
  });

  it("the progress adapter stores the progress_* contexts and errors in the client's keys (no double prefix)", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/dashboard/progress-rag");
    expect(cur.status).toBe(200);
    const etag = cur.headers.etag as string;
    const items = {
      spi: { enabled: true, green: 0.95, amber: 0.85 },
      progress_gap: { enabled: false, green: -2, amber: -5 },
      velocity: { enabled: true, green: 1.5, amber: 0.75 },
    };
    const body = (over: Record<string, unknown> = {}) => ({ reason: "ENG-19 adapter key mapping", items, ...over });
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard/progress-rag", b, h);

    // the error paths name the key the client sent, not the store key
    const order = await put(body({ items: { ...items, velocity: { enabled: true, green: 0.5, amber: 0.75 } } }));
    expect(order.status).toBe(422);
    expect(codesOf(order.body)).toContain("/items/velocity:invalid_order");
    expect(codesOf(order.body)).not.toContain("/items/progress_velocity:invalid_order");
    const range = await put(body({ items: { ...items, spi: { enabled: true, green: 9, amber: 0.85 } } }));
    expect(range.status).toBe(422);
    expect(codesOf(range.body)).toContain("/items/spi:invalid");

    try {
      // a save lands on the progress_* contexts of the shared store, progress_gap included (no progress_progress_gap)
      const saved = await put(body());
      expect(saved.status).toBe(200);
      const rows = await q(
        db,
        `SELECT value -> 'progress_velocity' AS v, value -> 'progress_gap' AS g,
                value ? 'progress_progress_spi' AS dbl1, value ? 'progress_progress_gap' AS dbl2, value ? 'progress_progress_velocity' AS dbl3
         FROM settings WHERE key = 'rag.thresholds'`,
      );
      expect(rows[0]!.v).toMatchObject({ enabled: true, green: 1.5, amber: 0.75 });
      expect(rows[0]!.g).toMatchObject({ enabled: false, green: -2, amber: -5 });
      expect(rows[0]!.dbl1).toBe(false);
      expect(rows[0]!.dbl2).toBe(false);
      expect(rows[0]!.dbl3).toBe(false);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/progress-rag");
      await admin.api.call(
        "put",
        "/settings/dashboard/progress-rag",
        body({
          reason: "test reset to the defaults",
          items: {
            spi: { enabled: false, green: 0.95, amber: 0.85 },
            progress_gap: { enabled: false, green: -2, amber: -5 },
            velocity: { enabled: false, green: 1.5, amber: 0.75 },
          },
        }),
        { "If-Match": now.headers.etag as string },
      );
    }
  });

  it("the engine colours identically in SQL and keeps the historic vocabulary", async () => {
    const rows = await q(
      db,
      `SELECT rag_colour(NULL::numeric, 4, 9, 'lower') AS missing,
        rag_colour(3, 4, 9, 'lower') AS g, rag_colour(7, 4, 9, 'lower') AS a, rag_colour(12, 4, 9, 'lower') AS r,
        rag_colour(90, 90, 75, 'higher') AS hg, rag_colour(80, 90, 75, 'higher') AS ha, rag_colour(10, 90, 75, 'higher') AS hr`,
    );
    expect(rows[0]).toEqual({ missing: "none", g: "green", a: "amber", r: "red", hg: "green", ha: "amber", hr: "red" });
    // the catalogue lists the contexts the consumers read, in both languages
    const cat = await q(db, `SELECT jsonb_array_length(rag_catalogue()) AS n`);
    expect(Number(cat[0]!.n)).toBe(28);
  });
});
