import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { delegate, startApp, superDb } from "./helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

/** PUT /custom-fields/{id}/show-if (contract 0.15.4842, migration 4842): the display-only show-if rule of a site custom field. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let fieldsDelegate: Actor;
const TAG = randomBytes(3).toString("hex");
const code = (s: string) => `sf_${s}_${TAG}`;
let a = "";
let b = "";
let req = "";
const R = "Show it only for airport sites";

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db, true);
  plain = await actor(app, db, { level: "entry" });
  fieldsDelegate = await actor(app, db, { level: "entry" });
  await delegate(db, fieldsDelegate.user.id, [["fields", "edit"]]);
  const ins = async (c: string, required: boolean): Promise<string> =>
    (
      await db.query(
        `INSERT INTO field_definitions (entity_type, code, label_en, data_type, is_active, required) VALUES ('site', $1, $2, 'text', true, $3) RETURNING id`,
        [c, `Field ${c}`, required],
      )
    ).rows[0].id as string;
  a = await ins(code("a"), false);
  b = await ins(code("b"), false);
  req = await ins(code("req"), true);
});

afterAll(async () => {
  await db.query(`UPDATE field_definitions SET is_active = false, required = false, show_if = NULL WHERE code LIKE $1`, [`%${TAG}%`]);
  await db.end();
  await app.close();
});

describe("show-if rule of a site custom field", () => {
  it("sets, returns and clears a rule; audited; the server does not use it", async () => {
    const rule = { when: [{ field: code("b"), op: "eq", value: "yes" }] };
    const set = await admin.api.call("put", `/custom-fields/${a}/show-if`, { rule, reason: R });
    expect(set.status).toBe(200);
    expect(set.body.show_if).toEqual(rule);
    const row = (await db.query(`SELECT show_if FROM field_definitions WHERE id = $1`, [a])).rows[0];
    expect(row.show_if).toEqual(rule);
    const audit = await db.query(`SELECT 1 FROM audit_log WHERE action = 'custom_field_show_if' AND entity_id = $1`, [a]);
    expect(audit.rowCount).toBeGreaterThan(0);
    const clear = await admin.api.call("put", `/custom-fields/${a}/show-if`, { rule: null, reason: R });
    expect(clear.status).toBe(200);
    expect(clear.body.show_if).toBeNull();
  });
  it("is for an admin or a fields delegate only", async () => {
    expect((await plain.api.call("put", `/custom-fields/${a}/show-if`, { rule: null, reason: R })).status).toBe(403);
    expect((await fieldsDelegate.api.call("put", `/custom-fields/${a}/show-if`, { rule: { roles: [] }, reason: R })).status).toBe(422);
    expect((await fieldsDelegate.api.call("put", `/custom-fields/${a}/show-if`, { rule: null, reason: R })).status).toBe(200);
  });
  it("refuses a bad rule: itself, unknown field, required field, states, stale version", async () => {
    const put = (id: string, rule: unknown, headers?: Record<string, string>) => admin.api.call("put", `/custom-fields/${id}/show-if`, { rule, reason: R }, headers);
    expect((await put(a, { when: [{ field: code("a"), op: "filled" }] })).status).toBe(422);
    expect((await put(a, { when: [{ field: `nope_${TAG}`, op: "filled" }] })).status).toBe(422);
    expect((await put(req, { when: [{ field: code("b"), op: "filled" }] })).status).toBe(422);
    expect((await put(a, { states: ["new"] })).status).toBe(422);
    expect((await put(a, { when: [{ field: code("b"), op: "filled" }] }, { "If-Match": '"999999"' })).status).toBe(412);
  });
});
