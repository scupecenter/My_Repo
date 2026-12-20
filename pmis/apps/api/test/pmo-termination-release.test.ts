import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { makeSite, plainAdmin } from "./wf-helpers";

/**
 * PMO item 27 (migration 9972 on main, formerly duplicated here as 9973): terminating a project releases its funding,
 * its allocations and its linked demand in the same transaction. Before the
 * termination the project site carries an active funding source (10,000
 * committed, 3,000 disbursed), two active allocations (80 committed hours and
 * 20 requested hours) and two open demands (one accepted with 800 funding and
 * linked to the project, one submitted on the site). After it, the source is
 * closed with 7,000 released, no requested or committed allocation remains,
 * both demands are withdrawn with the accepted funding cleared, all four
 * pipeline steps are done, and a second project's rows are untouched.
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

const REASON = "pmo termination release test";

describe("pmo termination release (9972)", () => {
  it("releases funding, allocations and the linked demand when the project is terminated", async () => {
    const admin = await plainAdmin(app, db);
    // The demand requester is a second admin: the requester may not decide an own demand (9612/9670),
    // so the fixture's accepted demands are requested by one user and decided by the other.
    const requester = await plainAdmin(app, db);
    const stamp = Date.now().toString(36).toUpperCase();
    const site = await makeSite(db, 5, { prefix: "PMOT27" });
    const otherSite = await makeSite(db, 5, { prefix: "PMOT27X" });

    const pf = await admin.api.call("post", "/pmo/portfolios", {
      reason: REASON, code: `P-T27-${stamp}`, name_en: "Termination release portfolio", name_ar: "محفظة تحرير الإنهاء",
    });
    expect(pf.status).toBe(201);
    const mkProject = async (code: string, siteId: string) => {
      const r = await admin.api.call("post", "/pmo/projects", {
        reason: REASON, code, name_en: code, status: "draft", portfolio_id: pf.body.id,
      });
      expect(r.status).toBe(201);
      const linked = await admin.api.call("post", `/pmo/projects/${r.body.id}/sites`, { reason: REASON, site_id: siteId });
      expect(linked.status).toBe(201);
      return r.body.id as string;
    };
    const projectId = await mkProject(`PRJ-T27-${stamp}`, site.id);
    const otherProjectId = await mkProject(`PRJ-T27X-${stamp}`, otherSite.id);

    // Funding before: one active source on the project site, one on the other.
    const funding = (await db.query(
      `INSERT INTO pmo_funding_sources (name, site_id, currency, committed_amount, status, created_by)
       VALUES ('T27 grant', $1, 'USD', 10000, 'active', $2) RETURNING id`, [site.id, admin.user.id])).rows[0].id as string;
    await db.query(
      `INSERT INTO pmo_funding_disbursements (source_id, amount, currency, received_date, created_by)
       VALUES ($1, 3000, 'USD', '2026-06-01', $2)`, [funding, admin.user.id]);
    const otherFunding = (await db.query(
      `INSERT INTO pmo_funding_sources (name, site_id, currency, committed_amount, status, created_by)
       VALUES ('T27 other grant', $1, 'USD', 5000, 'active', $2) RETURNING id`, [otherSite.id, admin.user.id])).rows[0].id as string;

    // Allocations before: committed and requested on the project site.
    const alloc = async (siteId: string, status: string, hours: number) =>
      (await db.query(
        `INSERT INTO pmo_allocations (site_id, region_id, person_name, skill_code, mode, hours, start_date, end_date, status, requested_by, decided_by, decided_at)
         VALUES ($1, 5, 'T27 person', 'civil', 'hours', $2, '2026-12-14', '2026-12-25', $3, $4, $4, now()) RETURNING id`,
        [siteId, hours, status, admin.user.id])).rows[0].id as string;
    const allocCommitted = await alloc(site.id, "committed", 80);
    const allocRequested = await alloc(site.id, "requested", 20);
    const otherAlloc = await alloc(otherSite.id, "committed", 40);

    // Demands before: accepted and linked to the project, submitted on its
    // site, and accepted on the other project (the untouched control).
    // Inserted as scored/submitted, linked, then accepted by update: the
    // accept trigger sees the exactly-one link and creates no second project.
    const demand = async (code: string, siteId: string, status: string, fundingAmount: number | null, linkProject: string | null) => {
      const id = (await db.query(
        `INSERT INTO pmo_demands (code, title, site_id, requested_by, requested_amount, status, total_score)
         VALUES ($1, $2, $3, $4, 1000, $5, CASE WHEN $5 = 'submitted' THEN NULL ELSE 4.50 END) RETURNING id`,
        [code, `T27 demand ${code}`, siteId, requester.user.id, status === "accepted" ? "scored" : status])).rows[0].id as string;
      if (linkProject) {
        await db.query(`INSERT INTO pmo_demand_projects (demand_id, project_id, created_by) VALUES ($1, $2, $3)`,
          [id, linkProject, admin.user.id]);
      }
      if (status === "accepted") {
        await db.query(
          `UPDATE pmo_demands SET status = 'accepted', decided_by = $2, decided_at = now(),
             decision_reason = 'accepted for the test', funding_amount = $3 WHERE id = $1`,
          [id, admin.user.id, fundingAmount]);
      }
      return id;
    };
    const accepted = await demand(`PMO-D-T27A-${stamp}`, site.id, "accepted", 800, projectId);
    const submitted = await demand(`PMO-D-T27S-${stamp}`, site.id, "submitted", null, null);
    const otherDemand = await demand(`PMO-D-T27X-${stamp}`, otherSite.id, "accepted", 600, otherProjectId);

    // The before state, read back: everything is held by the project.
    const before = await db.query(
      `SELECT
         (SELECT status FROM pmo_funding_sources WHERE id = $1) AS funding_status,
         (SELECT count(*)::int FROM pmo_allocations WHERE site_id = $2 AND status IN ('requested', 'committed')) AS active_allocations,
         (SELECT coalesce(sum(hours), 0) FROM pmo_allocations WHERE site_id = $2 AND status IN ('requested', 'committed')) AS active_hours,
         (SELECT count(*)::int FROM pmo_demands WHERE id IN ($3, $4) AND status IN ('submitted', 'scored', 'accepted')) AS open_demands,
         (SELECT funding_amount FROM pmo_demands WHERE id = $3) AS accepted_funding`,
      [funding, site.id, accepted, submitted]);
    expect(before.rows[0].funding_status).toBe("active");
    expect(before.rows[0].active_allocations).toBe(2);
    expect(Number(before.rows[0].active_hours)).toBe(100);
    expect(before.rows[0].open_demands).toBe(2);
    expect(Number(before.rows[0].accepted_funding)).toBe(800);

    // Terminate through the API door.
    const term = await admin.api.call("post", `/pmo/projects/${projectId}/terminate`, { reason: REASON });
    expect(term.status).toBe(201);
    expect(term.body).toMatchObject({ project_id: projectId, status: "complete" });
    const steps = term.body.steps as { step: string; status: string; carrier_pr: number | null; detail: Record<string, unknown> }[];
    expect(steps).toHaveLength(4);
    for (const step of steps) {
      expect(step.status).toBe("done");
    }
    const detail = (name: string) => steps.find((s) => s.step === name)!.detail;
    expect(detail("funding_release")).toMatchObject({ released: true, sources_closed: 1 });
    const byCurrency = detail("funding_release").by_currency as Record<string, unknown>[];
    expect(byCurrency).toHaveLength(1);
    expect(byCurrency[0]).toMatchObject({ currency: "USD", sources: 1 });
    expect(Number(byCurrency[0]!.committed)).toBe(10000);
    expect(Number(byCurrency[0]!.disbursed)).toBe(3000);
    expect(Number(byCurrency[0]!.released)).toBe(7000);
    expect(detail("allocations_release")).toMatchObject({ released: true, allocations_released: 2 });
    expect(Number(detail("allocations_release").hours_released)).toBe(100);
    expect(detail("demand_close")).toMatchObject({ released: true, demands_closed: 2 });
    expect(Number(detail("demand_close").funding_released)).toBe(800);

    // The after state, read back: nothing stays held by the terminated project.
    const after = await db.query(
      `SELECT
         (SELECT status FROM projects WHERE id = $1) AS project_status,
         (SELECT status FROM pmo_funding_sources WHERE id = $2) AS funding_status,
         (SELECT count(*)::int FROM pmo_allocations WHERE site_id = $3 AND status IN ('requested', 'committed')) AS active_allocations,
         (SELECT count(*)::int FROM pmo_allocations WHERE id IN ($4, $5) AND status = 'released' AND decided_by IS NOT NULL AND decided_at IS NOT NULL) AS released_allocations,
         (SELECT count(*)::int FROM pmo_demands WHERE id IN ($6, $7) AND status = 'withdrawn' AND funding_amount IS NULL AND decided_at IS NOT NULL) AS closed_demands`,
      [projectId, funding, site.id, allocCommitted, allocRequested, accepted, submitted]);
    expect(after.rows[0].project_status).toBe("terminated");
    expect(after.rows[0].funding_status).toBe("closed");
    expect(after.rows[0].active_allocations).toBe(0);
    expect(after.rows[0].released_allocations).toBe(2);
    expect(after.rows[0].closed_demands).toBe(2);

    // The other project keeps its funding, allocation and demand.
    const control = await db.query(
      `SELECT
         (SELECT status FROM pmo_funding_sources WHERE id = $1) AS funding_status,
         (SELECT status FROM pmo_allocations WHERE id = $2) AS allocation_status,
         (SELECT status FROM pmo_demands WHERE id = $3) AS demand_status,
         (SELECT funding_amount FROM pmo_demands WHERE id = $3) AS demand_funding,
         (SELECT status FROM projects WHERE id = $4) AS project_status`,
      [otherFunding, otherAlloc, otherDemand, otherProjectId]);
    expect(control.rows[0]).toMatchObject({
      funding_status: "active", allocation_status: "committed",
      demand_status: "accepted", project_status: "draft",
    });
    expect(Number(control.rows[0].demand_funding)).toBe(600);

    // Re-running the completed termination is idempotent and releases nothing twice.
    const rerun = await admin.api.call("post", `/pmo/terminations/${term.body.id}/rerun`, { reason: REASON });
    expect(rerun.status).toBe(201);
    expect(rerun.body.status).toBe("complete");
    const still = await db.query(
      `SELECT count(*)::int AS n FROM pmo_allocations WHERE site_id = $1 AND status IN ('requested', 'committed')`, [site.id]);
    expect(still.rows[0].n).toBe(0);
  });
});
