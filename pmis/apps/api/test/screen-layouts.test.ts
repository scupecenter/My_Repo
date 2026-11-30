import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor } from "./wf-helpers";

/** Table layouts per screen (contract 0.15.1171, migration 1166): personal, last write wins, validated, nothing audited. */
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

const person = () => actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });

describe("screen layouts (contract 0.15.1171)", () => {
  it("keeps the caller's own layout per screen, overwrites it, resets it and keeps it personal", async () => {
    const a = await person();
    const b = await person();
    expect((await a.api.call("get", "/me/screen-layouts")).body).toEqual({ screens: {} });

    const put = (layout: Record<string, unknown>) => a.api.call("put", "/me/screen-layouts/sites", { layout });
    const first = await put({ order: ["code", "name"], hidden: ["region"], density: "compact" });
    expect(first.status).toBe(200);
    expect(first.body.layout).toEqual({ order: ["code", "name"], hidden: ["region"], density: "compact" });
    expect((await put({ order: ["name"], hidden: [] })).status).toBe(200);
    const mine = (await a.api.call("get", "/me/screen-layouts")).body.screens;
    expect(Object.keys(mine)).toEqual(["sites"]);
    expect(mine.sites.layout).toEqual({ order: ["name"], hidden: [] });
    // another person sees nothing of it
    expect((await b.api.call("get", "/me/screen-layouts")).body).toEqual({ screens: {} });

    expect((await a.api.call("delete", "/me/screen-layouts/sites")).body).toEqual({ screen_key: "sites", reset: true });
    expect((await a.api.call("get", "/me/screen-layouts")).body).toEqual({ screens: {} });
  });

  it("refuses a bad screen key, a bad body and an oversized layout", async () => {
    const a = await person();
    expect((await a.api.call("put", "/me/screen-layouts/Bad Key", { layout: {} })).status).toBe(422);
    expect((await a.api.call("put", "/me/screen-layouts/sites", { layout: [] })).status).toBe(422);
    expect((await a.api.call("put", "/me/screen-layouts/sites", { layout: { density: "huge" } })).status).toBe(422);
    const big = { order: Array.from({ length: 200 }, (_, i) => `c${i}`), extra: "x".repeat(16000) };
    expect((await a.api.call("put", "/me/screen-layouts/sites", { layout: big })).status).toBe(422);
  });
});
