import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Dashboard site health list (contract 0.15.9999, migration 9999): the list needs dashboard.view, every colour is one of the shared
 * thresholds store colours (green, amber, red) or null, the counts reconcile, the list is worst first, and the card is in the
 * dashboard catalogue. The list has no setting of its own: the thresholds live in Settings > RAG thresholds. The score detail and
 * its weights are the second reading (0.15.0884, migration 0884, site-health.test.ts) and never colour this list.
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

describe("dashboard site health list (contract 0.15.9999)", () => {
  it("lists one colour per site, worst first, with reconciling counts, and validates the filters", async () => {
    const admin = await plainAdmin(app, db);
    const list = await admin.api.call("get", "/dashboard/site-health?limit=200");
    expect(list.status).toBe(200);
    const items = list.body.items as { site_id: string; site_code: string; health: string | null }[];
    for (const it of items) expect([null, "green", "amber", "red"]).toContain(it.health);
    const counts = list.body.counts as { green: number; amber: number; red: number; unscored: number };
    expect(counts.green + counts.amber + counts.red + counts.unscored).toBe(list.body.total);
    expect(items.length).toBe(Math.min(list.body.total, 200));
    const rank = (h: string | null) => (h === "red" ? 0 : h === "amber" ? 1 : h === "green" ? 2 : 3);
    const ranks = items.map((i) => rank(i.health));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks); // worst first
    expect((await admin.api.call("get", "/dashboard/site-health?health=purple")).status).toBe(422);
    expect((await admin.api.call("get", "/dashboard/site-health?limit=0")).status).toBe(422);
    const reds = await admin.api.call("get", "/dashboard/site-health?health=red&limit=200");
    expect(reds.status).toBe(200);
    expect((reds.body.items as { health: string }[]).every((i) => i.health === "red")).toBe(true);
    expect(reds.body.total).toBe(counts.red);
    if (items.length) {
      const found = await admin.api.call("get", `/dashboard/site-health?q=${encodeURIComponent(items[0]!.site_code)}`);
      expect((found.body.items as { site_id: string }[]).map((i) => i.site_id)).toContain(items[0]!.site_id);
    }
  });

  it("the card is in the dashboard catalogue and the score weights setting answers", async () => {
    const admin = await plainAdmin(app, db);
    const cards = ((await admin.api.call("get", "/settings/dashboard")).body.catalogue.cards as { code: string }[]).map((c) => c.code);
    expect(cards).toContain("site_health");
    expect((await admin.api.call("get", "/settings/dashboard/site-health-weights")).status).toBe(200);
  });
});
