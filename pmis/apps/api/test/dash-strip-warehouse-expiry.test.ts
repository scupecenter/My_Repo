import { randomBytes } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

/**
 * Migration 1375: the warehouse item expiry (1367) in the dashboard alerts strip. The count is that of the expiry radar entry `warehouse` (active items, expired or within the
 * longest lead time); a caller without the Warehouse view gets no warehouse entry. The test files share one database, so counts are compared before and after this test's own rows.
 */
const U = randomBytes(3).toString("hex").toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: "view", grants: G("sites", "view"), regions: [4], modules: null });
});
afterAll(async () => {
  await db.query(`DELETE FROM warehouse_items WHERE item_code LIKE $1`, [`STR-${U}%`]);
  await db.end();
  await app.close();
});

const wh = async (a: Actor): Promise<{ expired: number; soon: number } | undefined> => {
  const r = await a.api.call("get", "/dashboard/alerts-strip");
  expect(r.status).toBe(200);
  return (r.body.expiries as { register_key: string; expired: number; soon: number }[]).find((e) => e.register_key === "warehouse");
};

describe("alerts strip: warehouse item expiry", () => {
  it("counts an expired and a soon-expiring active item, ignores an inactive item and one with no date, and shows a caller without the Warehouse view nothing", async () => {
    const before = (await wh(admin)) ?? { expired: 0, soon: 0 };
    const ins = (code: string, extra: string, active: boolean) =>
      db.query(`INSERT INTO warehouse_items (item_code, item_group, name, expiry_date, is_active) VALUES ($1, 'WL', $1, ${extra}, $2)`, [`STR-${U}-${code}`, active]);
    await ins("EXP", "current_date - 5", true);
    await ins("SOON", "current_date + 3", true);
    await ins("OFF", "current_date - 5", false);
    await ins("NONE", "NULL", true);
    const after = await wh(admin);
    expect(after).toBeDefined();
    expect(after!.expired - before.expired).toBe(1);
    expect(after!.soon - before.soon).toBe(1);
    expect(await wh(plain)).toBeUndefined();
  });
});
