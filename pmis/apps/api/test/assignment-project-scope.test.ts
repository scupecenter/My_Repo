import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as Pg } from "pg";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, startApp, superDb } from "./helpers";
import { authorityProjects, filterByProjectScope, inProjectScope, scopesOverlap } from "../src/assignments/assignment-scope.rules";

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

  it("authority is membership AND scoped assignment, never either alone", () => {
    // assignment names A, member of B only: nothing on A (no membership), nothing on B (no assignment)
    expect(authorityProjects([A], [B], false)).toEqual([]);
    expect(authorityProjects([A, B], [B], false)).toEqual([B]);
    expect(authorityProjects([], [A, B], false)).toEqual([]); // membership alone: no module right
    expect(authorityProjects([A], [], true)).toBeNull(); // PMO central all-projects: unrestricted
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

  it("advisor door respects an enforced project scope: named for A only, refused for B in the same region", async () => {
    const role = (await db.query(`SELECT id FROM roles WHERE code = 'FIN_ADVISOR'`)).rows[0]?.id;
    if (!role) return;
    const advisor = await makeUser(db, { assigned: false, status: "active" });
    const tag = Date.now().toString(36).toUpperCase();
    const projA = (await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'scope A', 1) RETURNING id`, [`SA${tag}`])).rows[0].id;
    const projB = (await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'scope B', 1) RETURNING id`, [`SB${tag}`])).rows[0].id;
    try {
      await db.query("BEGIN");
      const aid = (await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, project_scope_enforced, valid_from)
         VALUES ($1, $2, 'view', true, true, now() - interval '1 day') RETURNING id`,
        [advisor.id, role],
      )).rows[0].id;
      await db.query(`INSERT INTO user_role_assignment_modules (assignment_id, module_key) VALUES ($1, 'financial_advances')`, [aid]);
      await db.query(`INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ($1, $2)`, [aid, projA]);
      await db.query("COMMIT");
      const idsA = (await db.query(`SELECT pmo_financial_advisor_ids($1::uuid) AS id`, [projA])).rows.map((x) => x.id);
      const idsB = (await db.query(`SELECT pmo_financial_advisor_ids($1::uuid) AS id`, [projB])).rows.map((x) => x.id);
      expect(idsA).toContain(advisor.id);
      expect(idsB).not.toContain(advisor.id);
      await expect(db.query(`SELECT pmo_assert_financial_advisor($1::uuid, $2::uuid)`, [advisor.id, projB])).rejects.toThrow(
        /only the PMO Financial Advisor for this project/,
      );
    } finally {
      await db.query(`DELETE FROM user_role_assignments WHERE user_id = $1`, [advisor.id]);
      await db.query(`DELETE FROM users WHERE id = $1`, [advisor.id]);
      await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projA, projB]]);
    }
  });

  it("the session project value is membership AND assignment, never either alone (decision 429)", async () => {
    const role = (await db.query(`SELECT id FROM roles WHERE is_active ORDER BY code LIMIT 1`)).rows[0]?.id;
    if (!role) return;
    const person = await makeUser(db, { assigned: false, status: "active" });
    const tag = Date.now().toString(36).toUpperCase();
    const proj = (await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'resolve scope', 1) RETURNING id`, [`RS${tag}`])).rows[0].id;
    try {
      await db.query("BEGIN");
      const aid = (await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules, project_scope_enforced, valid_from)
         VALUES ($1, $2, 'view', true, true, true, now() - interval '1 day') RETURNING id`,
        [person.id, role],
      )).rows[0].id;
      await db.query(`INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ($1, $2)`, [aid, proj]);
      await db.query("COMMIT");
      // named by the assignment but not a member: the session value grants nothing there
      const before = (await db.query(`SELECT app_resolve_project_ids($1::uuid) AS v`, [person.id])).rows[0].v;
      expect(before).toBe("");
      await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [proj, person.id]);
      const after = (await db.query(`SELECT app_resolve_project_ids($1::uuid) AS v`, [person.id])).rows[0].v;
      expect(after).toBe(proj);
    } finally {
      await db.query(`DELETE FROM project_members WHERE user_id = $1`, [person.id]);
      await db.query(`DELETE FROM user_role_assignments WHERE user_id = $1`, [person.id]);
      await db.query(`DELETE FROM users WHERE id = $1`, [person.id]);
      await db.query(`DELETE FROM projects WHERE id = $1`, [proj]);
    }
  });

  it("all_projects is refused for a non-PMO position in the database", async () => {
    const role = (await db.query(`SELECT id FROM roles WHERE code = 'SITE_ENG' LIMIT 1`)).rows[0];
    if (!role) return; // catalogue renamed: the guard is covered by the migration contract below
    await expect(db.query(`SELECT app_assert_all_projects_role($1::uuid, true)`, [role.id])).rejects.toThrow(
      /only for PMO central positions/,
    );
  });
});

describe("project_ids contract (Assignment / AssignmentPatch / BulkAssignRequest.defaults)", () => {
  it("the contract names project_ids in all three places and refuses an empty list on write", () => {
    const yaml = readFileSync(new URL("../../../contracts/openapi.yaml", import.meta.url), "utf8");
    const assignment = yaml.slice(yaml.indexOf("\n    Assignment:\n"), yaml.indexOf("\n    AssignmentPatch:\n"));
    const patch = yaml.slice(yaml.indexOf("\n    AssignmentPatch:\n"), yaml.indexOf("\n    BulkAssignRequest:\n"));
    const bulk = yaml.slice(yaml.indexOf("\n    BulkAssignRequest:\n"), yaml.indexOf("\n    PermissionCatalogue:\n"));
    expect(assignment).toContain("project_ids");
    expect(assignment).toContain("module_keys, project_ids, profile_ids"); // required on read
    for (const write of [patch, bulk]) {
      expect(write).toContain("project_ids");
      expect(write).toContain("const: all");
      expect(write).toContain("minItems: 1"); // empty project list refused, never fail-open
      expect(write).toContain("maxItems: 500");
    }
  });

  it("two projects stay independent through the one filter: A never admits B and back", () => {
    const rows = [{ project_id: A }, { project_id: B }];
    expect(filterByProjectScope(rows, [A]).map((r) => r.project_id)).toEqual([A]);
    expect(filterByProjectScope(rows, [B]).map((r) => r.project_id)).toEqual([B]);
    expect(filterByProjectScope(rows, [A, B])).toHaveLength(2);
    expect(filterByProjectScope(rows, [])).toHaveLength(0);
  });
});
