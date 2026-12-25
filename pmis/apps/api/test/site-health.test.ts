import { describe, expect, it } from 'vitest';
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

import { fetchSiteHealthInputs, siteHealthContexts } from '../src/common/site-health';

/**
 * The site-health contexts are off by default (migration 4918 seeds no site_* context enabled).
 * While they are off, the timing and snag queries of fetchSiteHealthInputs would only be discarded,
 * so they must not run: on 1000 sites that discarded work pushed GET /dashboard over its 2 s budget
 * (nightly isolated run 2026-12-13: 5215/2586/5605 ms in the full run, 3909/2008 ms isolated).
 */
const off = [
  { code: 'site_tasks_late_pct', enabled: false, green: 5, amber: 10, direction: 'lower' },
  { code: 'site_open_snags', enabled: false, green: 0, amber: 3, direction: 'lower' },
  { code: 'site_docs_missing_pct', enabled: false, green: 2, amber: 5, direction: 'lower' },
  { code: 'site_sla_breach_pct', enabled: false, green: 5, amber: 10, direction: 'lower' },
];
const on = off.map((c) => (c.code === 'site_open_snags' ? { ...c, enabled: true } : c));
const open = [{ id: '00000000-0000-0000-0000-000000000001', col: 'MS1' }];

function fakeTx(resolved: unknown) {
  let queries = 0;
  return {
    get queries() { return queries; },
    tx: {
      $queryRaw: async () => {
        queries++;
        return queries === 1 && resolved !== undefined ? [{ j: resolved }] : [];
      },
    },
  };
}

describe('site health inputs (dashboard-perf)', () => {
  it('every context off is health off; one enabled context is health on', () => {
    expect(siteHealthContexts(off).healthOn).toBe(false);
    expect(siteHealthContexts(on).healthOn).toBe(true);
    expect(siteHealthContexts(undefined).healthOn).toBe(false);
    expect(siteHealthContexts(null).healthOn).toBe(false);
  });

  it('while off, the snag query does not run; the timing query still feeds the sites board', async () => {
    const f = fakeTx(off);
    const sh = await fetchSiteHealthInputs(f.tx as never, open);
    expect(f.queries).toBe(2); // contexts + timing, no snags
    expect(sh.healthOn).toBe(false);
    expect(sh.snagsOf.size).toBe(0);
  });

  it('healthOnly while off: only the contexts are read, the timing query does not run', async () => {
    const f = fakeTx(off);
    const sh = await fetchSiteHealthInputs(f.tx as never, open, undefined, { healthOnly: true });
    expect(f.queries).toBe(1);
    expect(sh.healthOn).toBe(false);
    expect(sh.tm.size).toBe(0);
  });

  it('with the resolved contexts already in hand, healthOnly and off, no query runs at all', async () => {
    const f = fakeTx(undefined);
    const sh = await fetchSiteHealthInputs(f.tx as never, open, off, { healthOnly: true });
    expect(f.queries).toBe(0);
    expect(sh.healthOn).toBe(false);
  });

  it('while on, the timing and snag queries run as before', async () => {
    const f = fakeTx(on);
    const sh = await fetchSiteHealthInputs(f.tx as never, open);
    expect(f.queries).toBe(3);
    expect(sh.healthOn).toBe(true);
    expect(sh.ctxSnags).toEqual({ green: 0, amber: 3, direction: 'lower' });
  });
});
/**
 * Site health score detail and weights (contract 0.15.0884, migration 0884): the detail needs dashboard.view and 404s outside the
 * caller's regions, the weights are an admin.settings setting with a reason, If-Match and an audit row, and the card is in the
 * dashboard catalogue (9999). The list colour itself is covered by dashboard-site-health.test.ts.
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

const codesOf = (body: { errors?: { code: string; path?: string }[] }): string[] => (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

describe("site health score detail and weights (contract 0.15.0884)", () => {
  it("404s an unknown site and answers the four factors of a listed site", async () => {
    const admin = await plainAdmin(app, db);
    expect((await admin.api.call("get", "/dashboard/site-health/00000000-0000-4000-8000-000000000000")).status).toBe(404);
    const list = await admin.api.call("get", "/dashboard/site-health");
    expect(list.status).toBe(200);
    if (list.body.items.length) {
      const first = list.body.items[0] as { site_id: string };
      const d = await admin.api.call("get", `/dashboard/site-health/${first.site_id}`);
      expect(d.status).toBe(200);
      expect((d.body.factors as { code: string }[]).map((f) => f.code)).toEqual(["tasks", "docs", "snags", "delay"]);
      expect(d.body.bands).toEqual({ green: 85, amber: 70 });
    }
  });

  it("the weights: default, admin-only write, rules, version, audit, and the card is in the dashboard catalogue", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "grid_power", "grid_power", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/site-health-weights");
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ tasks: 40, docs: 20, snags: 25, delay: 15, version: 0 });
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) => admin.api.call("put", "/settings/dashboard/site-health-weights", b, h);
    const ok = { tasks: 50, docs: 10, snags: 20, delay: 20, reason: "Owner weighs tasks higher" };

    expect((await g.entry.api.call("put", "/settings/dashboard/site-health-weights", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/site-health-weights", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    const zero = await put({ tasks: 0, docs: 0, snags: 0, delay: 0, reason: "All zero" });
    expect(zero.status).toBe(422);
    expect(codesOf(zero.body)).toContain("/tasks:all_zero");
    expect((await put({ ...ok, tasks: 101 })).status).toBe(422);
    expect((await put({ ...ok, other: 1 })).status).toBe(422);
    expect((await put({ ...ok, reason: "" })).status).toBe(422);

    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ tasks: 50, docs: 10, snags: 20, delay: 20, version: 1 });
      const au = await q(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'site_health_weights_update'`);
      expect(au[0]!.n).toBeGreaterThanOrEqual(1);
    } finally {
      const now = await admin.api.call("get", "/settings/dashboard/site-health-weights");
      await admin.api.call("put", "/settings/dashboard/site-health-weights", { tasks: 40, docs: 20, snags: 25, delay: 15, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }

    const cards = ((await admin.api.call("get", "/settings/dashboard")).body.catalogue.cards as { code: string }[]).map((c) => c.code);
    expect(cards).toContain("site_health");
  });
});
