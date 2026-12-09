import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, loggedIn, makeAdmin, startApp, superDb } from "./helpers";
import { regCell } from "./reg-helpers";
import { actor, makeSite, makeTask, setCell } from "./wf-helpers";

/**
 * FR-7 phases 2 and 3 (contract 0.15.9520, migration 9520): GET /matrix/levels/resolve answers, for one task, register record or snag and one level, the rule that
 * decides and the people who may act. It only calls what the three paths already call, so the test walks the fixtures of this file and every task, record and snag
 * the shared database holds (a sample), and compares the answer with each path's own answer, level by level. Any difference fails. A private region keeps the
 * cells of this file away from the other suites.
 */
const REGION = 78;
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en, name_ar) VALUES ($1, 'MRES', 'Level resolve', 'حل المستويات') ON CONFLICT (id) DO NOTHING`, [REGION]);
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

type Kind = "task" | "register" | "snag";
type Person = { user_id: string; name: string | null; email: string | null; via_group: string | null };
type Answer = { rule: string | null; cell_id: string | null; source: string; people: Person[]; excluded_user_ids: string[] };

const KIND_OF = (level: "L1" | "L2"): string => (level === "L1" ? "entry" : "approve");

/** Runs `fn` inside one transaction signed in as a System Admin, so the new function and the paths see the same session. Nothing is kept. */
async function asAdmin<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    await beginAs(db, adminId);
    return await fn();
  } finally {
    await db.query("ROLLBACK");
  }
}

const resolve = async (kind: Kind, ref: string, level: "L1" | "L2"): Promise<Answer> =>
  (await db.query("SELECT level_engine_resolve($1, $2::uuid, $3) AS j", [kind, ref, level])).rows[0].j as Answer;

/** What each path says on its own: the people (sorted ids) and the rule. */
async function pathAnswer(kind: Kind, ref: string, level: "L1" | "L2"): Promise<{ people: string[]; rule: string }> {
  const k = KIND_OF(level);
  if (kind === "task") {
    const p = await db.query("SELECT user_id::text AS u FROM wf_eligible($1::uuid, $2) ORDER BY 1", [ref, k]);
    const r = await db.query("SELECT wf_rule($1::uuid, $2)::text AS r", [ref, k]);
    return { people: p.rows.map((x) => x.u as string), rule: r.rows[0].r as string };
  }
  if (kind === "register") {
    const p = await db.query("SELECT user_id::text AS u FROM reg_eligible($1::uuid, $2) ORDER BY 1", [ref, k]);
    const r = await db.query("SELECT reg_rule($1::uuid, $2)::text AS r", [ref, k]);
    return { people: p.rows.map((x) => x.u as string), rule: r.rows[0].r as string };
  }
  const p = await db.query("SELECT user_id::text AS u FROM qc_snag_actors($1::uuid, $2) ORDER BY 1", [ref, k]);
  const r = await db.query(
    `SELECT CASE WHEN $2 = 'entry' THEN 'any_one' ELSE coalesce((SELECT m.rule::text FROM matrix_cells m WHERE m.id = qc_snag_cell($1::uuid, $2)), 'any_one') END AS r`,
    [ref, k],
  );
  return { people: p.rows.map((x) => x.u as string), rule: r.rows[0].r as string };
}

async function sameAsPath(kind: Kind, ref: string): Promise<void> {
  for (const level of ["L1", "L2"] as const) {
    const a = await resolve(kind, ref, level);
    const b = await pathAnswer(kind, ref, level);
    expect(a.people.map((x) => x.user_id).sort(), `${kind} ${ref} ${level} people`).toEqual(b.people);
    if (a.cell_id !== null) expect(a.rule, `${kind} ${ref} ${level} rule`).toBe(b.rule);
  }
}

describe("level resolve (contract 0.15.9520)", () => {
  it("answers the same as the task, register and snag paths for known holders, rules and the people a snag leaves out", async () => {
    const l1 = await actor(app, db, { level: "entry", regions: [REGION], modules: null });
    const l2a = await actor(app, db, { level: "approve", regions: [REGION], modules: null });
    const l2b = await actor(app, db, { level: "approve", regions: [REGION], modules: null });
    const site = await makeSite(db, REGION, { prefix: "LRS" });

    // a workflow task: its own cells, region level, L2 needs all members
    const task = await makeTask(db, site, "A1", "entry");
    await setCell(db, "A1", REGION, "entry", { user: [l1.user.id] });
    await setCell(db, "A1", REGION, "approve", { user: [l2a.user.id, l2b.user.id] }, "all_members");

    // a register record (Risks): the register row's region cells
    await regCell(db, "risks", REGION, "entry", { user: [l1.user.id] });
    await regCell(db, "risks", REGION, "approve", { user: [l2a.user.id] }, "any_one");
    const rec = await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'risks', $1, $2, false, true, 'entry', 1, 3, 0, $3, '{"title":"resolve probe"}'::jsonb) RETURNING id`,
      [site.id, REGION, adminId],
    );
    const recId = rec.rows[0].id as string;

    // a snag (CW): the Quality row; the person who raised it may not approve it
    await regCell(db, "quality", REGION, "entry", { user: [l1.user.id] });
    await regCell(db, "quality", REGION, "approve", { user: [l2a.user.id, l2b.user.id, adminId] }, "all_members");
    const type = (await db.query("SELECT id FROM snag_types WHERE is_active ORDER BY code LIMIT 1")).rows[0].id as string;
    const sg = await db.query(
      `INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, raised_by) VALUES ($1, $2, $3, 'CW', 'crack', $4) RETURNING id`,
      [site.id, REGION, type, adminId],
    );
    const snagId = sg.rows[0].id as string;

    await asAdmin(async () => {
      const t1 = await resolve("task", task, "L1");
      const t2 = await resolve("task", task, "L2");
      expect(t1.people.map((p) => p.user_id)).toEqual([l1.user.id]);
      expect(t2.people.map((p) => p.user_id).sort()).toEqual([l2a.user.id, l2b.user.id].sort());
      expect(t1.rule).toBe("any_one");
      expect(t2.rule).toBe("all_members");
      expect(t2.source).toBe("region");

      const r2 = await resolve("register", recId, "L2");
      expect(r2.people.map((p) => p.user_id)).toEqual([l2a.user.id]);
      expect(r2.rule).toBe("any_one");

      const s2 = await resolve("snag", snagId, "L2");
      expect(s2.rule).toBe("all_members");
      expect(s2.people.map((p) => p.user_id).sort()).toEqual([l2a.user.id, l2b.user.id].sort());
      expect(s2.excluded_user_ids).toContain(adminId);
      expect((await resolve("snag", snagId, "L1")).people.map((p) => p.user_id)).toEqual([l1.user.id]);

      await sameAsPath("task", task);
      await sameAsPath("register", recId);
      await sameAsPath("snag", snagId);
    });
  });

  it("walks a sample of every task, register record and snag in the database and finds no difference", async () => {
    const tasks = (await db.query("SELECT id FROM task_instances ORDER BY id LIMIT 120")).rows.map((r) => r.id as string);
    const recs = (await db.query("SELECT id FROM register_records WHERE is_current ORDER BY id LIMIT 120")).rows.map((r) => r.id as string);
    const snags = (await db.query("SELECT id FROM snags ORDER BY id LIMIT 120")).rows.map((r) => r.id as string);
    await asAdmin(async () => {
      for (const id of tasks) await sameAsPath("task", id);
      for (const id of recs) await sameAsPath("register", id);
      for (const id of snags) await sameAsPath("snag", id);
    });
  });

  it("refuses a caller who is not a System Admin or a Matrix delegate, a bad query and an unknown id, and writes nothing", async () => {
    const plain = await actor(app, db, { level: "approve", regions: [REGION], modules: null });
    const site = await makeSite(db, REGION, { prefix: "LRS" });
    const task = await makeTask(db, site, "A1", "entry");
    const q = (kind: string, ref: string, level: string) => `/matrix/levels/resolve?kind=${kind}&ref=${ref}&level=${level}`;
    expect((await plain.api.call("get", q("task", task, "L1"))).status).toBe(403);

    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await api.call("get", q("other", task, "L1"))).status).toBe(422);
    expect((await api.call("get", q("task", "not-an-id", "L1"))).status).toBe(422);
    expect((await api.call("get", q("task", task, "L3"))).status).toBe(422);
    expect((await api.call("get", q("task", randomUUID(), "L1"))).status).toBe(404);
    expect((await api.call("get", q("register", randomUUID(), "L2"))).status).toBe(404);
    expect((await api.call("get", q("snag", randomUUID(), "L2"))).status).toBe(404);

    const before = await db.query("SELECT (SELECT count(*) FROM audit_log WHERE actor_id = $1)::int AS a", [admin.id]);
    const ok = await api.call("get", q("task", task, "L2"));
    expect(ok.status).toBe(200);
    expect(ok.body.kind).toBe("task");
    expect(ok.body.level_code).toBe("L2");
    expect(Array.isArray(ok.body.people)).toBe(true);
    const after = await db.query("SELECT (SELECT count(*) FROM audit_log WHERE actor_id = $1)::int AS a", [admin.id]);
    expect(after.rows[0].a).toBe(before.rows[0].a);
  });
});
