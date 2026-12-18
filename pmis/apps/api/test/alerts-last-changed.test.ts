import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor, plainAdmin } from "./wf-helpers";

/** R12 (contract 0.15.1572): who last changed each alert setting, from the audit log. System Admin only, read only. */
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

describe("GET /settings/alerts-last-changed (contract 0.15.1572)", () => {
  it("a System Admin sees the latest change of an alert setting with the person; others are refused", async () => {
    const admin = await plainAdmin(app, db);
    await q(db, `INSERT INTO audit_log (action, entity_type, entity_id, reason, actor_id) VALUES ('settings.updated', 'setting', 'expiry.radar', 'Older change', NULL)`);
    await q(db, `INSERT INTO audit_log (action, entity_type, entity_id, reason, actor_id) VALUES ('settings.updated', 'setting', 'expiry.radar', 'Newest change', '${admin.user.id}')`);
    await q(db, `INSERT INTO audit_log (action, entity_type, entity_id, reason, actor_id) VALUES ('settings.updated', 'setting', 'not.an.alert.key', 'Other key', '${admin.user.id}')`);
    const res = await admin.api.call("get", "/settings/alerts-last-changed");
    expect(res.status).toBe(200);
    const items = res.body.items as { key: string; by: { id: string } | null; reason: string | null }[];
    const radar = items.find((i) => i.key === "expiry.radar")!;
    expect(radar.reason).toBe("Newest change");
    expect(radar.by?.id).toBe(admin.user.id);
    expect(items.some((i) => i.key === "not.an.alert.key")).toBe(false);
    const plain = await actor(app, db, { level: "view", grants: G("sites", "view"), regions: [4], modules: null });
    expect((await plain.api.call("get", "/settings/alerts-last-changed")).status).toBe(403);
  });
});
