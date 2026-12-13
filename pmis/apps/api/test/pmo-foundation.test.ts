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
        grants: [["gecol", "view"], ["gecol", "create"], ["gecol", "edit"], ["dashboard", "view"]],
        regions: [region],
        modules: null,
      });
      const site = await makeSite(db, region, { prefix: "PMO" });
      await db.query("UPDATE sites SET scope_gecol_power = 'yes', scope_hlc_fiber = 'yes' WHERE id = $1", [site.id]);
      return { entry, site };
    };
    const a = await mkMember(7);
    const b = await mkMember(8);
    const c = await mkMember(9);
    const outsider = await mkMember(7);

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
      const r = await admin.api.call("post", "/pmo/projects", { reason: REASON, code, name_en: name, status: "active", portfolio_id: portfolioId });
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

    // the shared metrics dictionary: eleven definitions, three of them not recomputable yet
    const defs = await admin.api.call("get", "/pmo/metrics/definitions");
    expect(defs.status).toBe(200);
    expect((defs.body.definitions as { key: string }[]).map((d) => d.key)).toEqual(
      expect.arrayContaining(["project_count", "site_count", "progress_weighted", "budget_used_pct", "allocation_load_pct"]),
    );
    expect(defs.body.definitions).toHaveLength(11);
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
    expect(Number(value.body.value)).toBe(3);
    expect(value.body.computed_at).toBeTruthy();

    // the live reconciliation check agrees with the rollup within the recorded bound
    const rec = await admin.api.call("get", `/pmo/reconciliation?scope=portfolio:${portfolioId}&ref_date=2026-12-11`);
    expect(rec.status).toBe(200);
    expect(rec.body).toMatchObject({ reconciled: true, bound: 0.01 });
    const checks = rec.body.checks as { metric: string; deviation: number; within_bound: boolean }[];
    expect(checks.map((c) => c.metric)).toEqual(expect.arrayContaining(["project_count", "site_count", "progress_weighted"]));
    expect(checks.every((c) => c.within_bound && Number(c.deviation) === 0)).toBe(true);

    // the region drill-down lists the site rows with a return link to /pmo
    const regionSites = await admin.api.call("get", "/pmo/regions/7/sites");
    expect(regionSites.status).toBe(200);
    expect(regionSites.body.return_to).toBe("/pmo");
    const rows = regionSites.body.sites as { id: string; project_code: string | null }[];
    expect(rows.map((s) => s.id)).toContain(a.site.id);
    expect(rows.find((s) => s.id === a.site.id)?.project_code).toBe("PRJ-1");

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

    // the benefit-to-goal link waits on the benefits register of #3864: unmerged dependency, not a guess
    const bad = await admin.api.call("post", "/pmo/benefit-goal-links", {
      reason: REASON,
      benefit_id: "11111111-1111-4111-8111-111111111111",
      goal_id: goalId,
      measurement_source: "benefits register",
    });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain("unmerged_dependency");

    // the contractor validation control: an unknown record is not valid
    const check = await admin.api.call("get", "/pmo/contractor-check?record_id=22222222-2222-4222-8222-222222222222");
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({ exists: false, valid: false, stale: null });

    // the termination pipeline: the project status step completes, the release steps wait on their carriers
    const term = await admin.api.call("post", `/pmo/projects/${p3}/terminate`, { reason: REASON });
    expect(term.status).toBe(201);
    expect(term.body).toMatchObject({ project_id: p3, status: "blocked" });
    const steps = term.body.steps as { step: string; status: string; carrier_pr: number | null }[];
    expect(steps.find((s) => s.step === "project_status")).toMatchObject({ status: "done" });
    expect(steps.find((s) => s.step === "funding_release")).toMatchObject({ status: "blocked", carrier_pr: 3872 });
    expect(steps.find((s) => s.step === "allocations_release")).toMatchObject({ status: "blocked", carrier_pr: 3868 });
    expect(steps.find((s) => s.step === "demand_close")).toMatchObject({ status: "blocked", carrier_pr: 3863 });
    const rerun = await admin.api.call("post", `/pmo/terminations/${term.body.id}/rerun`, { reason: REASON });
    expect(rerun.status).toBe(201);
    expect(rerun.body.status).toBe("blocked");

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
    expect((await admin.api.call("put", `/pmo/projects/${p1}`, { reason: REASON, code: "PRJ-1", name_en: "First project", status: "active" }, { "If-Match": '"999"' })).status).toBe(412);
    expect(codesOf((await admin.api.call("put", `/pmo/projects/${p1}`, { reason: "x", code: "PRJ-1", name_en: "First project", status: "active" }, { "If-Match": cur.headers.etag as string })).body)).toContain("/reason:min_length");
  });
});
