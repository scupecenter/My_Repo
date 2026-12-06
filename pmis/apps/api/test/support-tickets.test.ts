import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

/** Migration 3400: support tickets. Module switch (default off), own-only reads, the admin inbox, status and reply, notifications and the thread. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let user: Actor;
let other: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  user = await actor(app, db, { level: "entry" });
  other = await actor(app, db, { level: "entry" });
});
afterAll(async () => {
  await db?.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false') WHERE key = 'support_tickets.module'`);
  await app?.close();
  await db?.end();
});

const setModule = async (enabled: boolean, reason: string) => {
  const cur = await admin.api.call("get", "/settings/support-tickets-module");
  return admin.api.call("put", "/settings/support-tickets-module", { enabled, reason }, { "If-Match": `"${(cur.body as { version: number }).version}"` });
};
const submit = (a: Actor, text: string) =>
  a.api.call("post", "/support-tickets").field("category", "bug").field("text", text).field("context", JSON.stringify({ page_url: "https://x.example/registers/tools_equipment" }));

describe("support tickets (3400)", () => {
  it("is off by default and answers 404 while off", async () => {
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false') WHERE key = 'support_tickets.module'`);
    const g = await admin.api.call("get", "/settings/support-tickets-module");
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ enabled: false });
    expect((await submit(user, "Nothing works here")).status).toBe(404);
    expect((await user.api.call("get", "/support-tickets?scope=mine")).status).toBe(404);
  });

  it("only an administrator switches it, and a reason is needed", async () => {
    const cur = await admin.api.call("get", "/settings/support-tickets-module");
    const denied = await user.api.call("put", "/settings/support-tickets-module", { enabled: true, reason: "Try it" }, { "If-Match": `"${(cur.body as { version: number }).version}"` });
    expect(denied.status).toBe(403);
    expect((await setModule(true, "")).status).toBeGreaterThanOrEqual(400);
    expect((await setModule(true, "Switch support tickets on")).status).toBe(200);
  });

  it("submits, lists only own tickets, keeps the inbox for administrators, and runs status and reply", async () => {
    const a = await submit(user, "The save button does nothing");
    expect(a.status).toBe(201);
    const id = (a.body as { id: string; thread_id: string }).id;
    expect((a.body as { thread_id: string }).thread_id).toBeTruthy();
    expect((await submit(other, "Another problem")).status).toBe(201);
    const mine = await user.api.call("get", "/support-tickets?scope=mine");
    expect(mine.status).toBe(200);
    const items = (mine.body as { items: { id: string; text: string }[] }).items;
    expect(items.map((i) => i.id)).toContain(id);
    expect(items.every((i) => i.text !== "Another problem")).toBe(true);
    expect((await user.api.call("get", "/support-tickets?scope=inbox")).status).toBe(403);
    expect((await other.api.call("get", `/support-tickets/${id}`)).status).toBeGreaterThanOrEqual(403);
    const inbox = await admin.api.call("get", "/support-tickets?scope=inbox");
    expect(inbox.status).toBe(200);
    expect((inbox.body as { items: { id: string }[] }).items.map((i) => i.id)).toContain(id);
    const one = await admin.api.call("get", `/support-tickets/${id}`);
    const version = (one.body as { version: number }).version;
    expect((await user.api.call("put", `/support-tickets/${id}`, { status: "done", reply: "x" }, { "If-Match": `"${version}"` })).status).toBe(403);
    expect((await admin.api.call("put", `/support-tickets/${id}`, { status: "rejected" }, { "If-Match": `"${version}"` })).status).toBeGreaterThanOrEqual(400);
    const upd = await admin.api.call("put", `/support-tickets/${id}`, { status: "done", reply: "Fixed in the next release" }, { "If-Match": `"${version}"` });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ status: "done", admin_reply: "Fixed in the next release" });
    const note = await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND link LIKE '%' || $2 || '%'`, [user.user.id, id]);
    expect(note.rowCount).toBeGreaterThan(0);
  });

  it("rejects a screenshot that is not an image", async () => {
    const r = await submit(user, "With a bad file").attach("file", Buffer.from("not an image"), { filename: "x.jpg", contentType: "image/jpeg" });
    expect(r.status).toBe(422);
  });
});
