import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * N-129 (contract 0.15.3180, migration 3180): the earned value cost indicators CPI and CV of the dashboard. The switch
 * dashboard.evm is off by default, read by every signed-in user and written admin-only with a reason, If-Match and an
 * audit row. The two KPI codes sit in the catalogue; the counters list and compute them only while the switch is on.
 * With a budget and a project-wide progress snapshot and no invoices, CPI is null (no actual cost) and CV = EV.
 * Uses its own database (TEST_DB_NAME=evm_cpi_cv_test, set by the run command), so no other suite sees its changes.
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

const EVM_CODES = ["cost_perf_index", "cost_variance"];

describe("N-129 earned value cost indicators (contract 0.15.3180)", () => {
  it("the switch doors: read by all, admin-only write with reason, If-Match and a state change", async () => {
    const admin = await plainAdmin(app, db);

    const cur = await admin.api.call("get", "/settings/dashboard-evm");
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    expect(cur.body.can_edit).toBe(true);
    const etag = cur.headers.etag as string;

    // a reason is required
    const noReason = await admin.api.call("put", "/settings/dashboard-evm", { enabled: true }, { "If-Match": etag });
    expect(noReason.status).toBe(422);
    // If-Match is required
    expect((await admin.api.call("put", "/settings/dashboard-evm", { enabled: true, reason: "N-129 test" })).status).toBe(428);
    // the same state is no change
    expect(
      (await admin.api.call("put", "/settings/dashboard-evm", { enabled: false, reason: "N-129 test" }, { "If-Match": etag })).status,
    ).toBe(409);
    // on
    const on = await admin.api.call("put", "/settings/dashboard-evm", { enabled: true, reason: "N-129 test" }, { "If-Match": etag });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    // the version is the settings_etag MD5 hash (071), not a sequence: assert the change, not +1
    expect(on.body.version).not.toBe(cur.body.version);
  });

  it("the catalogue always lists the two codes; the counters list them only while the switch is on", async () => {
    const admin = await plainAdmin(app, db);
    const settings = await admin.api.call("get", "/settings/dashboard");
    const catalogue = (settings.body.catalogue.kpis as { code: string; unit: string; direction: string }[]).filter((k) =>
      EVM_CODES.includes(k.code),
    );
    expect(catalogue.map((k) => `${k.code}:${k.unit}:${k.direction}`).sort()).toEqual([
      "cost_perf_index:ratio:higher",
      "cost_variance:money:higher",
    ]);

    // the switch is on from the first test: the codes are listed, pending without budget data
    const on = await admin.api.call("get", "/dashboard/extras");
    const kpis = (on.body.counters.kpis as { code: string; value: number | null }[]).map((k) => k.code);
    expect(kpis).toEqual(expect.arrayContaining(EVM_CODES));
    expect(on.body.counters.pending_kpis).toEqual(expect.arrayContaining(EVM_CODES));

    // off again: the codes leave the counters but stay in the catalogue
    const cur = await admin.api.call("get", "/settings/dashboard-evm");
    await admin.api.call("put", "/settings/dashboard-evm", { enabled: false, reason: "N-129 test" }, { "If-Match": cur.headers.etag as string });
    const off = await admin.api.call("get", "/dashboard/extras");
    const offKpis = (off.body.counters.kpis as { code: string }[]).map((k) => k.code);
    for (const c of EVM_CODES) expect(offKpis).not.toContain(c);
  });

  it("computes EV from the budget and the project-wide progress; CPI stays null without actual cost", async () => {
    const admin = await plainAdmin(app, db);
    // switch on
    const cur = await admin.api.call("get", "/settings/dashboard-evm");
    await admin.api.call("put", "/settings/dashboard-evm", { enabled: true, reason: "N-129 test" }, { "If-Match": cur.headers.etag as string });
    // budget BAC = 1000, on a site that exists (0673 rejects an unknown ref)
    const site = await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
       SELECT 'ZZ-EVM-1', 'evm test', 1, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
    );
    const siteId = site.rows[0].id as string;
    const fb = await admin.api.call("get", "/settings/finance-budgets");
    const put = await admin.api.call(
      "put",
      "/settings/finance-budgets",
      { reason: "N-129 test", budgets: { currency: "LYD", lines: [{ scope: "site", ref: siteId, planned: 1000 }] } },
      { "If-Match": fb.headers.etag as string },
    );
    expect(put.status).toBe(200);
    // approved project progress 50%
    const ws = await db.query(
      `INSERT INTO weight_sets (code, version, effective_from, status, published_at, reason, changed_by)
       VALUES ('project_status', 1, '2026-01-01', 'published', now(), 'N-129 test', '00000000-0000-4000-a000-000000000001') RETURNING id`,
    );
    await db.query(
      `INSERT INTO progress_snapshots (snapshot_date, weight_set_id, region_id, is_global, actual_pct, planned_pct, spi, values)
       VALUES ('2026-12-02', $1, NULL, true, 50, 50, 1, '{}')`,
      [ws.rows[0].id],
    );
    const ex = await admin.api.call("get", "/dashboard/extras");
    const kpi = (code: string) =>
      (ex.body.counters.kpis as { code: string; value: number | null }[]).find((k) => k.code === code);
    // EV = 50% of 1000 = 500; AC = 0 (no invoices): CV = 500, CPI null (pending)
    expect(kpi("cost_variance")?.value).toBe(500);
    expect(kpi("cost_perf_index")?.value).toBeNull();
    expect(ex.body.counters.pending_kpis).toContain("cost_perf_index");
  });
});
