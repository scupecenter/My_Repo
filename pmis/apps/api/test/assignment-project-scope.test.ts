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
    expect(filterByProjectScope(rows, null)).toHaveLength(3); // System Admin only: every project
    expect(filterByProjectScope(rows, [])).toHaveLength(0); // no scope: nothing
  });

  it("authority is membership AND scoped assignment, never either alone; all = explicit portfolio only", () => {
    // assignment names A, member of B only: nothing on A (no membership), nothing on B (no assignment)
    expect(authorityProjects([A], [B], false)).toEqual([]);
    expect(authorityProjects([A, B], [B], false)).toEqual([B]);
    expect(authorityProjects([], [A, B], false)).toEqual([]); // membership alone: no module right
    // all-projects without an explicit portfolio delegation grants nothing extra, whatever the role;
    // with one it is bounded to that portfolio's projects (A in, B out), never unrestricted.
    expect(authorityProjects([A], [], true)).toEqual([]);
    expect(authorityProjects([], [], true, [A])).toEqual([A]);
    expect(authorityProjects([B], [B], true, [A])).toEqual([B, A]);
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
      await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [projA, advisor.id]);
      await db.query("COMMIT");
      const idsA = (await db.query(`SELECT pmo_financial_advisor_ids($1::uuid) AS id`, [projA])).rows.map((x) => x.id);
      const idsB = (await db.query(`SELECT pmo_financial_advisor_ids($1::uuid) AS id`, [projB])).rows.map((x) => x.id);
      expect(idsA).toContain(advisor.id);
      expect(idsB).not.toContain(advisor.id);
      await expect(db.query(`SELECT pmo_assert_financial_advisor($1::uuid, $2::uuid)`, [advisor.id, projB])).rejects.toThrow(
        /only the PMO Financial Advisor for this project/,
      );
    } finally {
      await db.query(`DELETE FROM project_members WHERE user_id = $1`, [advisor.id]);
      await db.query(`DELETE FROM user_role_assignments WHERE user_id = $1`, [advisor.id]);
      await db.query(`DELETE FROM users WHERE id = $1`, [advisor.id]);
      await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projA, projB]]);
    }
  });

  it("crossed projects, explicit portfolio bound, tuple-bound resolve, ended stays ended", async () => {
    const role = (await db.query(`SELECT id FROM roles WHERE is_active ORDER BY code LIMIT 1`)).rows[0]?.id;
    if (!role) return;
    const person = await makeUser(db, { assigned: false, status: "active" });
    const tag = Date.now().toString(36).toUpperCase();
    const projA = (await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'scope A', 1) RETURNING id`, [`XA${tag}`])).rows[0].id;
    const projB = (await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'scope B', 1) RETURNING id`, [`XB${tag}`])).rows[0].id;
    const portfolio = (await db.query(`INSERT INTO pmo_portfolios (code, name_en) VALUES ($1, 'scope portfolio') RETURNING id`, [`PF${tag}`])).rows[0].id;
    const profile = (await db.query(`INSERT INTO permission_profiles (code, name_en) VALUES ($1, $1) RETURNING id`, [`PS_${tag}`])).rows[0].id;
    await db.query(`INSERT INTO permission_grants (profile_id, module_key, action) VALUES ($1, 'procurement', 'edit'), ($1, 'procurement', 'view')`, [profile]);
    const mk = async (allProjects: boolean, projects: string[], validTo: string | null = null) => {
      await db.query("BEGIN");
      const aid = (await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules, all_projects, project_scope_enforced, valid_from, valid_to)
         VALUES ($1, $2, 'view', true, true, $3, true, now() - interval '1 day', $4) RETURNING id`,
        [person.id, role, allProjects, validTo],
      )).rows[0].id;
      await db.query(`INSERT INTO user_role_assignment_profiles (assignment_id, profile_id) VALUES ($1, $2)`, [aid, profile]);
      for (const pr of projects) await db.query(`INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ($1, $2)`, [aid, pr]);
      await db.query("COMMIT");
      return aid;
    };
    try {
      // No portfolio delegation yet: all_projects is refused for this person whatever the role name.
      await expect(db.query(`SELECT app_assert_all_projects_portfolio($1::uuid, true)`, [person.id])).rejects.toThrow(
        /explicit portfolio delegation/,
      );
      // Named A + membership of A only: filter and resolve give A, never B; wrong action/module gives nothing.
      await mk(false, [projA]);
      await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [projA, person.id]);
      await db.query(`SELECT set_config('app.user_id', $1, false)`, [person.id]);
      const f = (await db.query(`SELECT app_actor_project_filter('procurement', 'edit') AS f,
        app_project_visible($1::uuid, 'procurement', 'edit') AS va,
        app_project_visible($2::uuid, 'procurement', 'edit') AS vb`, [projA, projB])).rows[0];
      expect(f.f).toEqual([projA]);
      expect(f.va).toBe(true);
      expect(f.vb).toBe(false); // direct link to B: absent (404 at the API door)
      expect((await db.query(`SELECT app_resolve_project_ids($1::uuid, 'procurement', 'edit') AS v`, [person.id])).rows[0].v).toBe(projA);
      expect((await db.query(`SELECT app_resolve_project_ids($1::uuid, 'procurement', 'delete') AS v`, [person.id])).rows[0].v).toBe("");
      expect((await db.query(`SELECT app_resolve_project_ids($1::uuid, 'warehouse', 'edit') AS v`, [person.id])).rows[0].v).toBe("");
      // Explicit portfolio delegation covering B only + all_projects: B joins, bounded to the portfolio.
      await db.query(`INSERT INTO pmo_portfolio_projects (portfolio_id, project_id) VALUES ($1, $2)`, [portfolio, projB]);
      await db.query(`INSERT INTO pmo_portfolio_members (portfolio_id, user_id, level) VALUES ($1, $2, 'pmo')`, [portfolio, person.id]);
      await db.query(`SELECT app_assert_all_projects_portfolio($1::uuid, true)`, [person.id]); // now allowed
      await mk(true, []);
      const f2 = (await db.query(`SELECT app_actor_project_filter('procurement', 'edit') AS f`)).rows[0].f as string[];
      expect(new Set(f2)).toEqual(new Set([projA, projB])); // A by membership+name, B by portfolio; nothing else, never null
      // Ending the named assignment withdraws A at once; the row and its history stay.
      await db.query(`UPDATE user_role_assignments SET valid_to = now() - interval '1 hour' WHERE user_id = $1 AND NOT all_projects`, [person.id]);
      const f3 = (await db.query(`SELECT app_actor_project_filter('procurement', 'edit') AS f`)).rows[0].f as string[];
      expect(f3).toEqual([projB]);
      const kept = (await db.query(`SELECT count(*)::int AS n FROM user_role_assignments WHERE user_id = $1 AND valid_to <= now()`, [person.id])).rows[0].n;
      expect(kept).toBe(1);
      // Revival is refused in the update door for everyone, System Admin included (no sysadmin carve-out in the text).
      const def = (await db.query(`SELECT pg_get_functiondef('public.idm_update_assignment(uuid,"PermissionLevel","TeamKind",timestamptz,boolean,int[],boolean,text[],uuid[],boolean,uuid[],text)'::regprocedure) AS d`)).rows[0].d as string;
      expect(def).toContain("create a new assignment");
      expect(def.indexOf("already ended")).toBeGreaterThan(def.indexOf("app_actor_is_system_admin"));
      await db.query(`SELECT set_config('app.user_id', '', false)`);
    } finally {
      await db.query(`SELECT set_config('app.user_id', '', false)`);
      await db.query(`DELETE FROM pmo_portfolio_members WHERE user_id = $1`, [person.id]);
      await db.query(`DELETE FROM pmo_portfolios WHERE id = $1`, [portfolio]);
      await db.query(`DELETE FROM project_members WHERE user_id = $1`, [person.id]);
      await db.query(`DELETE FROM user_role_assignments WHERE user_id = $1`, [person.id]);
      await db.query(`DELETE FROM permission_profiles WHERE id = $1`, [profile]);
      await db.query(`DELETE FROM users WHERE id = $1`, [person.id]);
      await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projA, projB]]);
    }
  });

  it("the central surfaces call the one project door (detail/search/count/export/notification/link)", () => {
    const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
    const registers = read("../src/registers/registers.service.ts"); // list, counts, in-register search, detail; export pages listRecords
    expect(registers).toContain("this.access.projects(def.module_key, 'view')");
    expect(registers).toContain("this.visibility(regs, projs)");
    const search = read("../src/search/search.service.ts");
    expect(search).toContain("siteProjectReach");
    expect(search).toContain("this.access.projects(d.module_key, 'view')");
    const notifications = read("../src/notifications/notifications.service.ts"); // list + unread count + change doors share visible()
    expect(notifications).toContain("this.access.projects(m, 'view')");
    expect(notifications).toContain("n.project_id");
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
