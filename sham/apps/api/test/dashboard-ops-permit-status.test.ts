import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** N-001: the permit status count of GET /dashboard/ops grouped by an expression and ordered by the raw column, which Postgres refuses (500). The grouped
 *  expression is now selected in a subselect and ordered by its output column. This runs the same statement shape and checks that it is valid and sorted. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("dashboard ops: permit status count (N-001)", () => {
  it("groups blank statuses as (none), counts, and orders by count then status", async () => {
    const r = await db.query<{ status: string; count: number }>(`
      SELECT t.status, t.count FROM (
        SELECT coalesce(nullif(btrim(p.status), ''), '(none)') AS status, count(*)::int AS count
        FROM (VALUES ('Approved'), ('Applied'), ('Applied'), (' '), (NULL), ('Approved'), ('Approved')) p(status)
        GROUP BY 1) t
      ORDER BY t.count DESC, t.status COLLATE "C"`);
    expect(r.rows).toEqual([{ status: "Approved", count: 3 }, { status: "(none)", count: 2 }, { status: "Applied", count: 2 }]);
  });
});
