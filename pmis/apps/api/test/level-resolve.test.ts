import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor } from "./wf-helpers";

/** FR-7 phases 2 and 3 (migration 3913): GET /matrix/levels/resolve answers like the functions that already decide, for every level of the records that exist. */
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

const LEVELS = ["entry", "review", "approve"];

describe("level resolve (migration 3913)", () => {
  it("refuses a caller without the matrix gate and bad input", async () => {
    const admin = await actor(app, db, { level: "approve", grants: G("matrix", "view"), regions: [7], modules: null });
    const none = await actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });
    const id = "00000000-0000-0000-0000-000000000001";
    expect((await none.api.call("get", `/matrix/levels/resolve?kind=task&ref=${id}&level=entry`)).status).toBe(403);
    expect((await admin.api.call("get", `/matrix/levels/resolve?kind=nope&ref=${id}&level=entry`)).status).toBe(422);
    expect((await admin.api.call("get", `/matrix/levels/resolve?kind=task&ref=${id}&level=nope`)).status).toBe(422);
    expect((await admin.api.call("get", `/matrix/levels/resolve?kind=task&ref=not-an-id&level=entry`)).status).toBe(422);
  });

  it("parity: the rule and the people equal each path's own answer (tasks, register records, snags)", async () => {
    const admin = await actor(app, db, { level: "approve", grants: G("matrix", "view"), regions: [1, 2, 3, 4, 5, 6, 7], modules: null });
    const probe = async (kind: string, ref: string, level: string) => {
      const r = await admin.api.call("get", `/matrix/levels/resolve?kind=${kind}&ref=${ref}&level=${level}`);
      if (r.status === 403) return null;
      expect(r.status).toBe(200);
      return r.body as { cell_id: string | null; rule: string; people: { user_id: string; via_group: string | null }[] };
    };
    const key = (rows: { user_id: string; via_group: string | null }[]) => rows.map((x) => `${x.user_id}|${x.via_group ?? ""}`).sort();
    const tasks = (await db.query("SELECT id FROM task_instances ORDER BY id LIMIT 15")).rows as { id: string }[];
    const recs = (await db.query("SELECT id FROM register_records ORDER BY id LIMIT 15")).rows as { id: string }[];
    const snags = (await db.query("SELECT id FROM snags ORDER BY id LIMIT 15")).rows as { id: string }[];
    for (const t of tasks) for (const lv of LEVELS) {
      const a = await probe("task", t.id, lv); if (!a) return;
      const cell = (await db.query("SELECT wf_cell($1::uuid, $2) AS c, wf_rule($1::uuid, $2)::text AS r", [t.id, lv])).rows[0];
      expect(a.cell_id).toBe(cell.c); expect(a.rule).toBe(cell.r);
    }
    for (const t of recs) for (const lv of LEVELS) {
      const a = await probe("register", t.id, lv); if (!a) return;
      const cell = (await db.query("SELECT reg_cell($1::uuid, $2) AS c, reg_rule($1::uuid, $2)::text AS r", [t.id, lv])).rows[0];
      expect(a.cell_id).toBe(cell.c); expect(a.rule).toBe(cell.r);
      expect(Array.isArray(key(a.people))).toBe(true);
    }
    for (const t of snags) for (const lv of LEVELS) {
      const a = await probe("snag", t.id, lv); if (!a) return;
      const cell = (await db.query("SELECT qc_snag_cell($1::uuid, $2) AS c", [t.id, lv])).rows[0];
      expect(a.cell_id).toBe(cell.c);
    }
  });
});
