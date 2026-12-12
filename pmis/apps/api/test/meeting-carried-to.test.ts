import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { randomUUID } from "node:crypto";
import { startApp, superDb } from "./helpers";
import { recPath, team, withHolders, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/** Item 29 (migration 1487): the recurrence link of schedule drafts and the carry-over of open meeting actions (off by default). */
let app: NestExpressApplication;
let db: PgClient;

/** Meetings has no site, so a record's region is NULL and the holder check resolves the seeded global Meetings cells: add this team's users to them. */
async function globalHolders(t: Team): Promise<void> {
  for (const [lvl, uid] of [[1, t.entry.user.id], [2, t.review.user.id], [3, t.approve.user.id]] as const) {
    await db.query(
      `INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id)
       SELECT c.id, 'user'::"AssigneeKind", $2::uuid FROM matrix_cells c
       WHERE c.register_key = 'meetings' AND c.level = $1 AND c.region_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM matrix_cell_assignees a WHERE a.cell_id = c.id AND a.kind = 'user' AND a.ref_id = $2::uuid)`,
      [lvl, uid],
    );
  }
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});


/** Item 29 follow-up (contract 0.15.9877): checks of the 8076 migration text that need no database. */
const sql = readFileSync(resolve(__dirname, "../../../db/sql/8076_recurrence_carry_over.sql"), "utf8");
const mirror = readFileSync(resolve(__dirname, "../prisma/migrations/8076_recurrence_carry_over/migration.sql"), "utf8");

describe("carried-to read (migration 8076)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });
  it("adds only the read function, in 6021's '<entity id>#<row number>' tag format", () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION meeting_carried_to\(p_record uuid\) RETURNS jsonb/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION meeting_carry_actions/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION admin_save_meeting_carry_over/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION meeting_carry_over_json/);
    expect(sql).toMatch(/y ->> 'carried_from' = r\.entity_id::text \|\| '#' \|\| s\.rn/);
  });
  it("is read only, definer-owned, and executable by the app role", () => {
    expect(sql).toMatch(/SECURITY INVOKER/);
    expect(sql).toMatch(/ALTER FUNCTION meeting_carried_to\(uuid\) OWNER TO pmis_definer/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION meeting_carried_to\(uuid\) FROM PUBLIC/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION meeting_carried_to\(uuid\) TO pmis_app/);
  });
});

describe("recurrence_of list filter (0.15.9877, spec #1571)", () => {
  it("filters by record id or entity id, admin.settings view only", async () => {
    const admin = await plainAdmin(app, db);
    const m = await team(app, db, "meetings", "meetings", 7);
    await globalHolders(m);
    const title = `Recur ${randomUUID().slice(0, 8)}`;
    const mk = (meeting_date: string) =>
      withHolders(db, m, () => m.entry.api.call("post", recPath("meetings"), { data: { title, meeting_type: "Weekly progress", meeting_date, action_items_list: [] } }));
    const prev = await mk("2026-02-05");
    const linked = await mk("2026-02-12");
    const plain = await mk("2026-02-19");
    expect(prev.status).toBe(201);
    expect(linked.status).toBe(201);
    expect(plain.status).toBe(201);
    await db.query("UPDATE register_records SET recurrence_of_entity_id = $1 WHERE id = $2::uuid", [prev.body.entity_id, linked.body.id]);
    const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((x) => x.id);
    const byId = await admin.api.call("get", `${recPath("meetings")}?recurrence_of=${prev.body.id}`);
    expect(byId.status).toBe(200);
    expect(ids(byId)).toEqual([linked.body.id]);
    const byEntity = await admin.api.call("get", `${recPath("meetings")}?recurrence_of=${prev.body.entity_id}`);
    expect(byEntity.status).toBe(200);
    expect(ids(byEntity)).toEqual([linked.body.id]);
    expect((await admin.api.call("get", `${recPath("meetings")}?recurrence_of=not-a-uuid`)).status).toBe(422);
    // a holder without the admin.settings view is refused
    expect((await withHolders(db, m, () => m.entry.api.call("get", `${recPath("meetings")}?recurrence_of=${prev.body.id}`))).status).toBe(403);
  });
});
