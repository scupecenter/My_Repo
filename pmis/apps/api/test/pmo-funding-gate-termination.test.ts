import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { actor, makeSite, plainAdmin, type Actor } from "./wf-helpers";

/**
 * PMO acceptance items 6 and 27, direct behavioural proof.
 *
 * Item 6 (funding decision quorum + human gate): with a pmo_demand quorum
 * policy attached (9676 guard over the 9120 quorum engine), a funding accept
 * is refused before the quorum, refused after one of two votes, and still
 * does not happen by itself once the quorum approves: only the explicit
 * human accept by a System Admin, with a reason and If-Match, decides it.
 * The decide door is held to the same gate: no step-up is 401, no reason is
 * 422, a stepped-up admin is still refused 422 before the quorum, an
 * ineligible voter's vote does not count, and the accepted decision is
 * audited. (Merged from the duplicate item-6 test formerly in #3983.)
 * The policy band starts at 777001 so no other suite's demand meets it, and
 * the accepted demand is terminated again in the cleanup so its funding
 * never stays committed in the shared test database. The suites seed regions
 * 1..7 only, so item 6 works in region 7 and item 27 in region 6 (distinct
 * seeded regions, never invented region ids the FK would reject).
 *
 * Item 27 (termination releases funding, allocations and demand): terminating
 * a project closes its active funding sources (committed minus disbursed is
 * the released amount), releases its requested and committed allocations,
 * and closes its submitted, scored and accepted demands with the accepted
 * funding cleared, so the accepted-funding sum drops by exactly that amount
 * and no reservation is left. A termination recorded blocked before
 * migration 9972 completes on rerun with the same releases.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // pmo.demand funding sums are shared in the one test database: serialize
  // with the demand suite (its lock), like pmo-demand.test.ts does.
  await db.query("SELECT pg_advisory_lock(386501)");
}, 600000);
afterAll(async () => {
  await db.query("SELECT pg_advisory_unlock(386501)");
  await db.end();
  await app.close();
});

const REASON = "pmo funding gate and termination release test";
const uniq = () => randomUUID().slice(0, 8).toUpperCase();

const demandRow = async (id: string) =>
  (await db.query("SELECT status, funding_amount FROM pmo_demands WHERE id = $1", [id])).rows[0] as
    { status: string; funding_amount: string | null };

describe("pmo funding quorum, human gate and termination release", () => {
  it("item 6: no funding decision before the quorum and the human confirmation, and it passes after both", async () => {
    const admin = await plainAdmin(app, db);
    const requester = await actor(app, db, { level: "entry", grants: [["sites", "view"]], regions: [7], modules: null });
    const voter1 = await actor(app, db, { level: "approve", regions: [7], modules: null });
    const voter2 = await actor(app, db, { level: "approve", regions: [7], modules: null });
    const outsider = await actor(app, db, { level: "approve", regions: [7], modules: null });
    const noStepUpAdmin = await plainAdmin(app, db, false);
    const site = await makeSite(db, 7, { prefix: "PMOQ" });

    const settings = await admin.api.call("get", "/settings/advanced-ops");
    expect(settings.status).toBe(200);
    const before = settings.body.config;
    const on = await admin.api.call("put", "/settings/advanced-ops",
      { reason: "funding quorum test on", config: { ...before, approval_quorum: { enabled: true, require_reason: true } } },
      { "If-Match": `"${settings.body.version}"` });
    expect(on.status).toBe(200);

    let policyId: string | undefined;
    let projectId: string | undefined;
    try {
      const pol = await admin.api.call("post", "/approval-quorum/policies", {
        area: "pmo_demand", name_en: "Funding quorum gate test", name_ar: "اختبار نصاب التمويل",
        quorum_n: 2, quorum_m: 2, reject_n: 2, value_min: 777001,
        eligible_user_ids: [voter1.user.id, voter2.user.id],
      });
      expect(pol.status, JSON.stringify(pol.body)).toBe(200);
      expect(pol.body).toMatchObject({ area: "pmo_demand", is_active: true });
      expect(Number(pol.body.value_min)).toBe(777001);
      policyId = pol.body.id as string;
      const policyRow = (await db.query(
        "SELECT area, register_key, value_min, value_max, is_active FROM approval_quorum_policies WHERE id = $1",
        [policyId],
      )).rows[0] as { area: string; register_key: string | null; value_min: string; value_max: string | null; is_active: boolean };
      expect(policyRow).toMatchObject({ area: "pmo_demand", register_key: null, value_max: null, is_active: true });
      expect(Number(policyRow.value_min)).toBe(777001);

      const demand = await db.query(
        `INSERT INTO pmo_demands (code, title, site_id, requested_by, requested_amount, status, total_score, scored_at)
         VALUES ($1, 'Quorum funding demand', $2, $3, 888000, 'scored', 4.5, now()) RETURNING id`,
        [`PMO-Q-${uniq()}`, site.id, requester.user.id],
      );
      const demandId = demand.rows[0].id as string;
      const accept = (who: Actor) =>
        who.api.call("post", `/pmo/demands/${demandId}/accept`,
          { reason: REASON, funding_amount: 800000 }, { "If-Match": '"1"' });
      const decide = (who: Actor, body: Record<string, unknown>) =>
        who.api.call("post", `/pmo-demands/${demandId}/decide`, body, { "If-Match": '"1"' });
      const decideBody = { decision: "accept", funding_amount: 800000, reason: REASON };

      // before any vote the quorum has not approved: may_fund is false and
      // the human accept itself is refused by the database guard. The direct
      // evaluation of the same policy, subject and amount is pending too, so
      // the funding door and the quorum engine can never disagree here.
      const direct = await admin.api.call("post", "/approval-quorum/evaluate", {
        area: "pmo_demand", subject_type: "pmo_demand", subject_id: demandId, value_amount: 888000,
      });
      expect(direct.status, JSON.stringify(direct.body)).toBe(200);
      expect(direct.body.state, JSON.stringify(direct.body)).toBe("pending");
      const q0 = await admin.api.call("get", `/pmo/demands/${demandId}/funding-quorum`);
      expect(q0.status, JSON.stringify(q0.body)).toBe(200);
      expect(q0.body, JSON.stringify(q0.body)).toMatchObject({ demand_id: demandId, may_fund: false, state: "pending" });
      expect((await accept(admin)).status).toBeGreaterThanOrEqual(400);
      expect(await demandRow(demandId)).toMatchObject({ status: "scored", funding_amount: null });

      // the explicit human gate on the decide door: a System Admin without
      // step-up is refused, no reason is refused, and even after step-up a
      // reasoned decision is still refused before the quorum
      expect((await decide(noStepUpAdmin, decideBody)).status).toBe(401);
      expect((await noStepUpAdmin.api.stepUp(noStepUpAdmin.user.password)).status).toBe(200);
      expect((await decide(noStepUpAdmin, decideBody)).status).toBe(422);
      expect((await decide(admin, { decision: "accept", funding_amount: 800000 })).status).toBe(422);
      expect(await demandRow(demandId)).toMatchObject({ status: "scored", funding_amount: null });

      // only eligible voters count toward the quorum
      const vote = (who: Actor, note: string) => who.api.call("post", "/approval-quorum/votes", {
        policy_id: policyId, subject_type: "pmo_demand", subject_id: demandId,
        decision: "approve", value_amount: 888000, note,
      });
      expect((await vote(outsider, "ineligible funding vote")).status).toBeGreaterThanOrEqual(400);

      // one of two votes is not the quorum: still pending, still refused
      const vote1 = await vote(voter1, "first funding vote");
      expect(vote1.status).toBe(200);
      expect(vote1.body.evaluation.state).toBe("pending");
      const qMid = await admin.api.call("get", `/pmo/demands/${demandId}/funding-quorum`);
      expect(qMid.body).toMatchObject({ demand_id: demandId, may_fund: false, state: "pending" });
      expect((await decide(admin, decideBody)).status).toBe(422);
      expect((await accept(admin)).status).toBeGreaterThanOrEqual(400);
      expect(await demandRow(demandId)).toMatchObject({ status: "scored", funding_amount: null });

      // the second vote reaches the quorum
      const vote2 = await vote(voter2, "second funding vote");
      expect(vote2.status).toBe(200);
      expect(vote2.body.evaluation.state).toBe("approved");
      const q1 = await admin.api.call("get", `/pmo/demands/${demandId}/funding-quorum`);
      expect(q1.body).toMatchObject({ demand_id: demandId, may_fund: true, state: "approved" });

      // the quorum alone decides nothing: the demand is still scored, and a
      // voter who is not a System Admin cannot confirm it either
      expect(await demandRow(demandId)).toMatchObject({ status: "scored", funding_amount: null });
      expect((await accept(voter1)).status).toBe(403);
      expect(await demandRow(demandId)).toMatchObject({ status: "scored", funding_amount: null });

      // the explicit human confirmation passes now, and only now
      const accepted = await accept(admin);
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({ id: demandId, status: "accepted", funding_amount: 800000 });
      projectId = accepted.body.project_id as string;
      const row = await demandRow(demandId);
      expect(row.status).toBe("accepted");
      expect(Number(row.funding_amount)).toBe(800000);
      const audit = await db.query("SELECT count(*)::int AS c FROM audit_log WHERE entity_id = $1", [demandId]);
      expect(audit.rows[0].c).toBeGreaterThan(0);
    } finally {
      // release the accepted funding again (item 27) so the shared database
      // never keeps this demand committed for the other suites
      if (projectId) {
        const term = await admin.api.call("post", `/pmo/projects/${projectId}/terminate`, { reason: REASON });
        expect(term.status, JSON.stringify(term.body)).toBe(201);
        expect(term.body.status).toBe("complete");
      }
      if (policyId) {
        await admin.api.call("post", "/approval-quorum/policies", {
          id: policyId, area: "pmo_demand", name_en: "Funding quorum gate test", name_ar: "اختبار نصاب التمويل",
          quorum_n: 2, quorum_m: 2, reject_n: 2, value_min: 777001, is_active: false,
          eligible_user_ids: [admin.user.id],
        });
      }
      const cur = await admin.api.call("get", "/settings/advanced-ops");
      await admin.api.call("put", "/settings/advanced-ops",
        { reason: "funding quorum test off", config: before },
        { "If-Match": `"${cur.body.version}"` });
    }
  });

  it("item 27: termination releases funding, allocations and demand, and leaves no reservation", async () => {
    const admin = await plainAdmin(app, db);
    const requester = await actor(app, db, { level: "entry", grants: [["sites", "view"]], regions: [6], modules: null });
    const person = await actor(app, db, { level: "entry", grants: [["sites", "view"]], regions: [6], modules: null });
    const site = await makeSite(db, 6, { prefix: "PMOT" });

    const pf = await admin.api.call("post", "/pmo/portfolios",
      { reason: REASON, code: `P-TERM-${uniq()}`, name_en: "Termination release portfolio" });
    expect(pf.status).toBe(201);
    // creation is always a draft (the 12085 activation contract); a draft
    // project terminates through the same pipeline, as in pmo-foundation
    const proj = await admin.api.call("post", "/pmo/projects",
      { reason: REASON, code: `PRJ-TERM-${uniq()}`, name_en: "Termination release project", status: "draft", portfolio_id: pf.body.id });
    expect(proj.status, JSON.stringify(proj.body)).toBe(201);
    const projectId = proj.body.id as string;
    expect((await admin.api.call("post", `/pmo/projects/${projectId}/sites`, { reason: REASON, site_id: site.id })).status).toBe(201);

    // funding: 5000 committed to the site, 2000 already disbursed
    const fund = await admin.api.call("post", "/pmo-finance/funding",
      { reason: REASON, name: `Termination grant ${uniq()}`, currency: "LYD", committed_amount: 5000, site_id: site.id });
    expect(fund.status, JSON.stringify(fund.body)).toBe(200);
    const sourceId = fund.body.id as string;
    const disb = await admin.api.call("post", `/pmo-finance/funding/${sourceId}/disbursements`,
      { reason: REASON, amount: 2000, currency: "LYD", received_date: "2026-12-01" });
    expect(disb.status, JSON.stringify(disb.body)).toBe(200);
    expect(disb.body.remaining).toBe(3000);

    // allocations: one committed by hours, one requested by percentage
    const alloc1 = await db.query(
      `INSERT INTO pmo_allocations (site_id, region_id, person_id, skill_code, mode, hours, start_date, end_date, status, requested_by, decided_by, decided_at)
       VALUES ($1, 6, $2, 'civil', 'hours', 40, '2026-12-14', '2026-12-25', 'committed', $3, $4, now()) RETURNING id`,
      [site.id, person.user.id, requester.user.id, admin.user.id],
    );
    const alloc2 = await db.query(
      `INSERT INTO pmo_allocations (site_id, region_id, person_name, skill_code, mode, pct, start_date, end_date, status, requested_by)
       VALUES ($1, 6, 'Crew B', 'electrical', 'percentages', 50, '2026-12-14', '2026-12-25', 'requested', $2) RETURNING id`,
      [site.id, requester.user.id],
    );

    // demands: one accepted with funding, one scored, one submitted
    const mkDemand = async (status: string, amount: number, score: number | null): Promise<string> => {
      const r = await db.query(
        `INSERT INTO pmo_demands (code, title, site_id, requested_by, requested_amount, status, total_score, scored_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, CASE WHEN $7::numeric IS NULL THEN NULL ELSE now() END) RETURNING id`,
        [`PMO-T-${uniq()}`, `Termination demand ${status}`, site.id, requester.user.id, amount, status, score],
      );
      return r.rows[0].id as string;
    };
    const acceptedId = await mkDemand("scored", 4000, 4.5);
    // accepted through the human door, never by a direct update: the funding
    // guard evaluates the quorum for a signed-in actor, so an actor-less
    // accept is refused by the database (item 6)
    const accepted = await admin.api.call("post", `/pmo/demands/${acceptedId}/accept`,
      { reason: REASON, funding_amount: 3000 }, { "If-Match": '"1"' });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body).toMatchObject({ id: acceptedId, status: "accepted", funding_amount: 3000 });
    await db.query("INSERT INTO pmo_demand_projects (demand_id, project_id, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [acceptedId, projectId, admin.user.id]);
    const scoredId = await mkDemand("scored", 1000, 4.0);
    const submittedId = await mkDemand("submitted", 500, null);

    const committedBefore = Number((await db.query(
      "SELECT coalesce(sum(funding_amount), 0) AS s FROM pmo_demands WHERE status = 'accepted'",
    )).rows[0].s);

    const term = await admin.api.call("post", `/pmo/projects/${projectId}/terminate`, { reason: REASON });
    expect(term.status, JSON.stringify(term.body)).toBe(201);
    expect(term.body).toMatchObject({ project_id: projectId, status: "complete" });
    const steps = term.body.steps as { step: string; status: string; detail: Record<string, unknown> }[];
    expect(steps.map((s) => [s.step, s.status]).sort()).toEqual([
      ["allocations_release", "done"],
      ["demand_close", "done"],
      ["funding_release", "done"],
      ["project_status", "done"],
    ]);
    const detail = (step: string) => steps.find((s) => s.step === step)!.detail;
    expect(detail("funding_release")).toMatchObject({ released: true, sources_closed: 1 });
    const byCurrency = detail("funding_release").by_currency as Record<string, unknown>[];
    expect(byCurrency).toHaveLength(1);
    expect(byCurrency[0]).toMatchObject({ currency: "LYD", sources: 1 });
    expect(Number(byCurrency[0]!.committed)).toBe(5000);
    expect(Number(byCurrency[0]!.disbursed)).toBe(2000);
    expect(Number(byCurrency[0]!.released)).toBe(3000);
    expect(detail("allocations_release")).toMatchObject({ released: true, allocations_released: 2 });
    expect(Number(detail("allocations_release").hours_released)).toBe(40);
    expect(Number(detail("allocations_release").pct_released)).toBe(50);
    expect(detail("demand_close")).toMatchObject({ released: true, demands_closed: 3, accepted_closed: 1 });
    expect(Number(detail("demand_close").funding_released)).toBe(3000);

    // nothing is left reserved, in the database itself
    expect((await db.query("SELECT status FROM projects WHERE id = $1", [projectId])).rows[0].status).toBe("terminated");
    expect((await db.query("SELECT status FROM pmo_funding_sources WHERE id = $1", [sourceId])).rows[0].status).toBe("closed");
    const allocRows = (await db.query(
      "SELECT status, decided_by FROM pmo_allocations WHERE id = ANY($1::uuid[]) ORDER BY created_at",
      [[alloc1.rows[0].id, alloc2.rows[0].id]],
    )).rows as { status: string; decided_by: string }[];
    expect(allocRows.map((r) => r.status)).toEqual(["released", "released"]);
    expect(allocRows.every((r) => r.decided_by === admin.user.id)).toBe(true);
    for (const id of [acceptedId, scoredId, submittedId]) {
      expect(await demandRow(id)).toMatchObject({ status: "withdrawn", funding_amount: null });
    }
    const left = (await db.query(
      `SELECT
         (SELECT count(*)::int FROM pmo_funding_sources WHERE site_id = $1 AND status = 'active') AS funding,
         (SELECT count(*)::int FROM pmo_allocations WHERE site_id = $1 AND status IN ('requested', 'committed')) AS allocations,
         (SELECT count(*)::int FROM pmo_demands WHERE site_id = $1 AND status IN ('submitted', 'scored', 'accepted')) AS demands`,
      [site.id],
    )).rows[0] as { funding: number; allocations: number; demands: number };
    expect(left).toEqual({ funding: 0, allocations: 0, demands: 0 });
    const committedAfter = Number((await db.query(
      "SELECT coalesce(sum(funding_amount), 0) AS s FROM pmo_demands WHERE status = 'accepted'",
    )).rows[0].s);
    expect(committedBefore - committedAfter).toBe(3000);

    // rerun is idempotent: complete stays complete, counts do not double
    const rerun = await admin.api.call("post", `/pmo/terminations/${term.body.id}/rerun`, { reason: REASON });
    expect(rerun.status).toBe(201);
    expect(rerun.body.status).toBe("complete");
    const rerunSteps = rerun.body.steps as { step: string; detail: Record<string, unknown> }[];
    expect(rerunSteps.find((s) => s.step === "demand_close")!.detail).toMatchObject({ demands_closed: 3 });

    // a termination recorded blocked before migration 9972 completes on rerun
    const site2 = await makeSite(db, 6, { prefix: "PMOT" });
    const proj2 = await admin.api.call("post", "/pmo/projects",
      { reason: REASON, code: `PRJ-TERM-${uniq()}`, name_en: "Blocked termination project", status: "draft", portfolio_id: pf.body.id });
    expect(proj2.status, JSON.stringify(proj2.body)).toBe(201);
    expect((await admin.api.call("post", `/pmo/projects/${proj2.body.id}/sites`, { reason: REASON, site_id: site2.id })).status).toBe(201);
    const alloc3 = await db.query(
      `INSERT INTO pmo_allocations (site_id, region_id, person_id, skill_code, mode, hours, start_date, end_date, status, requested_by, decided_by, decided_at)
       VALUES ($1, 6, $2, 'civil', 'hours', 16, '2026-12-14', '2026-12-25', 'committed', $3, $4, now()) RETURNING id`,
      [site2.id, person.user.id, requester.user.id, admin.user.id],
    );
    const blocked = await db.query(
      "INSERT INTO pmo_terminations (project_id, decided_by, reason, status) VALUES ($1, $2, $3, 'blocked') RETURNING id",
      [proj2.body.id, admin.user.id, REASON],
    );
    await db.query(
      `INSERT INTO pmo_termination_steps (termination_id, step, status, dependency, carrier_pr, detail) VALUES
         ($1, 'project_status', 'done', NULL, NULL, '{"released":"project status is terminated"}'::jsonb),
         ($1, 'funding_release', 'blocked', 'funding release needs the finance objects of #3872', 3872, '{"released":false}'::jsonb),
         ($1, 'allocations_release', 'blocked', 'allocations release needs the allocation objects of #3868', 3868, '{"released":false}'::jsonb),
         ($1, 'demand_close', 'blocked', 'demand close needs the demand objects of #3863', 3863, '{"released":false}'::jsonb)`,
      [blocked.rows[0].id],
    );
    await db.query("UPDATE projects SET status = 'terminated' WHERE id = $1", [proj2.body.id]);
    const repaired = await admin.api.call("post", `/pmo/terminations/${blocked.rows[0].id}/rerun`, { reason: REASON });
    expect(repaired.status).toBe(201);
    expect(repaired.body.status).toBe("complete");
    const repairedSteps = repaired.body.steps as { step: string; status: string; detail: Record<string, unknown> }[];
    expect(repairedSteps.every((s) => s.status === "done")).toBe(true);
    expect(repairedSteps.find((s) => s.step === "allocations_release")!.detail)
      .toMatchObject({ released: true, allocations_released: 1 });
    expect((await db.query("SELECT status FROM pmo_allocations WHERE id = $1", [alloc3.rows[0].id])).rows[0].status).toBe("released");
  });
});
