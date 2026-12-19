import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { actor, makeSite, plainAdmin, type Actor, type Site } from "./wf-helpers";

/**
 * PMO foundation (contract 0.15.9643, migrations 9643-9646): one portfolio model with enforced membership levels,
 * the project object over several projects, the shared metrics dictionary with ref_date, the reconciliation check,
 * the strategic layer over the goals object, the benefit-to-goal link, the contractor validation control and the
 * PMO alerts. The database checks the rules again.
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

const codesOf = (body: { errors?: { code: string; path?: string }[] }): string[] =>
  (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

const REASON = "pmo foundation test";

describe("pmo foundation (contract 0.15.9643)", () => {
  it("enforces membership, rolls up several projects, computes shared metrics, reconciles, fits strategy, links benefits and checks contractors", async () => {
    const admin = await plainAdmin(app, db);
    // PMO membership is portfolio-based, not register-matrix based: plain entry
    // actors with a site each (the register team() helper needs a seeded register key).
    const mkMember = async (region: number): Promise<{ entry: Actor; site: Site }> => {
      const entry = await actor(app, db, {
        level: "entry",
        grants: [["grid_power", "view"], ["grid_power", "create"], ["grid_power", "edit"], ["dashboard", "view"]],
        regions: [region],
        modules: null,
      });
      const site = await makeSite(db, region, { prefix: "PMO" });
      // grid_power / optical_fiber scope flags are not needed by the portfolio model; no legacy scope columns are touched here.
      return { entry, site };
    };
    const a = await mkMember(5);
    const b = await mkMember(6);
    const c = await mkMember(7);
    const outsider = await mkMember(5);

    // the settings document starts at version 0 with the seeded defaults
    const settings = await admin.api.call("get", "/settings/pmo");
    expect(settings.status).toBe(200);
    expect(settings.body.version).toBe(0);
    expect(settings.body.rounding.deviation_bound).toBe(0.01);

    // only admin.settings edit may write; If-Match is required; a stale version is refused
    expect((await a.entry.api.call("put", "/settings/pmo", { reason: REASON }, { "If-Match": '"0"' })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/pmo", { reason: REASON })).status).toBe(428);
    expect((await admin.api.call("put", "/settings/pmo", { reason: REASON }, { "If-Match": '"999"' })).status).toBe(412);
    const saved = await admin.api.call("put", "/settings/pmo", { reason: REASON, export: { include_audit: true } }, { "If-Match": '"0"' });
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(1);
    expect(saved.body.export.include_audit).toBe(true);
    expect(saved.body.export.default_format).toBe("xlsx");

    // one portfolio, three projects (N-project scale), one site each, in three regions
    const pf = await admin.api.call("post", "/pmo/portfolios", { reason: REASON, code: "P-J1", name_en: "Foundation portfolio", name_ar: "محفظة الأساس" });
    expect(pf.status).toBe(201);
    const portfolioId = pf.body.id as string;
    expect(pf.body.row_version).toBe(1);

    const mkProject = async (code: string, name: string) => {
      const r = await admin.api.call("post", "/pmo/projects", { reason: REASON, code, name_en: name, status: "draft", portfolio_id: portfolioId });
      expect(r.status).toBe(201);
      return r.body.id as string;
    };
    const p1 = await mkProject("PRJ-1", "First project");
    const p2 = await mkProject("PRJ-2", "Second project");
    const p3 = await mkProject("PRJ-3", "Third project");

    for (const [projectId, siteId] of [[p1, a.site.id], [p2, b.site.id], [p3, c.site.id]] as const) {
      const r = await admin.api.call("post", `/pmo/projects/${projectId}/sites`, { reason: REASON, site_id: siteId });
      expect(r.status).toBe(201);
    }

    // F-03: the member sees exactly this portfolio's projects, and nothing else; the outsider sees none
    const member = await admin.api.call("post", `/pmo/portfolios/${portfolioId}/members`, { reason: REASON, user_id: a.entry.user.id, level: "delivery" });
    expect(member.status).toBe(201);
    const mine = await a.entry.api.call("get", "/pmo/member-projects");
    expect(mine.status).toBe(200);
    expect([...(mine.body.project_ids as string[])].sort()).toEqual([p1, p2, p3].sort());
    const none = await outsider.entry.api.call("get", "/pmo/member-projects");
    expect(none.status).toBe(200);
    expect(none.body.project_ids).toEqual([]);
    const memberPortfolios = await a.entry.api.call("get", "/pmo/portfolios");
    expect(memberPortfolios.status).toBe(200);
    expect((memberPortfolios.body.portfolios as { id: string }[]).map((p) => p.id)).toEqual([portfolioId]);

    // the rollup counts every project of the portfolio, with no partial flag for an admin
    const rollup = await admin.api.call("get", `/pmo/portfolios/${portfolioId}/rollup?ref_date=2026-12-11`);
    expect(rollup.status).toBe(200);
    expect(rollup.body).toMatchObject({ portfolio_id: portfolioId, partial: false });
    expect(rollup.body.totals).toMatchObject({ projects: 3, sites: 3 });
    // #2488 merged: the guarded seam now carries the portfolio_rollup_run result
    expect(rollup.body.portfolio_rollup_source).toBe("2488");
    expect(rollup.body.portfolio_rollup).toBeTruthy();
    // Programme layer (P5): resolved counts when J-4 tables exist, else an honest unavailable basis.
    const hasProgrammes = (await db.query(
      `SELECT to_regclass('public.pmo_programmes') IS NOT NULL AS ok`)).rows[0].ok;
    if (hasProgrammes) {
      expect(rollup.body.programme_basis).toBe("resolved");
      expect(rollup.body.totals.direct_projects).toBe(3);
      expect(rollup.body.totals.programmes).toBe(0);
    } else {
      expect(rollup.body.programme_basis).toBe("unavailable_until_j4");
      expect(rollup.body.totals.programmes).toBe(null);
      expect(rollup.body.totals.direct_projects).toBe(null);
    }
    expect(rollup.body.excluded).toMatchObject({ sites: 0, regions: [] });
    expect(rollup.body.ref_date).toBe("2026-12-11");
    const rollupMember = await a.entry.api.call("get", `/pmo/portfolios/${portfolioId}/rollup`);
    expect(rollupMember.status).toBe(200);
    expect(rollupMember.body.totals.projects).toBe(3);

    // the shared metrics dictionary: thirty-eight definitions on this union (foundation, telecom and merged carriers), some not recomputable yet
    const defs = await admin.api.call("get", "/pmo/metrics/definitions");
    expect(defs.status).toBe(200);
    expect((defs.body.definitions as { key: string }[]).map((d) => d.key)).toEqual(
      expect.arrayContaining(["project_count", "site_count", "progress_weighted", "budget_used_pct", "allocation_load_pct"]),
    );
    expect((defs.body.definitions as unknown[]).length).toBeGreaterThanOrEqual(38);
    const budget = (defs.body.definitions as { key: string; recomputable: boolean; dependency: string }[]).find((d) => d.key === "budget_used_pct");
    expect(budget).toMatchObject({ recomputable: false, dependency: "#3872" });

    // compute for the whole scope with a ref_date, then read the value back with its computation time
    const computed = await admin.api.call("post", "/pmo/metrics/compute", { scope_key: `portfolio:${portfolioId}`, ref_date: "2026-12-11" });
    expect(computed.status).toBe(201);
    expect(computed.body.ref_date).toBe("2026-12-11");
    expect(computed.body.computed_at).toBeTruthy();
    expect(computed.body.inputs_hash).toBeTruthy();
    const value = await admin.api.call("get", `/pmo/metrics/project_count/value?scope=portfolio:${portfolioId}&ref_date=2026-12-11`);
    expect(value.status).toBe(200);
    expect(value.body).toMatchObject({ scope_key: `portfolio:${portfolioId}`, metric_key: "project_count", ref_date: "2026-12-11" });
    // activation contract: the three draft projects are excluded from metrics and named, never counted
    expect((computed.body.excluded_projects as unknown[]).length).toBe(3);
    expect(Number(value.body.value)).toBe(0);
    expect(value.body.computed_at).toBeTruthy();

    // the live reconciliation check agrees with the rollup within the recorded bound
    const rec = await admin.api.call("get", `/pmo/reconciliation?scope=portfolio:${portfolioId}&ref_date=2026-12-11`);
    expect(rec.status).toBe(200);
    expect(rec.body).toMatchObject({ reconciled: true, bound: 0.01 });
    // P0-9: finance/risk/benefits sections are present; unmerged carriers say so, never invent.
    const sections = Object.fromEntries((rec.body.sections as { section: string; basis: string }[]).map((x) => [x.section, x.basis]));
    expect(Object.keys(sections).sort()).toEqual(['benefits', 'finance', 'risk']);
    for (const basis of Object.values(sections)) expect(basis === 'live' || String(basis).startsWith('unavailable_until_')).toBe(true);
    const checks = rec.body.checks as { metric: string; deviation: number; within_bound: boolean }[];
    expect(checks.map((c) => c.metric)).toEqual(expect.arrayContaining(["project_count", "site_count", "progress_weighted"]));
    expect(checks.every((c) => c.within_bound && Number(c.deviation) === 0)).toBe(true);

    // the region drill-down lists the site rows with a return link to /pmo
    const regionSites = await admin.api.call("get", "/pmo/regions/5/sites");
    expect(regionSites.status).toBe(200);
    expect(regionSites.body.return_to).toBe("/pmo");
    const rows = regionSites.body.sites as { site_id: string; project_code: string | null }[];
    expect(rows.map((s) => s.site_id)).toContain(a.site.id);
    expect(rows.find((s) => s.site_id === a.site.id)?.project_code).toBe("PRJ-1");

    // the strategic layer: a goal with a key result, linked to the strategy and to the first project
    const goal = await db.query(
      "INSERT INTO goals (title_en, owner_user_id, period, status) VALUES ($1, $2, '2026', 'active') RETURNING id",
      ["PMO test goal", admin.user.id],
    );
    const goalId = goal.rows[0].id as string;
    await db.query("INSERT INTO goal_key_results (goal_id, title_en, metric, target, current) VALUES ($1, $2, 'count', 10, 5)", [goalId, "KR"]);
    await db.query("INSERT INTO goal_links (goal_id, kind, ref_id) VALUES ($1, 'project', $2)", [goalId, p1]);
    const st = await admin.api.call("post", "/pmo/strategies", { reason: REASON, code: "ST-J1", name_en: "Foundation strategy", status: "active" });
    expect(st.status).toBe(201);
    const strategyId = st.body.id as string;
    const link = await admin.api.call("post", `/pmo/strategies/${strategyId}/goals`, { reason: REASON, goal_id: goalId });
    expect(link.status).toBe(201);
    const fit = await admin.api.call("get", `/pmo/projects/${p1}/strategic-fit`);
    expect(fit.status).toBe(200);
    expect(fit.body).toMatchObject({ project_id: p1, weight: 30 });
    expect(Number(fit.body.score)).toBe(0.5);
    expect(fit.body.goals).toHaveLength(1);

    // the benefit-to-goal link checks the benefits_realization register of #3864: unmerged
    // dependency while that register is absent, not_found for an unknown benefit once it exists
    const bad = await admin.api.call("post", "/pmo/benefit-goal-links", {
      reason: REASON,
      benefit_id: "11111111-1111-4111-8111-111111111111",
      goal_id: goalId,
      measurement_source: "benefits register",
    });
    const hasBenefitsRegister = (await db.query(
      "SELECT EXISTS (SELECT 1 FROM register_definitions WHERE register_key = 'benefits_realization') AS ok")).rows[0].ok;
    if (hasBenefitsRegister) {
      expect(bad.status).toBe(404);
    } else {
      expect(bad.status).toBe(422);
      expect(JSON.stringify(bad.body)).toContain("unmerged_dependency");
    }
    // benefit reviews have one home (the benefit_reviews register): no parallel table,
    // the read is an adapter over that register and the write door refuses toward it
    expect((await db.query("SELECT to_regclass('public.pmo_benefit_reviews') AS r")).rows[0].r).toBeNull();
    const reviews = await admin.api.call("get", "/pmo/benefit-reviews?benefit_id=11111111-1111-4111-8111-111111111111");
    expect(reviews.status).toBe(200);
    expect(reviews.body).toMatchObject({ source: "benefit_reviews", reviews: [] });
    const reviewWrite = await admin.api.call("post", "/pmo/benefit-reviews", {
      reason: REASON, benefit_id: "11111111-1111-4111-8111-111111111111",
      realized_value: 1, outcome: "on track",
    });
    expect(reviewWrite.status).toBe(422);
    expect(JSON.stringify(reviewWrite.body)).toContain("use_benefit_reviews_register");
    // one portfolio model: the P-03 names are adapter views over pmo_portfolios, never tables
    const kinds = (await db.query(
      `SELECT relname, relkind FROM pg_class WHERE oid IN ('public.project_portfolios'::regclass, 'public.project_portfolio_projects'::regclass) ORDER BY relname`)).rows;
    expect(kinds).toEqual([
      { relname: "project_portfolio_projects", relkind: "v" },
      { relname: "project_portfolios", relkind: "v" },
    ]);

    // the contractor validation control: an unknown record is not valid
    const check = await admin.api.call("get", "/pmo/contractor-check?record_id=22222222-2222-4222-8222-222222222222");
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({ exists: false, valid: false, stale: null });

    // the termination pipeline completes: the carriers merged, so the
    // funding, allocations and demand releases execute (migration 9972);
    // the direct release proof with money, people and demands is
    // pmo-funding-gate-termination.test.ts (item 27)
    const term = await admin.api.call("post", `/pmo/projects/${p3}/terminate`, { reason: REASON });
    expect(term.status).toBe(201);
    expect(term.body).toMatchObject({ project_id: p3, status: "complete" });
    const steps = term.body.steps as { step: string; status: string; carrier_pr: number | null; detail: Record<string, unknown> }[];
    expect(steps.find((s) => s.step === "project_status")).toMatchObject({ status: "done" });
    expect(steps.find((s) => s.step === "funding_release")).toMatchObject({ status: "done", carrier_pr: 3872 });
    expect(steps.find((s) => s.step === "allocations_release")).toMatchObject({ status: "done", carrier_pr: 3868 });
    expect(steps.find((s) => s.step === "demand_close")).toMatchObject({ status: "done", carrier_pr: 3863 });
    expect(steps.find((s) => s.step === "funding_release")!.detail).toMatchObject({ released: true });
    expect(steps.find((s) => s.step === "allocations_release")!.detail).toMatchObject({ released: true });
    expect(steps.find((s) => s.step === "demand_close")!.detail).toMatchObject({ released: true });
    const rerun = await admin.api.call("post", `/pmo/terminations/${term.body.id}/rerun`, { reason: REASON });
    expect(rerun.status).toBe(201);
    expect(rerun.body.status).toBe("complete");

    // the alerts: a budget is never reported as zero when it is simply unknown
    const alerts = await admin.api.call("get", `/pmo/alerts?portfolio=${portfolioId}`);
    expect(alerts.status).toBe(200);
    expect(alerts.body.budget).toBe("unavailable");
    expect(alerts.body).toHaveProperty("strip");
    expect(Array.isArray(alerts.body.on_hold)).toBe(true);

    // a non-admin may not write, and the versioned rows refuse a stale If-Match
    expect((await a.entry.api.call("post", "/pmo/projects", { reason: REASON, code: "PRJ-X", name_en: "Nope" })).status).toBe(403);
    const cur = await admin.api.call("get", `/pmo/projects/${p1}`);
    expect(cur.status).toBe(200);
    expect(cur.headers.etag).toBeTruthy();
    expect((await admin.api.call("put", `/pmo/projects/${p1}`, { reason: REASON, code: "PRJ-1", name_en: "First project", status: "active" }, { "If-Match": '"999"' })).status).toBe(412);
    const shortReason = await admin.api.call("put", `/pmo/projects/${p1}`, { reason: "x", code: "PRJ-1", name_en: "First project", status: "active" }, { "If-Match": cur.body.row_version != null ? `"${cur.body.row_version}"` : (cur.headers.etag as string) });
    expect(shortReason.status).toBe(422);
    expect(codesOf(shortReason.body)).toContain("/reason:too_small");
  });

  it("portfolio operator manages only the own portfolio within the settings; a plain member reads and cannot edit site records", async () => {
    const admin = await plainAdmin(app, db);
    const mk = async () =>
      actor(app, db, {
        level: "entry",
        grants: [["grid_power", "view"], ["dashboard", "view"], ["sites", "view"]],
        regions: [7],
        modules: null,
      });
    const operator = await mk();
    const member = await mk();
    const site = await makeSite(db, 7, { prefix: "PMOOP" });

    const pfA = await admin.api.call("post", "/pmo/portfolios", { reason: REASON, code: "P-OP-A", name_en: "Operator portfolio" });
    expect(pfA.status).toBe(201);
    const pfB = await admin.api.call("post", "/pmo/portfolios", { reason: REASON, code: "P-OP-B", name_en: "Other portfolio" });
    expect(pfB.status).toBe(201);
    const proj = await admin.api.call("post", "/pmo/projects", { reason: REASON, code: "PRJ-OP", name_en: "Operator project", status: "draft", portfolio_id: pfA.body.id });
    expect(proj.status).toBe(201);
    expect((await admin.api.call("post", `/pmo/portfolios/${pfA.body.id}/members`, { reason: REASON, user_id: operator.user.id, level: "operator" })).status).toBe(201);
    expect((await admin.api.call("post", `/pmo/portfolios/${pfA.body.id}/members`, { reason: REASON, user_id: member.user.id, level: "delivery" })).status).toBe(201);

    // off by default: the operator cannot write yet, and never holds admin.settings
    const initial = await admin.api.call("get", "/settings/pmo");
    const off = await admin.api.call("put", "/settings/pmo", {
      reason: REASON,
      portfolio: { operator_enabled: false, operator_can_manage_members: false, operator_can_assign_projects: false, operator_can_assign_sites: false },
    }, { "If-Match": `"${initial.body.version}"` });
    expect(off.status).toBe(200);
    expect(off.body.portfolio).toMatchObject({ operator_enabled: false });
    const before = off;
    const denied = await operator.api.call("put", `/pmo/portfolios/${pfA.body.id}`,
      { reason: REASON, code: "P-OP-A", name_en: "Renamed by operator" }, { "If-Match": '"1"' });
    expect(denied.status).toBe(403);

    const enabled = await admin.api.call("put", "/settings/pmo", {
      reason: REASON,
      portfolio: { operator_enabled: true, operator_can_manage_members: true, operator_can_assign_projects: true, operator_can_assign_sites: true },
    }, { "If-Match": `"${before.body.version}"` });
    expect(enabled.status).toBe(200);
    expect(enabled.body.portfolio.operator_enabled).toBe(true);

    // own portfolio only: rename works, code/default changes and the other portfolio do not
    const renamed = await operator.api.call("put", `/pmo/portfolios/${pfA.body.id}`,
      { reason: REASON, code: "P-OP-A", name_en: "Renamed by operator", name_ar: "محفظة المشغّل" }, { "If-Match": '"1"' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name_en).toBe("Renamed by operator");
    expect((await operator.api.call("put", `/pmo/portfolios/${pfA.body.id}`,
      { reason: REASON, code: "P-OP-X", name_en: "Renamed by operator" }, { "If-Match": `"${renamed.body.row_version}"` })).status).toBe(403);
    expect((await operator.api.call("put", `/pmo/portfolios/${pfB.body.id}`,
      { reason: REASON, code: "P-OP-B", name_en: "Hijacked" }, { "If-Match": '"1"' })).status).toBe(403);
    expect((await operator.api.call("post", "/pmo/portfolios", { reason: REASON, code: "P-OP-C", name_en: "Nope" })).status).toBe(403);
    const settingsNow = await admin.api.call("get", "/settings/pmo");
    expect((await operator.api.call("put", "/settings/pmo", { reason: REASON, portfolio: { operator_enabled: false } },
      { "If-Match": `"${settingsNow.body.version}"` })).status).toBe(403);

    // members: the operator manages plain members, never appoints another operator
    const extra = await mk();
    expect((await operator.api.call("post", `/pmo/portfolios/${pfA.body.id}/members`, { reason: REASON, user_id: extra.user.id, level: "delivery" })).status).toBe(201);
    expect((await operator.api.call("post", `/pmo/portfolios/${pfA.body.id}/members`, { reason: REASON, user_id: extra.user.id, level: "operator" })).status).toBe(403);
    expect((await operator.api.call("post", `/pmo/portfolios/${pfA.body.id}/members/remove`, { reason: REASON, user_id: operator.user.id })).status).toBe(403);

    // sites: the operator assigns a site inside the own portfolio
    expect((await operator.api.call("post", `/pmo/projects/${proj.body.id}/sites`, { reason: REASON, site_id: site.id })).status).toBe(201);

    // a plain member reads the allowed details and cannot edit the portfolio or a site record
    expect((await member.api.call("get", `/pmo/portfolios/${pfA.body.id}`)).status).toBe(200);
    expect((await member.api.call("get", `/pmo/portfolios/${pfA.body.id}/projects`)).status).toBe(200);
    expect((await member.api.call("get", `/pmo/portfolios/${pfA.body.id}/sites`)).status).toBe(200);
    expect((await member.api.call("get", `/pmo/projects/${proj.body.id}`)).status).toBe(200);
    expect((await member.api.call("put", `/pmo/portfolios/${pfA.body.id}`,
      { reason: REASON, code: "P-OP-A", name_en: "Member rename" }, { "If-Match": `"${renamed.body.row_version}"` })).status).toBe(403);
    expect((await member.api.call("post", `/pmo/projects/${proj.body.id}/sites/remove`, { reason: REASON, site_id: site.id })).status).toBe(403);
    const siteDetail = await member.api.call("get", `/sites/${site.id}`);
    expect(siteDetail.status).toBe(200);
    const siteEdit = await member.api.call("patch", `/sites/${site.id}`,
      { custom: { near_airport: true }, reason: REASON }, { "If-Match": siteDetail.headers.etag as string });
    expect(siteEdit.status).toBe(403);
  });

  it("acceptance gate: rollup equals drill-down and a portfolio-only member with no site roles works fully", async () => {
    const admin = await plainAdmin(app, db);
    // portfolio-only member: dashboard view only, no sites grant, no site role
    const member = await actor(app, db, {
      level: "entry",
      grants: [["dashboard", "view"]],
      regions: [7],
      modules: null,
    });
    const pf = await admin.api.call("post", "/pmo/portfolios", { reason: REASON, code: "P-GATE", name_en: "Acceptance gate portfolio" });
    expect(pf.status).toBe(201);
    const portfolioId = pf.body.id as string;
    const projectIds: string[] = [];
    const siteIds: string[] = [];
    for (const code of ["PRJ-GATE-1", "PRJ-GATE-2"]) {
      const r = await admin.api.call("post", "/pmo/projects", { reason: REASON, code, name_en: code, status: "draft", portfolio_id: portfolioId });
      expect(r.status).toBe(201);
      projectIds.push(r.body.id as string);
      const site = await makeSite(db, 7, { prefix: "PMOGATE" });
      siteIds.push(site.id);
      expect((await admin.api.call("post", `/pmo/projects/${r.body.id}/sites`, { reason: REASON, site_id: site.id })).status).toBe(201);
    }
    expect((await admin.api.call("post", `/pmo/portfolios/${portfolioId}/members`, { reason: REASON, user_id: member.user.id, level: "delivery" })).status).toBe(201);

    const listOf = (body: Record<string, unknown>, key: string): unknown[] =>
      (Array.isArray(body[key]) ? (body[key] as unknown[]) : Array.isArray(body.items) ? (body.items as unknown[]) : []);

    // the portfolio-only member sees exactly this portfolio and its projects
    const mine = await member.api.call("get", "/pmo/member-projects");
    expect(mine.status).toBe(200);
    expect([...(mine.body.project_ids as string[])].sort()).toEqual([...projectIds].sort());
    const portfolios = await member.api.call("get", "/pmo/portfolios");
    expect(portfolios.status).toBe(200);
    expect((portfolios.body.portfolios as { id: string }[]).map((p) => p.id)).toEqual([portfolioId]);

    // rollup totals equal the drill-down lists (portfolio -> projects -> sites)
    const rollup = await member.api.call("get", `/pmo/portfolios/${portfolioId}/rollup`);
    expect(rollup.status).toBe(200);
    const projects = await member.api.call("get", `/pmo/portfolios/${portfolioId}/projects`);
    expect(projects.status).toBe(200);
    const sites = await member.api.call("get", `/pmo/portfolios/${portfolioId}/sites`);
    expect(sites.status).toBe(200);
    expect(rollup.body.totals.projects).toBe(listOf(projects.body, "projects").length);
    expect(rollup.body.totals.projects).toBe(2);
    expect(rollup.body.totals.sites).toBe(listOf(sites.body, "sites").length);
    expect(rollup.body.totals.sites).toBe(2);
    for (const projectId of projectIds) {
      expect((await member.api.call("get", `/pmo/projects/${projectId}`)).status).toBe(200);
    }
    // reading the portfolio never grants site-record writes
    expect((await member.api.call("post", `/pmo/projects/${projectIds[0]}/sites/remove`, { reason: REASON, site_id: siteIds[0] })).status).toBe(403);
  });

  it("acceptance gate: a rebalancing run records one human decision per project and reads back", async () => {
    const admin = await plainAdmin(app, db);
    const member = await actor(app, db, {
      level: "entry",
      grants: [["dashboard", "view"]],
      regions: [7],
      modules: null,
    });
    const pf = await admin.api.call("post", "/pmo/portfolios", { reason: REASON, code: "P-REBAL", name_en: "Rebalance portfolio" });
    expect(pf.status).toBe(201);
    const projectIds: string[] = [];
    for (const code of ["PRJ-REBAL-1", "PRJ-REBAL-2"]) {
      const r = await admin.api.call("post", "/pmo/projects", { reason: REASON, code, name_en: code, status: "draft", portfolio_id: pf.body.id });
      expect(r.status).toBe(201);
      projectIds.push(r.body.id as string);
    }
    const st = await admin.api.call("post", "/pmo/strategies", { reason: REASON, code: "ST-REBAL", name_en: "Rebalance strategy", status: "active" });
    expect(st.status).toBe(201);

    const items = [
      { project_id: projectIds[0], action: "increase", reason: "ahead of plan, add capacity" },
      { project_id: projectIds[1], action: "hold", reason: "waiting on funding decision" },
    ];
    // rebalancing is a human gate: a plain member may not record a run
    expect((await member.api.call("post", "/pmo/rebalance-runs", { reason: REASON, strategy_id: st.body.id, items })).status).toBe(403);
    // one decision per project: a duplicate project in one run is refused
    const dup = await admin.api.call("post", "/pmo/rebalance-runs", {
      reason: REASON, strategy_id: st.body.id,
      items: [items[0], { ...items[0], action: "decrease" }],
    });
    expect(dup.status).toBe(422);

    const run = await admin.api.call("post", "/pmo/rebalance-runs", { reason: REASON, strategy_id: st.body.id, items });
    expect(run.status).toBe(201);
    expect(run.body).toMatchObject({ strategy_id: st.body.id, reason: REASON });
    const runItems = run.body.items as { project_id: string; project_code: string; action: string; reason: string }[];
    expect(runItems.map((i) => [i.project_code, i.action])).toEqual([
      ["PRJ-REBAL-1", "increase"],
      ["PRJ-REBAL-2", "hold"],
    ]);
    // the run reads back identically by id (the decision log of the review)
    const read = await admin.api.call("get", `/pmo/rebalance-runs/${run.body.id}`);
    expect(read.status).toBe(200);
    expect(read.body.items).toEqual(runItems);
    // recording a run moves no project by itself: hold here is a decision, not an execution
    for (const projectId of projectIds) {
      const p = await admin.api.call("get", `/pmo/projects/${projectId}`);
      expect(p.status).toBe(200);
      expect(p.body.status).toBe("draft");
    }
  });
});
