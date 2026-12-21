import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";
import type { Actor } from "./wf-helpers";

/**
 * Migration 9535 (features review C9): a list value is retired with an optional redirect of its open records. The suite creates its own
 * list with a random code. No register field reads that list, so the counts are zero; the rules of the door are what is checked here.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const U = randomBytes(3).toString("hex").toUpperCase();
const C = `C9R${U}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db, true);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

type Vals = { id: string; code: string; is_active: boolean; is_default: boolean; deactivate_reason: string | null; version: number }[];
const values = async () => ((await admin.api.call("get", `/list-catalogues/${C}`)).body as { values: Vals }).values;
const redirect = (id: string, body: Record<string, unknown>, version?: number) =>
  admin.api.call("post", `/list-catalogues/${C}/values/${id}/redirect`, body, version === undefined ? {} : { "If-Match": `"${version}"` });

describe("retire a list value and redirect its records (migration 9535)", () => {
  it("previews without writing, refuses the wrong targets, then retires the value and audits it", async () => {
    expect((await admin.api.call("post", "/list-catalogues", { code: C, name_en: `List ${C}`, reason: "C9 suite list" })).status).toBe(201);
    for (const v of ["Old", "New", "Other"]) {
      expect((await admin.api.call("post", `/list-catalogues/${C}/values`, { code: v, reason: "C9 suite value" })).status).toBe(201);
    }
    const vs = await values();
    const id = (c: string) => vs.find((v) => v.code === c)!.id;

    const pre = await redirect(id("Old"), { to: id("New"), reason: "preview it" });
    expect(pre.status).toBe(200);
    expect(pre.body).toMatchObject({ applied: false, from: "Old", to: "New", records: 0, history_records: 0, fields: [] });
    expect((await values()).find((v) => v.code === "Old")!.is_active).toBe(true);

    expect((await redirect(id("Old"), { to: id("Old"), reason: "same value" })).status).toBe(422);
    expect((await redirect(id("Old"), { to: "00000000-0000-4000-8000-000000000000", reason: "no such value" })).status).toBe(422);
    expect((await redirect(id("Old"), { to: id("New"), reason: "x" })).status).toBeGreaterThanOrEqual(400);
    expect((await redirect(id("Old"), { to: id("New"), reason: "stale version" }, 99)).status).toBe(412);

    const done = await redirect(id("Old"), { to: id("New"), reason: "retire Old", apply: true });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ applied: true, from: "Old", to: "New" });
    const old = (await values()).find((v) => v.code === "Old")!;
    expect(old.is_active).toBe(false);
    expect(old.deactivate_reason).toBe("retire Old");

    expect((await redirect(id("Old"), { to: id("New"), reason: "again", apply: true })).status).toBe(422);
    expect((await redirect(id("Other"), { to: id("Old"), reason: "to an inactive value" })).status).toBe(422);
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'list_value_redirect' AND entity_id = $1", [`${C}:Old`]);
    expect(audit.rows[0].n).toBe(1);
  });

  it("does not retire the default value", async () => {
    const vs = await values();
    const other = vs.find((v) => v.code === "Other")!;
    const nw = vs.find((v) => v.code === "New")!;
    const patch = await admin.api.call("patch", `/list-catalogues/${C}/values/${other.id}`, { is_default: true, reason: "make default" }, { "If-Match": `"${other.version}"` });
    expect(patch.status).toBe(200);
    expect((await redirect(other.id, { to: nw.id, reason: "retire the default", apply: true })).status).toBe(422);
    expect((await values()).find((v) => v.code === "Other")!.is_active).toBe(true);
  });
});
