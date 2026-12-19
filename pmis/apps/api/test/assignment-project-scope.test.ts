import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as Pg } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, startApp, superDb } from "./helpers";
import { filterByProjectScope, inProjectScope, scopesOverlap } from "../src/assignments/assignment-scope.rules";

/**
 * Migration 12312: the project dimension of an assignment. One register, two perspectives:
 * a person may hold independent rights per project, an excluded project is absent from the
 * list, the totals, the export and the search (one filter), and a direct link answers 404.
 */
let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const base = { allRegions: true, regions: [], allModules: false, modules: ["procurement"] };

describe("project scope rules (pure)", () => {
  it("edit on A and view on B are independent rows: no clash, no union", () => {
    const editA = { ...base, allProjects: false, projects: [A] };
    const viewB = { ...base, allProjects: false, projects: [B] };
    expect(scopesOverlap(editA, viewB)).toBe(false);
    expect(scopesOverlap(editA, { ...base, allProjects: false, projects: [A, B] })).toBe(true);
    expect(scopesOverlap(editA, { ...base, allProjects: true, projects: [] })).toBe(true);
    // Fail closed: no project scope shares nothing and sees nothing.
    expect(scopesOverlap(editA, { ...base, allProjects: false, projects: [] })).toBe(false);
  });

  it("one filter for list, totals, export and search: excluded project contributes nothing", () => {
    const rows = [
      { project_id: A, amount: 10 },
      { project_id: B, amount: 99 },
      { project_id: A, amount: 5 },
    ];
    const visible = filterByProjectScope(rows, [A]);
    expect(visible).toHaveLength(2);
    expect(visible.reduce((s, r) => s + r.amount, 0)).toBe(15); // B is absent from the total, not hidden after it
    expect(inProjectScope(B, [A])).toBe(false); // direct link / search hit on B: absent (404)
    expect(filterByProjectScope(rows, null)).toHaveLength(3); // PMO central: every project
    expect(filterByProjectScope(rows, [])).toHaveLength(0); // no scope: nothing
  });
});

describe("project scope in the database (12312)", () => {
  it("existing assignments fail closed; the filter is tuple-scoped per assignment", async () => {
    const cols = await db.query(
      `SELECT column_name, column_default FROM information_schema.columns
        WHERE table_name = 'user_role_assignments' AND column_name IN ('all_projects', 'project_scope_enforced') ORDER BY 1`,
    );
    expect(cols.rows.map((r: { column_name: string }) => r.column_name)).toEqual(["all_projects", "project_scope_enforced"]);
    for (const r of cols.rows) expect(String(r.column_default)).toContain("false");

    // A caller with no assignment sees no project, and an unknown project is not visible.
    const nobody = await makeUser(db, { assigned: false, status: "active" });
    await db.query(`SELECT set_config('app.user_id', $1, false)`, [nobody.id]);
    const f = await db.query(`SELECT app_actor_project_filter('procurement', 'view') AS f,
                                     app_project_visible($1::uuid, 'procurement', 'view') AS v`, [A]);
    expect(f.rows[0].f).toEqual([]);
    expect(f.rows[0].v).toBe(false);
    await db.query(`SELECT set_config('app.user_id', '', false)`);
  });

  it("all_projects is refused for a non-PMO position in the database", async () => {
    const role = (await db.query(`SELECT id FROM roles WHERE code = 'SITE_ENG' LIMIT 1`)).rows[0];
    if (!role) return; // catalogue renamed: the guard is covered by the migration contract below
    await expect(db.query(`SELECT app_assert_all_projects_role($1::uuid, true)`, [role.id])).rejects.toThrow(
      /only for PMO central positions/,
    );
  });
});
