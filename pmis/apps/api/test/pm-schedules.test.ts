import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { fillTemplate, PmSchedulesService } from "../src/registers/pm-schedules.service";
import { GECOL, team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Preventive-maintenance schedules that create drafts only (contract 0.15.161, migration 0261). The write needs admin.settings edit, a reason and If-Match.
 * A draft is created by a person through the register's own create path (their rights apply), never by a timer, and only when the schedule is due.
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

describe("pm schedules (contract 0.15.161)", () => {
  it("saves admin-only, validates, creates one draft as the caller when due, and moves the next due date on", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);

    const cur = await admin.api.call("get", "/settings/pm-schedules");
    expect(cur.status).toBe(200);
    expect(cur.body.schedules).toEqual([]);
    expect((cur.body.catalogue.registers as { key: string }[]).map((r) => r.key)).toContain("gecol");
    const etag = cur.headers.etag as string;

    const sched = (over: Record<string, unknown> = {}) => ({
      id: "gecol-monthly",
      name_en: "GECOL monthly check",
      name_ar: "فحص شهري",
      register_key: "gecol",
      site_id: g.site.id,
      data: GECOL,
      every: 1,
      unit: "month",
      next_due: "2026-01-01",
      active: true,
      ...over,
    });
    const body = (schedules: unknown[]) => ({ reason: "pm test", schedules });

    expect((await g.entry.api.call("put", "/settings/pm-schedules", body([sched()]), { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/pm-schedules", body([sched()]))).status).toBe(428);
    expect((await admin.api.call("put", "/settings/pm-schedules", body([sched()]), { "If-Match": '"999"' })).status).toBe(412);

    // database rules: unknown register, the same id twice
    const bad = await admin.api.call("put", "/settings/pm-schedules", body([sched({ register_key: "nope" }), sched({ name_en: "Same id" })]), { "If-Match": etag });
    expect(bad.status).toBe(422);
    const codes = (bad.body.errors as { code: string; path: string }[]).map((e) => `${e.path}:${e.code}`);
    expect(codes).toEqual(expect.arrayContaining(["/schedules/1/register_key:unknown_register", "/schedules/2/id:duplicate"]));
    // shape rules (zod strict): a unit that does not exist, an unknown key
    expect((await admin.api.call("put", "/settings/pm-schedules", body([sched({ unit: "day" })]), { "If-Match": etag })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/pm-schedules", body([{ ...sched(), extra: 1 }]), { "If-Match": etag })).status).toBe(422);

    const ok = await admin.api.call("put", "/settings/pm-schedules", body([sched(), sched({ id: "future-one", name_en: "Future", next_due: "2099-01-01" })]), { "If-Match": etag });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(1);
    const audit = await db.query("SELECT reason FROM audit_log WHERE action = 'pm_schedules_update' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0]?.reason).toBe("pm test");

    // the register team sees its schedules; nothing is created by reading
    const mine = await g.entry.api.call("get", "/settings/pm-schedules");
    expect(mine.status).toBe(200);
    expect(mine.body.schedules).toHaveLength(2);

    // not due: refused; due: one draft in entry, saved by the caller; the next due date moves past today
    expect((await g.entry.api.call("post", "/pm-schedules/future-one/generate")).status).toBe(409);
    const gen = await g.entry.api.call("post", "/pm-schedules/gecol-monthly/generate");
    expect(gen.status).toBe(201);
    expect(gen.body.register_key).toBe("gecol");
    const rec = await db.query("SELECT state::text AS state, created_by FROM register_records WHERE id = $1", [gen.body.record_id]);
    expect(rec.rows[0]?.state).toBe("entry");
    expect(rec.rows[0]?.created_by).toBe(g.entry.user.id);
    const today = (await db.query("SELECT cal_today()::text AS d")).rows[0].d as string;
    expect((gen.body.next_due as string) > today).toBe(true);
    // pressed again: not due any more, so no second draft
    expect((await g.entry.api.call("post", "/pm-schedules/gecol-monthly/generate")).status).toBe(409);
    const after = await admin.api.call("get", "/settings/pm-schedules");
    const s = (after.body.schedules as { id: string; last_record_id?: string }[]).find((x) => x.id === "gecol-monthly");
    expect(s?.last_record_id).toBe(gen.body.record_id);

    // a person without the register's view cannot see or generate it
    const other = await team(app, db, "procurement", "procurement", 1);
    expect((await other.entry.api.call("post", "/pm-schedules/gecol-monthly/generate")).status).toBe(404);

    // migration 1455: the optional timer. Off by default; an owner must be an active person; ON creates one draft as the owner, or skips when the owner may not create
    const sw = await admin.api.call("get", "/settings/pm-schedules/auto");
    expect(sw.status).toBe(200);
    expect(sw.body.enabled).toBe(false);
    const cur2 = await admin.api.call("get", "/settings/pm-schedules");
    const keep = (cur2.body.schedules as Record<string, unknown>[]).map((x) => ({ id: x.id, name_en: x.name_en, name_ar: x.name_ar, register_key: x.register_key, site_id: x.site_id, data: x.data, every: x.every, unit: x.unit, next_due: x.next_due, active: x.active }));
    const stranger = "00000000-0000-4000-8000-000000000001";
    expect((await admin.api.call("put", "/settings/pm-schedules", body([...keep, sched({ id: "auto-x", owner_id: stranger })]), { "If-Match": cur2.headers.etag as string })).status).toBe(422);
    const set = await admin.api.call("put", "/settings/pm-schedules", body([...keep, sched({ id: "auto-ok", owner_id: g.entry.user.id }), sched({ id: "auto-no", owner_id: other.entry.user.id })]), { "If-Match": cur2.headers.etag as string });
    expect(set.status).toBe(200);
    const timer = app.get(PmSchedulesService);
    await timer.runTimer();
    const offState = await admin.api.call("get", "/settings/pm-schedules");
    expect((offState.body.schedules as { id: string; last_record_id?: string }[]).find((x) => x.id === "auto-ok")?.last_record_id).toBeUndefined();
    expect((await g.entry.api.call("put", "/settings/pm-schedules/auto", { reason: "x", enabled: true }, { "If-Match": '"0"' })).status).toBe(403);
    const on = await admin.api.call("put", "/settings/pm-schedules/auto", { reason: "pm timer test", enabled: true }, { "If-Match": sw.headers.etag as string });
    expect(on.status).toBe(200);
    await timer.runTimer();
    const ranState = await admin.api.call("get", "/settings/pm-schedules");
    const rows = ranState.body.schedules as { id: string; last_record_id?: string; last_skipped_at?: string; owner_name?: string }[];
    const okRow = rows.find((x) => x.id === "auto-ok");
    expect(okRow?.last_record_id).toBeTruthy();
    expect(okRow?.owner_name).toBeTruthy();
    const made = await db.query("SELECT created_by FROM register_records WHERE id = $1", [okRow?.last_record_id]);
    expect(made.rows[0]?.created_by).toBe(g.entry.user.id);
    expect(rows.find((x) => x.id === "auto-no")?.last_record_id).toBeUndefined();
    expect(rows.find((x) => x.id === "auto-no")?.last_skipped_at).toBeTruthy();
    await admin.api.call("put", "/settings/pm-schedules/auto", { reason: "pm timer test off", enabled: false }, { "If-Match": on.headers.etag as string });
  });
});

describe("pm schedule template placeholders (ENG-4 follow-up)", () => {
  it("fills {site} {date} {owner} in text values only and leaves everything else as it is", () => {
    const out = fillTemplate({ title: "Check {site} on {date} ({owner}) {site}", n: 3, flag: true, note: "no placeholder", nested: { x: "{site}" } }, { site: "TRP-001", date: "2026-12-01", owner: "Sara" });
    expect(out.title).toBe("Check TRP-001 on 2026-12-01 (Sara) TRP-001");
    expect(out.n).toBe(3);
    expect(out.flag).toBe(true);
    expect(out.note).toBe("no placeholder");
    expect(out.nested).toEqual({ x: "{site}" });
    expect(fillTemplate({}, { site: "", date: "", owner: "" })).toEqual({});
  });
});

describe("pm schedule due after the previous draft is closed (ENG-4 follow-up, migration 1474)", () => {
  it("validates after_close_days, waits while the last draft is open, and generate answers 409 meanwhile", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/pm-schedules");
    // the schedules the earlier tests of this file left behind are kept and put back at the end
    const keep = (cur.body.schedules as Record<string, unknown>[]).map((x) => ({ id: x.id, name_en: x.name_en, name_ar: x.name_ar, register_key: x.register_key, site_id: x.site_id, data: x.data, every: x.every, unit: x.unit, next_due: x.next_due, active: x.active }));
    const sched = (over: Record<string, unknown> = {}) => ({
      id: "gecol-after-close", name_en: "After close", name_ar: null, register_key: "gecol", site_id: g.site.id, data: GECOL, every: 1, unit: "month", next_due: "2026-01-01", active: true, ...over,
    });
    const put = (schedules: unknown[], etag: string) => admin.api.call("put", "/settings/pm-schedules", { reason: "pm after close test", schedules }, { "If-Match": etag });
    const etag0 = cur.headers.etag as string;
    for (const bad of [0, 366, 1.5]) {
      const r = await put([...keep, sched({ after_close_days: bad })], etag0);
      expect(r.status).toBe(422);
      expect((r.body.errors as { code: string; path: string }[]).map((e) => `${e.path}:${e.code}`)).toContain(`/schedules/${keep.length + 1}/after_close_days:invalid`);
    }
    expect((await admin.api.call("put", "/settings/pm-schedules", { reason: "pm after close test", schedules: [...keep, sched({ after_close_days: "7" })] }, { "If-Match": etag0 })).status).toBe(422);
    const saved = await put([...keep, sched({ after_close_days: 7 })], etag0);
    expect(saved.status).toBe(200);
    expect((saved.body.schedules as { id: string; after_close_days?: number }[]).find((x) => x.id === "gecol-after-close")?.after_close_days).toBe(7);
    // the first draft follows next_due; then the schedule waits while that draft is open
    const gen = await g.entry.api.call("post", "/pm-schedules/gecol-after-close/generate");
    expect([200, 201]).toContain(gen.status);
    const listed = await admin.api.call("get", "/settings/pm-schedules");
    const row = (listed.body.schedules as { id: string; waiting?: boolean; due_now?: boolean; due_from?: string | null }[]).find((x) => x.id === "gecol-after-close");
    expect(row?.waiting).toBe(true);
    expect(row?.due_now).toBe(false);
    expect(row?.due_from ?? null).toBeNull();
    expect((await g.entry.api.call("post", "/pm-schedules/gecol-after-close/generate")).status).toBe(409);
    // clear the schedule back to what it was
    expect((await put(keep, listed.headers.etag as string)).status).toBe(200);
  });
});
