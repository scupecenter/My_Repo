import { randomBytes } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { actor, makeSite, plainAdmin, type Actor } from "./wf-helpers";

/**
 * PMO acceptance item 8, direct proof: a live execution change on the sites of
 * a portfolio returns to the portfolio rollup, appears on the PMO dashboard
 * layer (GET /portfolio/rollup and GET /project-portfolios/rollup, the two
 * datasets the PMO dashboard page reads), and drills down to the project,
 * site and region detail rows with the same totals at every level.
 *
 * Numbers: 2 projects, 3 sites (2 in progress in region 5, 1 not started in
 * region 6). Execution then completes 1 site and cancels 1 site, so the
 * portfolio totals move completed 0 -> 1, in progress 2 -> 1,
 * not started 1 -> 0, cancelled 0 -> 1, while the dashboard layer (which
 * counts a cancelled site nowhere) moves 3 -> 2 sites.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let originalEnabled: boolean | null = null;

const REASON = "pmo live execution rollup test";

interface PmoProjectRow {
  code: string;
  sites: number;
  sites_completed: number;
  sites_in_progress: number;
  sites_not_started: number;
  sites_cancelled: number;
}
interface DashProjectRow {
  project: { code: string } | null;
  sites: number;
  regions: { region_id: number }[];
}
interface DashPortfolioRow {
  portfolio: { code: string };
  sites: number;
  projects: DashProjectRow[];
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  // The PMO dashboard layer answers 404 while its hub setting is off; open it
  // for this suite and restore the original value afterwards.
  const settings = await admin.api.call("get", "/settings/dashboard/portfolio");
  expect(settings.status).toBe(200);
  originalEnabled = settings.body.enabled as boolean;
  if (!originalEnabled) {
    const put = await admin.api.call(
      "put",
      "/settings/dashboard/portfolio",
      { reason: REASON, enabled: true },
      { "if-match": `"${settings.body.version}"` },
    );
    expect(put.status).toBe(200);
    expect(put.body.enabled).toBe(true);
  }
});

afterAll(async () => {
  if (originalEnabled === false) {
    const settings = await admin.api.call("get", "/settings/dashboard/portfolio");
    if (settings.status === 200 && settings.body.enabled === true) {
      await admin.api.call(
        "put",
        "/settings/dashboard/portfolio",
        { reason: REASON, enabled: false },
        { "if-match": `"${settings.body.version}"` },
      );
    }
  }
  await db.end();
  await app.close();
});

describe("pmo live execution returns to the portfolio and the dashboard (item 8)", () => {
  it("completing and cancelling live sites moves the portfolio, dashboard and drill-down totals together", async () => {
    const suffix = randomBytes(3).toString("hex").toUpperCase();
    const portfolioCode = `P-LIVE8-${suffix}`;
    const codeA = `LIVE8-A-${suffix}`;
    const codeB = `LIVE8-B-${suffix}`;

    const member = await actor(app, db, {
      level: "entry",
      grants: [["dashboard", "view"], ["portfolio", "view"], ["sites", "view"]],
      regions: [5, 6],
      modules: null,
    });

    const pf = await admin.api.call("post", "/pmo/portfolios", {
      reason: REASON,
      code: portfolioCode,
      name_en: "Live execution portfolio",
      name_ar: "محفظة التنفيذ الحي",
    });
    expect(pf.status).toBe(201);
    const portfolioId = pf.body.id as string;

    const mkProject = async (code: string): Promise<string> => {
      const r = await admin.api.call("post", "/pmo/projects", {
        reason: REASON,
        code,
        name_en: code,
        status: "draft",
        portfolio_id: portfolioId,
      });
      expect(r.status).toBe(201);
      return r.body.id as string;
    };
    const projectA = await mkProject(codeA);
    const projectB = await mkProject(codeB);

    const siteA1 = await makeSite(db, 5, { prefix: "LIVE8", status: "in_progress" });
    const siteA2 = await makeSite(db, 5, { prefix: "LIVE8", status: "in_progress" });
    const siteB1 = await makeSite(db, 6, { prefix: "LIVE8", status: "not_started" });
    for (const [projectId, siteId] of [
      [projectA, siteA1.id],
      [projectA, siteA2.id],
      [projectB, siteB1.id],
    ] as const) {
      const r = await admin.api.call("post", `/pmo/projects/${projectId}/sites`, {
        reason: REASON,
        site_id: siteId,
      });
      expect(r.status).toBe(201);
    }
    expect(
      (await admin.api.call("post", `/pmo/portfolios/${portfolioId}/members`, {
        reason: REASON,
        user_id: member.user.id,
        level: "delivery",
      })).status,
    ).toBe(201);

    // Activation contract (12085): a project is created as a draft and only an
    // activated project is a dashboard rollup row, so the two operational
    // projects are activated through the same flag the activation decision
    // sets (the pattern of project-portfolios.test.ts).
    await db.query(`SELECT set_config('app.project_activation', '1', false)`);
    await db.query(
      `UPDATE projects SET status = 'active', is_active = true WHERE id IN ($1, $2)`,
      [projectA, projectB],
    );
    await db.query(`SELECT set_config('app.project_activation', '', false)`);
    // A project's dashboard figures reach only its members and System Admins.
    await db.query(
      `INSERT INTO project_members (project_id, user_id) VALUES ($1, $3), ($2, $3)
       ON CONFLICT (project_id, user_id) DO NOTHING`,
      [projectA, projectB, member.user.id],
    );

    const pmoRollup = async () => {
      const r = await member.api.call("get", `/pmo/portfolios/${portfolioId}/rollup`);
      expect(r.status).toBe(200);
      return r.body as {
        totals: Record<string, number>;
        projects: PmoProjectRow[];
        partial: boolean;
      };
    };
    const dashProjects = async (): Promise<DashProjectRow[]> => {
      const r = await member.api.call("get", "/portfolio/rollup");
      expect(r.status).toBe(200);
      return (r.body.projects as DashProjectRow[]).filter(
        (p) => p.project?.code === codeA || p.project?.code === codeB,
      );
    };
    const dashPortfolio = async (): Promise<DashPortfolioRow> => {
      const r = await member.api.call("get", "/project-portfolios/rollup");
      expect(r.status).toBe(200);
      const row = (r.body.portfolios as DashPortfolioRow[]).find(
        (p) => p.portfolio.code === portfolioCode,
      );
      expect(row).toBeTruthy();
      return row as DashPortfolioRow;
    };

    // Before the execution change: every layer agrees on 2 projects, 3 sites.
    const before = await pmoRollup();
    expect(before.partial).toBe(false);
    expect(before.totals).toMatchObject({
      projects: 2,
      sites: 3,
      sites_completed: 0,
      sites_in_progress: 2,
      sites_not_started: 1,
      sites_on_hold: 0,
      sites_cancelled: 0,
    });
    expect(before.projects.find((p) => p.code === codeA)).toMatchObject({
      sites: 2,
      sites_completed: 0,
      sites_in_progress: 2,
    });
    expect(before.projects.find((p) => p.code === codeB)).toMatchObject({
      sites: 1,
      sites_not_started: 1,
    });
    const dashBefore = await dashProjects();
    expect(dashBefore.find((p) => p.project?.code === codeA)?.sites).toBe(2);
    expect(dashBefore.find((p) => p.project?.code === codeB)?.sites).toBe(1);
    const portfolioBefore = await dashPortfolio();
    expect(portfolioBefore.sites).toBe(3);
    expect(portfolioBefore.projects).toHaveLength(2);
    expect(portfolioBefore.projects.reduce((n, p) => n + p.sites, 0)).toBe(3);

    // The live execution change: one site completes, one site is cancelled.
    await db.query(`UPDATE sites SET overall_status = 'completed', updated_at = now() WHERE id = $1`, [siteA1.id]);
    await db.query(`UPDATE sites SET overall_status = 'cancelled', updated_at = now() WHERE id = $1`, [siteB1.id]);

    // The portfolio rollup carries the change in its totals and project rows.
    const after = await pmoRollup();
    expect(after.totals).toMatchObject({
      projects: 2,
      sites: 3,
      sites_completed: 1,
      sites_in_progress: 1,
      sites_not_started: 0,
      sites_on_hold: 0,
      sites_cancelled: 1,
    });
    expect(after.projects.find((p) => p.code === codeA)).toMatchObject({
      sites: 2,
      sites_completed: 1,
      sites_in_progress: 1,
      sites_cancelled: 0,
    });
    expect(after.projects.find((p) => p.code === codeB)).toMatchObject({
      sites: 1,
      sites_not_started: 0,
      sites_cancelled: 1,
    });
    // The status buckets still sum back to the site total.
    expect(
      after.totals.sites_completed +
        after.totals.sites_in_progress +
        after.totals.sites_not_started +
        after.totals.sites_on_hold +
        after.totals.sites_cancelled,
    ).toBe(after.totals.sites);

    // The dashboard layer shows the same execution: the cancelled site counts
    // nowhere there, so 3 dashboard sites become 2, project by project.
    const dashAfter = await dashProjects();
    expect(dashAfter.find((p) => p.project?.code === codeA)?.sites).toBe(2);
    expect(dashAfter.find((p) => p.project?.code === codeB)?.sites ?? 0).toBe(0);
    expect(dashAfter.reduce((n, p) => n + p.sites, 0)).toBe(2);
    const portfolioAfter = await dashPortfolio();
    expect(portfolioAfter.sites).toBe(2);
    expect(portfolioAfter.projects.reduce((n, p) => n + p.sites, 0)).toBe(2);
    // Dashboard sites = portfolio sites minus the cancelled ones: one truth.
    expect(portfolioAfter.sites).toBe(after.totals.sites - after.totals.sites_cancelled);

    // Drill-down: portfolio -> projects -> sites -> region detail, same totals.
    const projects = await member.api.call("get", `/pmo/portfolios/${portfolioId}/projects`);
    expect(projects.status).toBe(200);
    expect(projects.body.total).toBe(2);
    const projectRows = projects.body.projects as {
      code: string;
      site_count: number;
      sites_completed: number;
    }[];
    expect(projectRows.map((p) => p.code).sort()).toEqual([codeA, codeB].sort());
    expect(projectRows.reduce((n, p) => n + p.site_count, 0)).toBe(3);
    expect(projectRows.reduce((n, p) => n + p.sites_completed, 0)).toBe(1);

    const sites = await member.api.call("get", `/pmo/portfolios/${portfolioId}/sites`);
    expect(sites.status).toBe(200);
    expect(sites.body.total).toBe(3);
    const siteRows = sites.body.sites as {
      site_id: string;
      project_id: string;
      region_id: number;
      overall_status: string;
    }[];
    expect(siteRows.find((s) => s.site_id === siteA1.id)).toMatchObject({
      project_id: projectA,
      region_id: 5,
      overall_status: "completed",
    });
    expect(siteRows.find((s) => s.site_id === siteA2.id)).toMatchObject({
      project_id: projectA,
      region_id: 5,
      overall_status: "in_progress",
    });
    expect(siteRows.find((s) => s.site_id === siteB1.id)).toMatchObject({
      project_id: projectB,
      region_id: 6,
      overall_status: "cancelled",
    });

    const regionSites = await member.api.call("get", "/pmo/regions/5/sites");
    expect(regionSites.status).toBe(200);
    expect(regionSites.body.return_to).toBe("/pmo");
    const regionRows = regionSites.body.sites as {
      site_id: string;
      project_code: string | null;
      overall_status?: string;
    }[];
    const mine = regionRows.filter((s) => s.site_id === siteA1.id || s.site_id === siteA2.id);
    expect(mine).toHaveLength(2);
    expect(mine.every((s) => s.project_code === codeA)).toBe(true);
  });
});
