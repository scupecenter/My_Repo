import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { startApp, superDb } from "./helpers";
import { recPath, team, withHolders } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/** Item 29 (migration 1487): the recurrence link of schedule drafts and the carry-over of open meeting actions (off by default). */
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

describe("recurrence link and meeting carry-over (contract 0.15.1487)", () => {
  it("has the column, the patched schedule function, the optional carried_from column once, and EXECUTE for the app on the three functions only", async () => {
    const c = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'register_records' AND column_name = 'recurrence_of_entity_id'`);
    expect(c.rowCount).toBe(1);
    const f = await db.query(`SELECT pg_get_functiondef('public.pm_schedule_mark_generated(text,uuid)'::regprocedure) AS d`);
    expect((f.rows[0].d as string).split("recurrence_of_entity_id").length - 1).toBeGreaterThanOrEqual(2);
    const r = await db.query(`SELECT options -> 'columns' AS c FROM register_fields WHERE register_key = 'meetings' AND code = 'action_items_list'`);
    expect((r.rows[0].c as { code: string }[]).filter((x) => x.code === "carried_from")).toHaveLength(1);
    for (const fn of ["meeting_carry_over_json()", "admin_save_meeting_carry_over(boolean,text,integer)", "meeting_carry_actions(uuid)"]) {
      const g = await db.query(`SELECT has_function_privilege('pmis_app', 'public.${fn}', 'EXECUTE') AS ok`);
      expect(g.rows[0].ok).toBe(true);
    }
  });

  it("is off by default, the write is admin-only with a reason and If-Match, and the carry is refused while off", async () => {
    const admin = await plainAdmin(app, db);
    const m = await team(app, db, "hlc", "hlc", 7);
    const cur = await admin.api.call("get", "/meeting-carry-over");
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    const etag = cur.headers.etag as string;
    expect((await m.entry.api.call("put", "/meeting-carry-over", { enabled: true, reason: "Meeting owners asked" }, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/meeting-carry-over", { enabled: true, reason: "" }, { "If-Match": etag })).status).toBe(422);
    expect((await admin.api.call("put", "/meeting-carry-over", { enabled: true, reason: "Meeting owners asked" }, { "If-Match": '"999"' })).status).toBe(412);
    expect((await m.entry.api.call("post", "/meeting-carry-over/00000000-0000-4000-8000-00000000ffff/carry")).status).toBe(409);
    const ok = await admin.api.call("put", "/meeting-carry-over", { enabled: true, reason: "Meeting owners asked" }, { "If-Match": etag });
    expect(ok.status).toBe(200);
    expect(ok.body.enabled).toBe(true);
    const audit = await db.query("SELECT reason FROM audit_log WHERE action = 'meeting_carry_over_update' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0]?.reason).toBe("Meeting owners asked");
    // restore the default for the other tests that share the database
    await admin.api.call("put", "/meeting-carry-over", { enabled: false, reason: "Restore the default" }, { "If-Match": ok.headers.etag as string });
  });
  it("carries only the open actions of the previous meeting, once, and writes the carried_from link", async () => {
    const admin = await plainAdmin(app, db);
    const m = await team(app, db, "meetings", "meetings", 7);
    const title = `Carry ${randomUUID().slice(0, 8)}`;
    const base = { title, meeting_type: "Weekly progress" };
    const act = (description: string, over: Record<string, unknown> = {}) => ({ description, owner: m.entry.user.id, due_date: "2026-02-20", status: "Open", ...over });
    const mk = (meeting_date: string, action_items_list: unknown[] = []) =>
      withHolders(db, m, () => m.entry.api.call("post", recPath("meetings"), { data: { ...base, meeting_date, action_items_list } }));
    const prev = await mk("2026-02-05", [act("Send the LLD"), act("Book the crane"), act("Old item", { status: "Done", closed_date: "2026-02-10" })]);
    expect(prev.status).toBe(201);
    const next = await mk("2026-02-12");
    expect(next.status).toBe(201);
    const flag = await admin.api.call("get", "/meeting-carry-over");
    const on = await admin.api.call("put", "/meeting-carry-over", { enabled: true, reason: "Test the carry" }, { "If-Match": flag.headers.etag as string });
    expect(on.status).toBe(200);
    try {
      const r1 = await withHolders(db, m, () => m.entry.api.call("post", `/meeting-carry-over/${next.body.id}/carry`));
      expect(r1.status).toBe(200);
      expect(r1.body).toMatchObject({ carried: 2, skipped: 1 });
      const got = await withHolders(db, m, () => m.entry.api.call("get", recPath("meetings", next.body.id)));
      const rows = got.body.data.action_items_list as { description: string; carried_from?: string }[];
      expect(rows.map((x) => x.description).sort()).toEqual(["Book the crane", "Send the LLD"]);
      const sourceIds = (prev.body.data.action_items_list as { id: string; description: string }[]).filter((x) => x.description !== "Old item").map((x) => x.id).sort();
      expect(rows.map((x) => x.carried_from).sort()).toEqual(sourceIds);
      // once per action: a second carry adds nothing
      const r2 = await withHolders(db, m, () => m.entry.api.call("post", `/meeting-carry-over/${next.body.id}/carry`));
      expect(r2.body).toMatchObject({ carried: 0 });
      const again = await withHolders(db, m, () => m.entry.api.call("get", recPath("meetings", next.body.id)));
      expect(again.body.data.action_items_list).toHaveLength(2);
      // the previous meeting is left as it was
      const old = await withHolders(db, m, () => m.entry.api.call("get", recPath("meetings", prev.body.id)));
      expect(old.body.data.action_items_list).toHaveLength(3);
      const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'meeting_carry_actions' AND entity_id = $1", [next.body.entity_id]);
      expect(audit.rows[0].n).toBe(2);
    } finally {
      const cur = await admin.api.call("get", "/meeting-carry-over");
      await admin.api.call("put", "/meeting-carry-over", { enabled: false, reason: "Restore the default" }, { "If-Match": cur.headers.etag as string });
    }
  });
});
