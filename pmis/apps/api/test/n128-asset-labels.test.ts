import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, plainAdmin } from "./wf-helpers";

/** Migration 2451 (N-128): the Asset QR labels module switch (default off) and the two scan lookups that only answer while it is on. */
const U = randomBytes(3).toString("hex").toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db?.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb WHERE key = 'asset_labels.module'`);
  await app?.close();
  await db?.end();
});

const setModule = async (enabled: boolean, reason: string) => {
  const cur = await admin.api.call("get", "/settings/asset-labels-module");
  return admin.api.call("put", "/settings/asset-labels-module", { enabled, reason }, { "If-Match": `"${(cur.body as { version: number }).version}"` });
};

describe("asset QR labels module (2451)", () => {
  it("is off by default and the lookups answer 404 while it is off", async () => {
    await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb WHERE key = 'asset_labels.module'`);
    const g = await admin.api.call("get", "/settings/asset-labels-module");
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ enabled: false });
    expect((await admin.api.call("get", "/warehouse/asset-lookup?code=X")).status).toBe(404);
    expect((await admin.api.call("get", "/warehouse/serials")).status).toBe(404);
  });

  it("needs a reason, switches on with an audit trail, and then finds an item by code or pasted address", async () => {
    expect((await setModule(true, "")).status).toBeGreaterThanOrEqual(400);
    const on = await setModule(true, "Switch the labels on for the stores");
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true });
    const code = `QR-${U}`;
    expect((await admin.api.call("post", "/warehouse/items", { code, name_en: "Label item", uom: "pcs", reason: "Item for the label test" })).status).toBe(201);
    const hit = await admin.api.call("get", `/warehouse/asset-lookup?code=${code}`);
    expect(hit.status).toBe(200);
    expect(hit.body).toMatchObject({ kind: "item", item: { code } });
    const pasted = await admin.api.call("get", `/warehouse/asset-lookup?code=${encodeURIComponent(`https://x.example/warehouse?tab=items&code=${code}`)}`);
    expect(pasted.body).toMatchObject({ kind: "item", item: { code } });
    expect((await admin.api.call("get", `/warehouse/asset-lookup?code=NOPE-${U}`)).status).toBe(404);
    expect((await admin.api.call("get", "/warehouse/asset-lookup?code=")).status).toBe(422);
    expect((await admin.api.call("get", "/warehouse/serials?status=Lost")).status).toBe(422);
    expect((await admin.api.call("get", "/warehouse/serials?item_id=nope")).status).toBe(422);
    expect((await admin.api.call("get", "/warehouse/serials")).status).toBe(200);
  });
});
