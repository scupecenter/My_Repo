import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { approveFlex, createRec, team } from "./reg-helpers";
import { actor, addAssignment, makeSite, plainAdmin } from "./wf-helpers";

/**
 * Programs part 1, core and security (migration 999770, contract 0.15.999770).
 * Portfolio/PMO <- pmo_programmes (optional) <- Projects over the existing
 * pmo_programme_projects link (UNIQUE project_id): no `programs` table, no
 * projects.program_id, no parallel model. Scoped positions
 * PROGRAM_MANAGER / PROGRAM_DIRECTOR / PROGRAM_SPONSOR / PROGRAM_COORDINATOR
 * live in the existing roles engine and count only with a program assignment
 * row (FORCE RLS), checked inside every door.
 *
 * Negative proof: the manager of program A cannot see, join projects into or
 * edit program B; unlinking a project deletes the link row only (project,
 * Site Hub site and portfolio link survive); program and portfolio rollups
 * reconcile with double_count 0 for money, progress, sites and benefits.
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

const REASON = "programs core security test";

describe("programs core and security (999770)", () => {
  it("scoped roles isolate programs, unlink preserves data, rollups never double count", async () => {
    const admin = await plainAdmin(app, db);
    const suffix = randomUUID().slice(0, 8).toUpperCase();
    const pfCode = `PF-PRG-${suffix}`;
    const pf = await admin.api.call("post", "/pmo/portfolios", {
      reason: REASON, code: pfCode, name_en: "Programs portfolio", name_ar: "محفظة البرامج",
    });
    expect(pf.status, JSON.stringify(pf.body)).toBe(201);
    const portfolioId = pf.body.id as string;

    const mkProject = async (code: string) => {
      const r = await admin.api.call("post", "/pmo/projects", {
        reason: REASON, code, name_en: `Project ${code}`, status: "draft", portfolio_id: portfolioId,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id as string;
    };
    const projectA = await mkProject(`PA-${suffix}`);
    const projectB = await mkProject(`PB-${suffix}`);
    const projectDirect = await mkProject(`PD-${suffix}`);

    const mkProgramme = async (code: string, name: string) => {
      const r = await admin.api.call("post", "/pmo-features/programmes", {
        reason: REASON, portfolio_id: portfolioId, code, name_en: name,
        budget_amount: 100000, budget_currency: "LYD",
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body;
    };
    const progA = await mkProgramme(`PGA-${suffix}`, "Program A");
    const progB = await mkProgramme(`PGB-${suffix}`, "Program B");
    expect((await admin.api.call("post", `/pmo-features/programmes/${progA.id}/projects`,
      { reason: REASON, project_id: projectA })).status).toBe(200);
    expect((await admin.api.call("post", `/pmo-features/programmes/${progB.id}/projects`,
      { reason: REASON, project_id: projectB })).status).toBe(200);
    // projectDirect stays standalone under the Portfolio: no link row.
    const directLinks = await db.query(
      "SELECT count(*)::int AS n FROM pmo_programme_projects WHERE project_id = $1", [projectDirect]);
    expect(directLinks.rows[0].n).toBe(0);

    // Positions exist once in the roles engine, least privilege.
    const roles = await db.query(
      `SELECT code, default_all_regions, default_all_modules FROM roles
        WHERE code IN ('PROGRAM_MANAGER','PROGRAM_DIRECTOR','PROGRAM_SPONSOR','PROGRAM_COORDINATOR')
        ORDER BY code`,
    );
    expect(roles.rows.map((r: { code: string }) => r.code)).toEqual([
      "PROGRAM_COORDINATOR", "PROGRAM_DIRECTOR", "PROGRAM_MANAGER", "PROGRAM_SPONSOR",
    ]);
    for (const r of roles.rows as { default_all_regions: boolean; default_all_modules: boolean }[]) {
      expect(r.default_all_regions).toBe(false);
      expect(r.default_all_modules).toBe(false);
    }
    const roleId = async (code: string) =>
      (await db.query("SELECT id FROM roles WHERE code = $1", [code])).rows[0].id as string;

    const mgrA = await actor(app, db, { level: "review", regions: [7], modules: null });
    const mgrB = await actor(app, db, { level: "review", regions: [7], modules: null });
    const coordA = await actor(app, db, { level: "view", regions: [7], modules: null });
    await addAssignment(db, mgrA.user.id, { roleId: await roleId("PROGRAM_MANAGER"), level: "review", regions: [7], modules: null });
    await addAssignment(db, mgrB.user.id, { roleId: await roleId("PROGRAM_MANAGER"), level: "review", regions: [7], modules: null });
    await addAssignment(db, coordA.user.id, { roleId: await roleId("PROGRAM_COORDINATOR"), level: "view", regions: [7], modules: null });

    // Scoping a position to a program needs the engine assignment first.
    const outsider = await actor(app, db, { level: "view", regions: [7], modules: null });
    expect((await admin.api.call("post", `/pmo-features/programmes/${progA.id}/assignments`,
      { reason: REASON, user_id: outsider.user.id, role_code: "PROGRAM_MANAGER" })).status).toBe(422);

    for (const [prog, user, code] of [
      [progA.id, mgrA.user.id, "PROGRAM_MANAGER"],
      [progB.id, mgrB.user.id, "PROGRAM_MANAGER"],
      [progA.id, coordA.user.id, "PROGRAM_COORDINATOR"],
    ] as const) {
      const r = await admin.api.call("post", `/pmo-features/programmes/${prog}/assignments`,
        { reason: REASON, user_id: user, role_code: code });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }

    // Isolation: manager A sees A, never B (404, absent from the list).
    const seenA = await mgrA.api.call("get", `/pmo-features/programmes/${progA.id}`);
    expect(seenA.status, JSON.stringify(seenA.body)).toBe(200);
    expect(seenA.body.my_role).toBe("PROGRAM_MANAGER");
    expect((await mgrA.api.call("get", `/pmo-features/programmes/${progB.id}`)).status).toBe(404);
    expect((await mgrA.api.call("get", `/pmo-features/programmes/${progB.id}/rollup`)).status).toBe(404);
    expect((await mgrA.api.call("get", `/pmo-features/programmes/${progB.id}/platform-scope`)).status).toBe(404);
    const list = await mgrA.api.call("get", "/pmo-features/programmes");
    const listed = (list.body.programmes as { id: string }[]).map((p) => p.id);
    expect(listed).toContain(progA.id);
    expect(listed).not.toContain(progB.id);

    // Manager A cannot pull program B's project into A, nor edit B.
    expect((await mgrA.api.call("post", `/pmo-features/programmes/${progA.id}/projects`,
      { reason: REASON, project_id: projectB })).status).toBe(404);
    const putB = {
      reason: REASON, portfolio_id: portfolioId, code: progB.code, name_en: "Hijacked",
      status: "active", lifecycle_stage: "executing",
    };
    expect((await mgrA.api.call("put", `/pmo-features/programmes/${progB.id}`, putB,
      { "If-Match": `"${progB.row_version}"` })).status).toBe(404);

    // Manager A edits A (rename) but not its budget; coordinator is read-only.
    const curA = (await mgrA.api.call("get", `/pmo-features/programmes/${progA.id}`)).body;
    const putA = {
      reason: REASON, portfolio_id: portfolioId, code: curA.code, name_en: "Program A renamed",
      status: curA.status, lifecycle_stage: curA.lifecycle_stage,
      budget_amount: 100000, budget_currency: "LYD",
    };
    const renamed = await mgrA.api.call("put", `/pmo-features/programmes/${progA.id}`, putA,
      { "If-Match": `"${curA.row_version}"` });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(renamed.body.name_en).toBe("Program A renamed");
    expect((await mgrA.api.call("put", `/pmo-features/programmes/${progA.id}`,
      { ...putA, budget_amount: 999999 }, { "If-Match": `"${renamed.body.row_version}"` })).status).toBe(403);
    expect((await coordA.api.call("get", `/pmo-features/programmes/${progA.id}`)).status).toBe(200);
    expect((await coordA.api.call("put", `/pmo-features/programmes/${progA.id}`, putA,
      { "If-Match": `"${renamed.body.row_version}"` })).status).toBe(403);
    expect((await coordA.api.call("post", `/pmo-features/programmes/${progA.id}/projects/remove`,
      { reason: REASON, project_id: projectA })).status).toBe(403);

    // Unlink deletes the link row only: project, its site and its portfolio
    // link all survive; the project stands alone under the Portfolio.
    const site = await makeSite(db, 7, { status: "completed" });
    await db.query("UPDATE sites SET project_id = $1 WHERE id = $2", [projectA, site.id]);
    const unlinked = await mgrA.api.call("post", `/pmo-features/programmes/${progA.id}/projects/remove`,
      { reason: REASON, project_id: projectA });
    expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
    expect(unlinked.body.data_preserved).toBe(true);
    expect(unlinked.body.project_count).toBe(0);
    const survivors = await db.query(
      `SELECT (SELECT count(*)::int FROM projects WHERE id = $1) AS project_rows,
              (SELECT project_id FROM sites WHERE id = $2) AS site_project,
              (SELECT portfolio_id FROM pmo_portfolio_projects WHERE project_id = $1) AS portfolio_id,
              (SELECT count(*)::int FROM pmo_programme_projects WHERE project_id = $1) AS link_rows`,
      [projectA, site.id],
    );
    expect(survivors.rows[0]).toMatchObject({
      project_rows: 1, site_project: projectA, portfolio_id: portfolioId, link_rows: 0,
    });
    expect((await mgrA.api.call("post", `/pmo-features/programmes/${progA.id}/projects`,
      { reason: REASON, project_id: projectA })).status).toBe(200);

    // Benefits: one benefit, one program; the second attach is refused.
    await db.query("SELECT pg_advisory_lock(770101)");
    let benefitId: string;
    try {
      const bt = await team(app, db, "benefits_realization", "benefits_realization", 2);
      const code = `BEN-PRG-${suffix}`;
      const rec = await createRec(bt, {
        benefit_code: code, title: `Program benefit ${code}`, category: "Operational",
        business_owner: bt.entry.user.id, baseline_value: 0, baseline_date: "2026-01-01",
        target_value: 8000, target_date: "2027-06-30", realized_value: 5000,
        status: "Planned", portfolio_code: pfCode,
      });
      await approveFlex(bt, rec.id, rec.version);
      benefitId = (await db.query(
        `SELECT entity_id FROM register_records
          WHERE register_key = 'benefits_realization' AND is_current AND state <> 'voided'
            AND data ->> 'benefit_code' = $1`, [code],
      )).rows[0].entity_id as string;
    } finally {
      await db.query("SELECT pg_advisory_unlock(770101)");
    }
    expect(benefitId).toBeTruthy();
    expect((await mgrA.api.call("post", `/pmo-features/programmes/${progA.id}/benefits`,
      { reason: REASON, benefit_id: benefitId })).status).toBe(200);
    expect((await admin.api.call("post", `/pmo-features/programmes/${progB.id}/benefits`,
      { reason: REASON, benefit_id: benefitId })).status).toBe(409);
    expect((await mgrB.api.call("post", `/pmo-features/programmes/${progB.id}/benefits`,
      { reason: REASON, benefit_id: benefitId })).status).toBe(404);

    // Selection lists (items 3 and 189): picked by name/code, writers only.
    // Manager A sees A's project as in-this-program and the direct project
    // as direct; program B's project is absent (no leak), the linked
    // benefit is no longer available, and position holders are candidates
    // with their already-assigned state. A read-only coordinator gets 403
    // and another program's options stay 404.
    const opts = await mgrA.api.call("get", `/pmo-features/programmes/${progA.id}/options`);
    expect(opts.status, JSON.stringify(opts.body)).toBe(200);
    const optProjects = opts.body.projects as
      { project_id: string; code: string; link_state: string }[];
    expect(optProjects.find((x) => x.project_id === projectA)?.link_state)
      .toBe("in_this_programme");
    expect(optProjects.find((x) => x.project_id === projectDirect)?.link_state)
      .toBe("direct");
    expect(optProjects.map((x) => x.project_id)).not.toContain(projectB);
    expect(optProjects.every((x) => x.code)).toBe(true);
    const optCandidates = opts.body.assignment_candidates as
      { user_id: string; role_code: string; already_assigned: boolean }[];
    expect(optCandidates).toContainEqual(expect.objectContaining({
      user_id: mgrA.user.id, role_code: "PROGRAM_MANAGER", already_assigned: true,
    }));
    expect(optCandidates).toContainEqual(expect.objectContaining({
      user_id: coordA.user.id, role_code: "PROGRAM_COORDINATOR", already_assigned: true,
    }));
    expect((opts.body.benefits_available as { benefit_id: string }[])
      .map((x) => x.benefit_id)).not.toContain(benefitId);
    expect((await coordA.api.call("get",
      `/pmo-features/programmes/${progA.id}/options`)).status).toBe(403);
    expect((await mgrA.api.call("get",
      `/pmo-features/programmes/${progB.id}/options`)).status).toBe(404);

    // Assignments and benefits are edited with a reason: a missing reason
    // changes nothing; with a reason the coordinator assignment and the
    // benefit link come off and go back on.
    expect((await admin.api.call("post",
      `/pmo-features/programmes/${progA.id}/assignments/remove`,
      { reason: "", user_id: coordA.user.id, role_code: "PROGRAM_COORDINATOR" })).status)
      .not.toBe(200);
    expect((await admin.api.call("post",
      `/pmo-features/programmes/${progA.id}/assignments/remove`,
      { reason: REASON, user_id: coordA.user.id, role_code: "PROGRAM_COORDINATOR" })).status)
      .toBe(200);
    const afterRemove = await admin.api.call("get",
      `/pmo-features/programmes/${progA.id}/assignments`);
    expect((afterRemove.body.assignments as { user_id: string }[])
      .map((x) => x.user_id)).not.toContain(coordA.user.id);
    expect((await admin.api.call("post", `/pmo-features/programmes/${progA.id}/assignments`,
      { reason: REASON, user_id: coordA.user.id, role_code: "PROGRAM_COORDINATOR" })).status)
      .toBe(200);
    expect((await mgrA.api.call("post",
      `/pmo-features/programmes/${progA.id}/benefits/remove`,
      { reason: "", benefit_id: benefitId })).status).not.toBe(200);
    expect((await mgrA.api.call("post",
      `/pmo-features/programmes/${progA.id}/benefits/remove`,
      { reason: REASON, benefit_id: benefitId })).status).toBe(200);
    const afterDetach = await mgrA.api.call("get",
      `/pmo-features/programmes/${progA.id}/benefits`);
    expect(afterDetach.body.total).toBe(0);
    expect((await mgrA.api.call("post", `/pmo-features/programmes/${progA.id}/benefits`,
      { reason: REASON, benefit_id: benefitId })).status).toBe(200);

    // Rollups reconcile numerically: zero double count everywhere.
    const rollA = await mgrA.api.call("get", `/pmo-features/programmes/${progA.id}/rollup`);
    expect(rollA.status, JSON.stringify(rollA.body)).toBe(200);
    expect(rollA.body.project_count).toBe(1);
    expect(rollA.body.site_count).toBe(1);
    expect(Number(rollA.body.progress_pct)).toBe(100);
    expect(Number(rollA.body.benefits.realized_total)).toBe(5000);
    expect(Number(rollA.body.benefits.target_total)).toBe(8000);
    expect(rollA.body.double_count).toMatchObject({ projects: 0, sites: 0, benefits: 0, money: 0 });

    const pfRoll = await admin.api.call("get",
      `/pmo-features/programmes/portfolio/${portfolioId}/rollup`);
    expect(pfRoll.status, JSON.stringify(pfRoll.body)).toBe(200);
    expect(pfRoll.body.projects).toMatchObject({ total: 3, in_programmes: 2, direct: 1, reconciled: true });
    expect(pfRoll.body.sites).toMatchObject({ total: 1, in_programmes: 1, direct: 0, reconciled: true });
    expect(Number(pfRoll.body.benefits.realized_total)).toBe(5000);
    expect(Number(pfRoll.body.benefits.in_programmes_realized)).toBe(5000);
    expect(Number(pfRoll.body.benefits.direct_realized)).toBe(0);
    expect(pfRoll.body.benefits.reconciled).toBe(true);
    expect(Number(pfRoll.body.double_count.projects)).toBe(0);
    expect(Number(pfRoll.body.double_count.sites)).toBe(0);
    expect(Number(pfRoll.body.double_count.benefits)).toBe(0);
    expect(Number(pfRoll.body.double_count.money)).toBe(0);
    // A program manager does not read whole-portfolio figures through scope.
    expect((await mgrA.api.call("get",
      `/pmo-features/programmes/portfolio/${portfolioId}/rollup`)).status).toBe(404);

    // One platform scope on the existing engines; AI/Ask never executes.
    const scope = await mgrA.api.call("get", `/pmo-features/programmes/${progA.id}/platform-scope`);
    expect(scope.status, JSON.stringify(scope.body)).toBe(200);
    expect(scope.body.project_ids).toEqual([projectA]);
    const ai = (scope.body.services as { service: string; can_execute?: boolean }[])
      .find((s) => s.service === "ai_ask");
    expect(ai?.can_execute).toBe(false);
    expect(scope.body.grants_no_bypass).toEqual(
      expect.arrayContaining(["rls", "custody", "fac_closure", "contract_owner"]));

    // FK integrity: portfolio and project keys exist as real constraints.
    const fks = await db.query(
      `SELECT conname FROM pg_constraint
        WHERE conname IN ('pmo_programmes_portfolio_fk',
                          'pmo_programme_projects_project_fk')
        ORDER BY conname`,
    );
    expect(fks.rows.map((r: { conname: string }) => r.conname)).toEqual([
      "pmo_programme_projects_project_fk", "pmo_programmes_portfolio_fk",
    ]);

    // Scope wiring: the existing PMO visibility helper unions program scope,
    // so manager A sees project A through it, never B or the direct project.
    const visible = await db.query(
      "SELECT public.pmo_member_project_ids($1) AS ids", [mgrA.user.id]);
    expect(visible.rows[0].ids).toContain(projectA);
    expect(visible.rows[0].ids).not.toContain(projectB);
    expect(visible.rows[0].ids).not.toContain(projectDirect);

    // FORCE RLS on the scope tables; the app role holds no direct grant.
    const rls = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE relname IN ('pmo_programmes','pmo_programme_projects',
                          'pmo_programme_assignments','pmo_programme_benefits')
        ORDER BY relname`,
    );
    expect(rls.rows).toHaveLength(4);
    for (const r of rls.rows as { relrowsecurity: boolean; relforcerowsecurity: boolean }[]) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }
    const direct = await db.query(
      `SELECT has_table_privilege('pmis_app', 'public.pmo_programme_assignments', 'SELECT') AS a,
              has_table_privilege('pmis_app', 'public.pmo_programme_benefits', 'SELECT') AS b`,
    );
    expect(direct.rows[0]).toMatchObject({ a: false, b: false });

    // No program door writes custody, FAC closure or contract ownership.
    const doors = await db.query(
      `SELECT proname, pg_get_functiondef(oid) AS def FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname LIKE 'pmo_programme%'`,
    );
    expect(doors.rows.length).toBeGreaterThan(8);
    for (const d of doors.rows as { proname: string; def: string }[]) {
      expect(d.def, d.proname).not.toMatch(/contract_owner\s*=|INSERT INTO public\.\w*custody|UPDATE public\.\w*custody|fac_close/i);
    }
  });

  it("Programs screen picks by name/code and edits assignments/benefits with a reason", () => {
    const page = readFileSync(
      new URL("../../web/src/pages/Programs.tsx", import.meta.url), "utf8");
    // No raw id is typed by hand anywhere on the screen.
    expect(page).not.toContain("Portfolio ID");
    expect(page).not.toContain("Project ID");
    expect(page).not.toContain("معرف المحفظة");
    expect(page).not.toContain("معرف المشروع");
    // Selection lists: portfolio, project, person/position and benefit.
    expect(page).toContain("useProgramPortfolios");
    expect(page).toContain("useProgramOptions");
    expect(page.match(/<select/g)?.length).toBeGreaterThanOrEqual(4);
    // Assignment and benefit editing, every edit carrying the reason.
    for (const hook of ["useSaveProgramAssignment", "useRemoveProgramAssignment",
      "useAttachProgramBenefit", "useDetachProgramBenefit"]) {
      expect(page).toContain(hook);
    }
    expect(page).toContain("reason: reason.trim()");
    expect(page).not.toContain("from programs screen");
  });
});
