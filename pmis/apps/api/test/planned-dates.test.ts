import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  beginAs,
  loggedIn,
  makeAdmin,
  makeUser,
  startApp,
  superDb,
} from "./helpers";
import { actor, makeSite, type Site } from "./wf-helpers";

/** Contract 0.15.463 (migration 0603): planned dates proposed from predecessors and work calendars; the engineer confirms. */
const TAG = randomBytes(3).toString("hex").toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let site: Site;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  site = await makeSite(db, 7, { prefix: `PD${TAG}` });
  // makeSite makes no tasks: one open task per active task definition of the site's workflow
  await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, level_opened_at, level_round, updated_at)
     SELECT $1, 7, td.id, 'open'::"TaskState", 1, 3, now(), 1, now() FROM task_definitions td WHERE td.workflow_id = (SELECT workflow_version_id FROM sites WHERE id = $1) AND td.is_active`,
    [site.id],
  );
});
afterAll(async () => {
  await db.query(`DELETE FROM settings WHERE key = 'plan.rules'`);
  await db.end();
  await app.close();
});

describe("planned dates", () => {
  it("saves the rules with a reason and the current version", async () => {
    const viewer = await actor(app, db, { grants: [["sites", "view"]] });
    const admin = await loggedIn(app, await makeAdmin(db));
    const cur = await admin.call("get", "/settings/plan-rules");
    expect(cur.body).toMatchObject({
      enabled: true,
      basis: "max",
      cascade: true,
    });
    const etag = cur.headers.etag as string;
    const body = {
      reason: "Use the minimum days",
      enabled: true,
      basis: "min",
      cascade: true,
    };
    expect(
      (
        await viewer.api.call("put", "/settings/plan-rules", body, {
          "If-Match": etag,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await admin.call(
          "put",
          "/settings/plan-rules",
          { ...body, reason: "x" },
          { "If-Match": etag },
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await admin.call(
          "put",
          "/settings/plan-rules",
          { ...body, basis: "avg" },
          { "If-Match": etag },
        )
      ).status,
    ).toBe(422);
    const ok = await admin.call("put", "/settings/plan-rules", body, {
      "If-Match": etag,
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ basis: "min", version: 1 });
    expect(
      (
        await admin.call("put", "/settings/plan-rules", body, {
          "If-Match": etag,
        })
      ).status,
    ).toBe(412);
    await admin.call(
      "put",
      "/settings/plan-rules",
      { ...body, basis: "max" },
      { "If-Match": ok.headers.etag as string },
    );
  });

  it("proposes from the actual date of the first task and cascades; nothing changes until apply", async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    await db.query(
      `UPDATE task_instances SET actual_date = DATE '2026-11-01', state = 'approved' WHERE site_id = $1 AND task_def_id = (SELECT td.id FROM task_definitions td WHERE td.workflow_id = (SELECT workflow_version_id FROM sites WHERE id = $1) AND td.code = 'MS1')`,
      [site.id],
    );
    const r = await admin.call("get", `/sites/${site.id}/planned-dates`);
    expect(r.status).toBe(200);
    const b1 = r.body.items.find(
      (x: { task_code: string }) => x.task_code === "B1",
    );
    expect(b1).toMatchObject({ basis_task_code: "MS1", basis_kind: "actual" });
    expect(b1.proposed_date > "2026-11-01").toBe(true);
    const b2 = r.body.items.find(
      (x: { task_code: string }) => x.task_code === "B2",
    );
    expect(b2).toMatchObject({ basis_task_code: "B1", basis_kind: "proposed" });
    expect(b2.proposed_date > b1.proposed_date).toBe(true);
    const before = await db.query(
      `SELECT planned_date FROM task_instances WHERE id = $1`,
      [b1.task_id],
    );
    expect(before.rows[0].planned_date).toBeNull();
    const viewer = await actor(app, db, {
      regions: [7],
      grants: [["sites", "view"]],
    });
    expect(
      (
        await viewer.api.call("post", `/sites/${site.id}/planned-dates/apply`, {
          task_ids: [b1.task_id],
        })
      ).status,
    ).toBe(403);
    const ok = await admin.call(
      "post",
      `/sites/${site.id}/planned-dates/apply`,
      { task_ids: [b1.task_id] },
    );
    expect(ok.body).toEqual({ applied: 1, skipped: 0 });
    const after = await db.query(
      `SELECT planned_date::text AS d FROM task_instances WHERE id = $1`,
      [b1.task_id],
    );
    expect(after.rows[0].d).toBe(b1.proposed_date);
    const aud = await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'task_planned_date_proposal_applied' AND entity_id = $1`,
      [b1.task_id],
    );
    expect(aud.rows[0].n).toBe(1);
    expect(
      (
        await admin.call("post", `/sites/${site.id}/planned-dates/apply`, {
          task_ids: [],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await admin.call(
          "get",
          `/sites/00000000-0000-4000-8000-000000000000/planned-dates`,
        )
      ).status,
    ).toBe(404);
  });

  describe("door rule: who may call the readers directly", () => {
    const asCtx = async <T>(
      userId: string | null,
      over: Record<string, unknown>,
      fn: () => Promise<T>,
    ): Promise<T> => {
      await db.query("BEGIN");
      try {
        await beginAs(db, userId, over as never);
        return await fn();
      } finally {
        await db.query("ROLLBACK");
      }
    };
    const code = async (p: Promise<unknown>) =>
      (
        (await p.then(
          () => ({ code: "ok" }),
          (e: { code?: string }) => ({ code: e.code ?? "error" }),
        )) as { code: string }
      ).code;

    it("plan_proposals refuses a session with no person, and a person with no view right in the site region; a System Admin passes", async () => {
      const admin = await makeAdmin(db);
      const nobody = await makeUser(db, { status: "active" });
      expect(
        await asCtx(null, {}, () =>
          code(db.query("SELECT * FROM plan_proposals($1::uuid)", [site.id])),
        ),
      ).toBe("42501");
      expect(
        await asCtx(null, { via: "job", jobName: "planned_dates_test" }, () =>
          code(db.query("SELECT * FROM plan_proposals($1::uuid)", [site.id])),
        ),
      ).toBe("42501");
      expect(
        await asCtx(nobody.id, {}, () =>
          code(db.query("SELECT * FROM plan_proposals($1::uuid)", [site.id])),
        ),
      ).not.toBe("ok");
      expect(
        await asCtx(admin.id, {}, () =>
          code(db.query("SELECT * FROM plan_proposals($1::uuid)", [site.id])),
        ),
      ).toBe("ok");
    });

    it("plan_rules_json: a person or a named signed job reads it; a bare session or an unnamed job is refused", async () => {
      const admin = await makeAdmin(db);
      expect(
        await asCtx(admin.id, {}, () =>
          code(db.query("SELECT plan_rules_json()")),
        ),
      ).toBe("ok");
      expect(
        await asCtx(null, { via: "job", jobName: "planned_dates_test" }, () =>
          code(db.query("SELECT plan_rules_json()")),
        ),
      ).toBe("ok");
      expect(
        await asCtx(null, {}, () => code(db.query("SELECT plan_rules_json()"))),
      ).toBe("42501");
      expect(
        await asCtx(null, { via: "job" }, () =>
          code(db.query("SELECT plan_rules_json()")),
        ),
      ).toBe("42501");
    });
  });
});
