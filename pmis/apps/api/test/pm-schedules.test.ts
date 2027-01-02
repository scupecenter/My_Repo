import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeUser, startApp, superDb } from "./helpers";
import { GECOL, team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Preventive-maintenance schedules that create drafts only (contract 0.15.161, migration 0261; timer creation 4234, G-C10). The write needs
 * admin.settings edit, a reason and If-Match. A draft is created by a person through the register's own create path (their rights apply), when
 * the schedule is due: by pressing "Create draft", or, since 4234, by the daily job when the schedule opted into automatic creation
 * (auto_create, as the named user auto_create_by). Either way the record starts in entry and goes through the normal review and approval.
 */
let app: NestExpressApplication;
let db: PgClient;

/** The job step as the API runs it (4234): the due list in the job context, then one committed transaction per schedule with the creator as the signed user. */
async function runAuto(): Promise<number> {
  const asJob = async <T>(userId: string | null, sql: string, args: unknown[] = []): Promise<T> => {
    await db.query("BEGIN");
    try {
      await beginAs(db, userId, { via: "job", jobName: "pm_schedules" });
      const r = await db.query(sql, args);
      await db.query("COMMIT");
      return r.rows[0]?.r as T;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    }
  };
  const due = (await asJob<{ id: string; by: string }[] | null>(null, "SELECT pm_schedules_auto_due() AS r")) ?? [];
  let created = 0;
  for (const d of due) created += Number(await asJob<number>(d.by, "SELECT pm_schedule_auto_create_one($1::text) AS r", [d.id]));
  return created;
}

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
  });

  it("creates the due draft on the timer when a schedule opted in, as the named user, and nothing for manual-only schedules", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/pm-schedules");
    expect(cur.status).toBe(200);
    const etag = cur.headers.etag as string;
    const auto = (over: Record<string, unknown> = {}) => ({
      id: "gecol-auto",
      name_en: "GECOL automatic check",
      register_key: "gecol",
      site_id: g.site.id,
      data: GECOL,
      every: 1,
      unit: "month",
      next_due: "2026-01-01",
      active: true,
      auto_create: true,
      auto_create_by: g.entry.user.id,
      ...over,
    });
    const body = (schedules: unknown[]) => ({ reason: "pm auto test", schedules });
    const put = (schedules: unknown[], match: string) => admin.api.call("put", "/settings/pm-schedules", body(schedules), { "If-Match": match });

    // the writer validates the timer fields: an unknown creator, a creator without auto_create, a non-boolean flag
    const badUser = await put([auto({ auto_create_by: "00000000-0000-4000-8000-000000000000" })], etag);
    expect(badUser.status).toBe(422);
    expect((badUser.body.errors as { code: string; path: string }[]).map((e) => `${e.path}:${e.code}`)).toContain("/schedules/1/auto_create_by:unknown_user");
    const badAlone = await put([auto({ auto_create: false })], etag);
    expect(badAlone.status).toBe(422);
    expect((badAlone.body.errors as { code: string; path: string }[]).map((e) => `${e.path}:${e.code}`)).toContain("/schedules/1/auto_create_by:not_applicable");
    expect((await put([auto({ auto_create: "yes" })], etag)).status).toBe(422);
    // a creator who is deleted or not active is refused like an unknown one
    const gone = await makeUser(db, { status: "active" });
    await db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [gone.id]);
    const deleted = await put([auto({ auto_create_by: gone.id })], etag);
    expect(deleted.status).toBe(422);
    expect((deleted.body.errors as { code: string; path: string }[]).map((e) => `${e.path}:${e.code}`)).toContain("/schedules/1/auto_create_by:unknown_user");

    const ok = await put([auto()], etag);
    expect(ok.status).toBe(200);
    const etag2 = ok.headers.etag as string;

    // the timer creates one entry draft as the named user and moves the next due date on; a second run creates nothing
    const run1 = await runAuto();
    expect(run1).toBe(1);
    await expect(db.query("SELECT pm_schedules_auto_due()")).rejects.toThrow(/pm_schedules job only/);
    await expect(db.query("SELECT pm_schedule_auto_create_one('x')")).rejects.toThrow(/pm_schedules job with a signed user only/);
    const rec = await db.query(
      "SELECT id::text AS id, state::text AS state, created_by FROM register_records WHERE register_key = 'gecol' AND created_by = $1 ORDER BY created_at DESC LIMIT 1",
      [g.entry.user.id],
    );
    expect(rec.rows[0]?.state).toBe("entry");
    expect(rec.rows[0]?.created_by).toBe(g.entry.user.id);
    const today = (await db.query("SELECT cal_today()::text AS d")).rows[0].d as string;
    const after = await admin.api.call("get", "/settings/pm-schedules");
    const s = (after.body.schedules as { id: string; next_due: string; last_record_id?: string }[]).find((x) => x.id === "gecol-auto");
    expect(s?.last_record_id).toBe(rec.rows[0]?.id);
    expect((s?.next_due as string) > today).toBe(true);
    expect(await runAuto()).toBe(0);
    const runAudit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'pm_schedule_auto_created'");
    expect(runAudit.rows[0]?.n).toBeGreaterThan(0);

    // a manual-only schedule due today is left alone by the timer (and keeps its manual press)
    const manual = await put([auto(), { ...auto(), id: "gecol-manual", name_en: "GECOL manual check", auto_create: false, auto_create_by: null }], etag2);
    expect(manual.status).toBe(200);
    expect(await runAuto()).toBe(0);
    const gen = await g.entry.api.call("post", "/pm-schedules/gecol-manual/generate");
    expect(gen.status).toBe(201);
  });
});
