import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { actor, makeSite, plainAdmin, type Actor, type Site } from "./wf-helpers";

/**
 * PMO path and automation (contract 0.15.9670, migrations 9670-9678): acceptance case A (exactly one
 * project per demand, with the queue-then-drain path while the projects table is not merged yet),
 * acceptance case B (a gate decision reaches its owner through notify_emit with dedup, a kill is
 * recorded and escalated and only completed by hand), the minimum-score threshold, dedup and intake
 * capacity, the automation registry, the six ticks with the allocation-to-settlement link, governance
 * routing by PMO type with the named portfolio board, maturity measurement, the PMO approval areas
 * with funding quorum, the pmo.path settings document and the path metrics. The database checks the
 * rules again.
 *
 * The projects table is J-1's and is not merged yet, so this file creates a stub with J-1's exact
 * 9643 DDL when the table is absent, and drops it in afterAll only when this run created it. The
 * stub must be removed from this test once J-1 merges (merge-order item, see the bundle spec).
 *
 * Consumer seams: pmo_contracts (#3867) and pmo_allocations (#3868) are their
 * carriers' tables. While they are absent the contract/allocation ticks journal
 * a skipped reason and the settlement link stays dormant; the sections below
 * assert that seam, and assert the full behaviour when the tables exist.
 */
let app: NestExpressApplication;
let db: PgClient;
let hadProjects = false;
let stubCreated = false;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  hadProjects = (await db.query("SELECT to_regclass('public.projects') AS r")).rows[0].r !== null;
});
afterAll(async () => {
  if (stubCreated) await db.query("DROP TABLE IF EXISTS public.projects");
  await db.end();
  await app.close();
});

const codesOf = (body: { errors?: { code: string; path?: string }[] }): string[] =>
  (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

const REASON = "pmo path test";
/** One entry holder and a site in an existing region: this file needs no register matrix team. */
interface Team { entry: Actor; site: Site }
const team = async (): Promise<Team> => {
  const entry = await actor(app, db, { level: "entry", grants: [["grid_power", "view"], ["grid_power", "create"], ["grid_power", "edit"]], regions: [5], modules: null });
  const site = await makeSite(db, 5, { prefix: "REG" });
  return { entry, site };
};

const today = new Date().toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const mkDemand = async (o: {
  code: string;
  title: string;
  siteId: string;
  requestedBy: string;
  amount: number;
  score: number | null;
}): Promise<string> => {
  const r = await db.query(
    `INSERT INTO pmo_demands (code, title, site_id, requested_by, requested_amount, status, total_score, scored_at)
     VALUES ($1, $2, $3, $4, $5, 'scored', $6, now()) RETURNING id`,
    [o.code, o.title, o.siteId, o.requestedBy, o.amount, o.score],
  );
  return r.rows[0].id as string;
};

const mkDecision = async (o: {
  gate: string;
  subjectKind?: string;
  subjectId: string;
  decision: string;
  decidedBy: string;
  evidence: string;
  round?: number;
}): Promise<string> => {
  const r = await db.query(
    `INSERT INTO pmo_stage_gate_decisions (gate_key, subject_kind, subject_id, round, decision, decided_by, note, evidence)
     VALUES ($1, $7, $2, $8, $3, $4, $5, $6::jsonb) RETURNING id`,
    [o.gate, o.subjectId, o.decision, o.decidedBy, `J2 ${o.decision} decision`, o.evidence, o.subjectKind ?? "site", o.round ?? 1],
  );
  return r.rows[0].id as string;
};

describe("pmo path and automation (contract 0.15.9670)", () => {
  it("acceptance case A: one project per demand, queued without the projects table and drained with the stub", async () => {
    const admin = await plainAdmin(app, db);
    const a: Team = await team();

    // the intake capacity pre-check and the dedup pre-check, before anything is accepted
    const cap = await admin.api.call("get", `/pmo/intake-capacity?site_id=${a.site.id}&amount=10000`);
    expect(cap.status).toBe(200);
    expect(cap.body).toMatchObject({ ok: true, site_exists: true, max_open_per_site: 5 });
    const dedupEmpty = await admin.api.call(
      "get",
      `/pmo/demands/dedupe-check?site_id=${a.site.id}&title=${encodeURIComponent("J2 demand one")}&requested_by=${a.entry.user.id}`,
    );
    expect(dedupEmpty.status).toBe(200);
    expect(dedupEmpty.body.duplicate).toBe(false);

    const d1 = await mkDemand({
      code: "J2-D1",
      title: "J2 demand one",
      siteId: a.site.id,
      requestedBy: a.entry.user.id,
      amount: 10000,
      score: 3.5,
    });
    const dedup = await admin.api.call(
      "get",
      `/pmo/demands/dedupe-check?site_id=${a.site.id}&title=${encodeURIComponent("J2 demand one")}&requested_by=${a.entry.user.id}`,
    );
    expect(dedup.status).toBe(200);
    expect(dedup.body).toMatchObject({ duplicate: true, demand_id: d1, code: "J2-D1", status: "scored" });

    // only a System Admin may accept; If-Match is required; a stale version is refused
    expect((await a.entry.api.call("post", `/pmo/demands/${d1}/accept`, { reason: REASON, funding_amount: 5000 }, { "If-Match": '"1"' })).status).toBe(403);
    expect((await admin.api.call("post", `/pmo/demands/${d1}/accept`, { reason: REASON, funding_amount: 5000 })).status).toBe(428);
    expect((await admin.api.call("post", `/pmo/demands/${d1}/accept`, { reason: REASON, funding_amount: 5000 }, { "If-Match": '"99"' })).status).toBe(412);

    if (!hadProjects) {
      // the projects table is not merged yet: the accept queues the demand, it creates nothing
      const accepted = await admin.api.call("post", `/pmo/demands/${d1}/accept`, { reason: REASON, funding_amount: 5000 }, { "If-Match": '"1"' });
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({ id: d1, status: "accepted", project_queued: true, funding_amount: 5000 });
      expect(accepted.body.project_id).toBeNull();
      const queued = await admin.api.call("get", `/pmo/demands/${d1}/project`);
      expect(queued.status).toBe(200);
      expect(queued.body).toMatchObject({ demand_id: d1, project_id: null, project_queued: true });
      const drainedBefore = await admin.api.call("post", "/pmo/demands/project-drain");
      expect(drainedBefore.status).toBe(200);
      expect(drainedBefore.body).toMatchObject({ drained: 0, reason: "projects_not_merged" });

      // the stub is J-1's exact 9643 projects table, and only the table (no RLS, no links)
      await db.query(`CREATE TABLE IF NOT EXISTS public.projects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 3 AND 30),
        name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
        name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
        status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'on_hold', 'terminated', 'complete')),
        created_by uuid REFERENCES public.users (id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
      )`);
      stubCreated = true;

      const drained = await admin.api.call("post", "/pmo/demands/project-drain");
      expect(drained.status).toBe(200);
      expect(drained.body).toMatchObject({ drained: 1, still_queued: 0 });
      const linked = await admin.api.call("get", `/pmo/demands/${d1}/project`);
      expect(linked.status).toBe(200);
      expect(linked.body.project_queued).toBe(false);
      expect(linked.body.project_id).toBeTruthy();
      expect((linked.body.project as { code: string }).code.startsWith("PMO-P-")).toBe(true);
      const count = await db.query("SELECT count(*)::int AS n FROM pmo_demand_projects WHERE demand_id = $1", [d1]);
      expect(count.rows[0].n).toBe(1);
    } else {
      const accepted = await admin.api.call("post", `/pmo/demands/${d1}/accept`, { reason: REASON, funding_amount: 5000 }, { "If-Match": '"1"' });
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({ id: d1, status: "accepted", project_queued: false });
      expect(accepted.body.project_id).toBeTruthy();
    }

    // a second accept is refused: the once-only guard is the state, the row lock and If-Match
    expect((await admin.api.call("post", `/pmo/demands/${d1}/accept`, { reason: REASON, funding_amount: 100 }, { "If-Match": '"2"' })).status).toBe(409);

    // the minimum-score threshold: 2.50 is below the 3.00 default and is refused with the path
    const low = await mkDemand({
      code: "J2-DLOW",
      title: "J2 demand low score",
      siteId: a.site.id,
      requestedBy: a.entry.user.id,
      amount: 1000,
      score: 2.5,
    });
    const lowAccept = await admin.api.call("post", `/pmo/demands/${low}/accept`, { reason: REASON, funding_amount: 500 }, { "If-Match": '"1"' });
    expect(lowAccept.status).toBe(422);
    expect(codesOf(lowAccept.body)).toContain("/total_score:below_minimum");

    // the requester may not decide an own demand
    const own = await mkDemand({
      code: "J2-DOWN",
      title: "J2 demand own",
      siteId: a.site.id,
      requestedBy: admin.user.id,
      amount: 1000,
      score: 4.0,
    });
    expect((await admin.api.call("post", `/pmo/demands/${own}/accept`, { reason: REASON, funding_amount: 500 }, { "If-Match": '"1"' })).status).toBe(409);
  });

  it("acceptance case A continued: an accept creates exactly one project when the table exists", async () => {
    const admin = await plainAdmin(app, db);
    const a: Team = await team();
    const d2 = await mkDemand({
      code: "J2-D2",
      title: "J2 demand two",
      siteId: a.site.id,
      requestedBy: a.entry.user.id,
      amount: 8000,
      score: 4.0,
    });
    const accepted = await admin.api.call("post", `/pmo/demands/${d2}/accept`, { reason: REASON, funding_amount: 8000 }, { "If-Match": '"1"' });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({ id: d2, status: "accepted", project_queued: false });
    expect(accepted.body.project_id).toBeTruthy();
    const count = await db.query("SELECT count(*)::int AS n FROM pmo_demand_projects WHERE demand_id = $1", [d2]);
    expect(count.rows[0].n).toBe(1);
    const projects = await db.query("SELECT count(*)::int AS n FROM projects WHERE id = $1", [accepted.body.project_id]);
    expect(projects.rows[0].n).toBe(1);
    expect((await admin.api.call("post", `/pmo/demands/${d2}/accept`, { reason: REASON, funding_amount: 100 }, { "If-Match": '"2"' })).status).toBe(409);
  });

  it("acceptance case B: a gate decision reaches its owner, dedupes, and a kill is recorded not executed", async () => {
    const admin = await plainAdmin(app, db);
    const a: Team = await team();

    const go = await mkDecision({ gate: "plan", subjectId: a.site.id, decision: "go", decidedBy: admin.user.id, evidence: '{"reviewed": true}' });
    const goRead = await admin.api.call("get", `/pmo/gate-decisions/${go}`);
    expect(goRead.status).toBe(200);
    expect(goRead.body).toMatchObject({ id: go, decision: "go" });
    expect((goRead.body.deliveries as { execution_state: string }[]).map((d) => d.execution_state)).toEqual(["delivered"]);
    const notified = await admin.api.call("post", `/pmo/gate-decisions/${go}/notify`);
    expect(notified.status).toBe(200);
    expect(notified.body).toMatchObject({ decision_id: go, notified: 0, already_delivered: 1, execution: "delivered" });
    const notifiedAgain = await admin.api.call("post", `/pmo/gate-decisions/${go}/notify`);
    expect(notifiedAgain.status).toBe(200);
    expect(notifiedAgain.body).toMatchObject({ notified: 0, already_delivered: 1 });
    const deliveries = await admin.api.call("get", `/pmo/gate-decisions/${go}/deliveries`);
    expect(deliveries.status).toBe(200);
    expect((deliveries.body as unknown[]).length).toBe(1); // contract PmoGateDeliveries is an array

    // a kill is recorded and escalated; the decision alone executes nothing live
    const kill = await mkDecision({ gate: "execution", subjectId: a.site.id, decision: "kill", decidedBy: admin.user.id, evidence: "{}" });
    const killRead = await admin.api.call("get", `/pmo/gate-decisions/${kill}`);
    expect(killRead.status).toBe(200);
    expect(killRead.body.execution).toMatchObject({ state: "pending_manual", requested_action: "kill" });
    expect([...new Set((killRead.body.deliveries as { kind: string }[]).map((d) => d.kind))].sort()).toEqual(
      ["pmo_gate_decision", "pmo_gate_kill_escalation"],
    );
    expect((killRead.body.deliveries as { execution_state: string }[]).every((d) => d.execution_state === "recorded_not_executed")).toBe(true);
    const siteBefore = (await db.query("SELECT overall_status::text AS s FROM sites WHERE id = $1", [a.site.id])).rows[0].s;
    expect(siteBefore).not.toBe("cancelled");
    expect((await a.entry.api.call("post", `/pmo/gate-decisions/${kill}/execution-complete`, { reason: REASON })).status).toBe(403);
    expect((await db.query("SELECT overall_status::text AS s FROM sites WHERE id = $1", [a.site.id])).rows[0].s).toBe(siteBefore);
    // the manual explicit confirmation is the human gate AND applies the live state
    const completed = await admin.api.call("post", `/pmo/gate-decisions/${kill}/execution-complete`, { reason: REASON });
    expect(completed.status).toBe(200);
    expect(completed.body).toMatchObject({
      decision_id: kill, state: "executed", requested_action: "kill",
      applied: true, live_status_before: siteBefore, live_status_after: "cancelled",
    });
    expect((await db.query("SELECT overall_status::text AS s FROM sites WHERE id = $1", [a.site.id])).rows[0].s).toBe("cancelled");
    expect((await admin.api.call("post", `/pmo/gate-decisions/${kill}/execution-complete`, { reason: REASON })).status).toBe(404);

    // a project hold applies the same way, and only on confirmation
    const proj = await db.query(
      "INSERT INTO projects (code, name_en, status) VALUES ('J2-HOLD', 'Gate hold project', 'draft') RETURNING id",
    );
    const hold = await mkDecision({ gate: "execution", subjectKind: "project", subjectId: proj.rows[0].id, decision: "hold", decidedBy: admin.user.id, evidence: "{}" });
    expect((await db.query("SELECT status FROM projects WHERE id = $1", [proj.rows[0].id])).rows[0].status).toBe("draft");
    const holdDone = await admin.api.call("post", `/pmo/gate-decisions/${hold}/execution-complete`, { reason: REASON });
    expect(holdDone.status).toBe(200);
    expect(holdDone.body).toMatchObject({ applied: true, live_status_before: "draft", live_status_after: "on_hold" });
    expect((await db.query("SELECT status FROM projects WHERE id = $1", [proj.rows[0].id])).rows[0].status).toBe("on_hold");
  });

  it("registers PMO automation flows, enables one, and emits each event exactly once", async () => {
    const admin = await plainAdmin(app, db);
    const a: Team = await team();
    const d2 = await mkDemand({
      code: "J2-D3",
      title: "J2 demand three",
      siteId: a.site.id,
      requestedBy: a.entry.user.id,
      amount: 1000,
      score: 4.0,
    });

    const kinds = await admin.api.call("get", "/pmo/automation/kinds");
    expect(kinds.status).toBe(200);
    expect((kinds.body as { kind: string }[]).map((k) => k.kind).sort()).toEqual(["demand_accepted", "gate_decided", "rollout_plan_applied", "rollout_plan_approved"]);

    const flowBody = {
      reason: REASON,
      kind: "demand_accepted",
      code: "pmo-demand-accepted-j2",
      name_en: "J2 demand accepted",
      name_ar: "قبول طلب",
      actions: [
        {
          type: "notify",
          audience: { type: "explicit" },
          title_en: "Demand accepted: {{demand}}",
          title_ar: "قُبل الطلب: {{demand}}",
          body_en: "The demand was accepted.",
          body_ar: "قُبل الطلب.",
        },
      ],
    };
    expect((await a.entry.api.call("post", "/pmo/automation/flows", flowBody)).status).toBe(403);
    const registered = await admin.api.call("post", "/pmo/automation/flows", flowBody);
    expect(registered.status).toBe(201);
    expect(registered.body).toMatchObject({ code: "pmo-demand-accepted-j2", kind: "demand_accepted", enabled: false, version: 1 });
    expect((await admin.api.call("post", "/pmo/automation/flows", flowBody)).status).toBe(409);
    const badKind = await admin.api.call("post", "/pmo/automation/flows", { ...flowBody, kind: "weekly_status_missing", code: "pmo-bad-kind" });
    expect(badKind.status).toBe(422);

    const flowId = registered.body.id as string;
    const enabled = await admin.api.call("post", `/pmo/automation/flows/${flowId}/enable`, { reason: REASON, enabled: true });
    expect(enabled.status).toBe(200);
    expect(enabled.body).toMatchObject({ id: flowId, enabled: true });

    const emitted = await admin.api.call("post", "/pmo/automation/emit", {
      kind: "demand_accepted",
      subject: { demand_id: d2, recipient_ids: [admin.user.id] },
    });
    expect(emitted.status).toBe(200);
    expect(emitted.body).toMatchObject({ kind: "demand_accepted", flows: 1, fired: 1, notified: 1, errors: [] });
    const emittedAgain = await admin.api.call("post", "/pmo/automation/emit", {
      kind: "demand_accepted",
      subject: { demand_id: d2, recipient_ids: [admin.user.id] },
    });
    expect(emittedAgain.status).toBe(200);
    expect(emittedAgain.body).toMatchObject({ fired: 0, notified: 0 });
    // One automation channel per event: the fire claim is the canonical
    // occurrence identity the orchestration intake (automation_emit_event)
    // uses ('event:' || occurrence_key), so the same demand_accepted event
    // emitted through either door claims this one row and fires once.
    const claim = await db.query(
      "SELECT period_key, target FROM automation_flow_fires WHERE rule_id = $1",
      [flowId],
    );
    expect(claim.rows).toEqual([{ period_key: `event:demand-accepted:${d2}`, target: d2 }]);

    const flows = await admin.api.call("get", "/pmo/automation/flows");
    expect(flows.status).toBe(200);
    expect((flows.body.flows as { code: string; enabled: boolean }[]).find((f) => f.code === "pmo-demand-accepted-j2")).toMatchObject({ enabled: true });
  });

  it("runs the ticks dormant, settles an allocation through the settlement link, and reconciles", async () => {
    const admin = await plainAdmin(app, db);
    const a: Team = await team();

    const ticks = await admin.api.call("get", "/pmo/ticks");
    expect(ticks.status).toBe(200);
    expect((ticks.body.ticks as { code: string; enabled: boolean }[]).map((t) => t.code).sort()).toEqual(
      ["allocation_expiry", "benefit_review_due", "contract_expiry", "control_tower_scan", "delegation_expiry", "finance_overrun", "gate_due", "portfolio_review", "risk_snapshot", "telecom_metrics"],
    );
    expect((ticks.body.ticks as { enabled: boolean }[]).every((t) => t.enabled === false)).toBe(true);
    expect((await a.entry.api.call("post", "/pmo/ticks/run-all")).status).toBe(403);
    const noneRun = await admin.api.call("post", "/pmo/ticks/run-all");
    expect(noneRun.status).toBe(200);
    expect(noneRun.body).toMatchObject({ ran: 0, done: 0, skipped: 0, errors: 0 });
    const disabledRun = await admin.api.call("post", "/pmo/ticks/risk_snapshot/run");
    expect(disabledRun.status).toBe(200);
    expect(disabledRun.body).toMatchObject({ tick: "risk_snapshot", status: "skipped", reason: "tick_disabled" });

    // the contract tick notifies about an expiring contract and never auto-terminates while OFF
    const hasContracts = (await db.query("SELECT to_regclass('public.pmo_contracts') AS r")).rows[0].r !== null;
    if (!hasContracts) {
      await admin.api.call("post", "/pmo/ticks/contract_expiry/enable", { reason: REASON, enabled: true });
      const seamRun = await admin.api.call("post", "/pmo/ticks/contract_expiry/run");
      expect(seamRun.status).toBe(200);
      expect(seamRun.body).toMatchObject({ tick: "contract_expiry", status: "skipped" });
      expect((seamRun.body.result as { reason: string }).reason).toBe("contracts_not_merged");
    } else {
    await db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en, state, end_date) VALUES ('J2-C1', 'J2 contract', 'active', $1::date)`,
      [inDays(5)],
    );
    await admin.api.call("post", "/pmo/ticks/contract_expiry/enable", { reason: REASON, enabled: true });
    const contractRun = await admin.api.call("post", "/pmo/ticks/contract_expiry/run");
    const contract = await db.query("SELECT state FROM pmo_contracts WHERE contract_ref = 'J2-C1'");
    await db.query("DELETE FROM pmo_contracts WHERE contract_ref = 'J2-C1'"); // never pollute contract-lifecycle counts
    expect(contractRun.status).toBe(200);
    expect(contractRun.body, JSON.stringify(contractRun.body)).toMatchObject({ tick: "contract_expiry", status: "done" });
    expect((contractRun.body.result as { notified: number; terminated: number }).notified).toBeGreaterThan(0);
    expect((contractRun.body.result as { terminated: number }).terminated).toBe(0);
    expect(contract.rows[0].state).toBe("active");
    }

    // the gate-due tick flags a due date inside the threshold as at risk
    const due = await admin.api.call("post", "/pmo/gate-due", {
      reason: REASON,
      gate_key: "plan",
      subject_kind: "site",
      subject_id: a.site.id,
      due_date: inDays(3),
    });
    expect(due.status).toBe(201);
    await admin.api.call("post", "/pmo/ticks/gate_due/enable", { reason: REASON, enabled: true });
    const gateRun = await admin.api.call("post", "/pmo/ticks/gate_due/run");
    expect(gateRun.status).toBe(200);
    expect((gateRun.body.result as { at_risk: number }).at_risk).toBe(1);
    const dues = await admin.api.call("get", "/pmo/gate-due");
    expect(dues.status).toBe(200);
    expect((dues.body.dues as { computed_status: string }[]).map((d) => d.computed_status)).toContain("at_risk");

    // the settlement link: a commit creates one pending settlement; a release voids it
    const hasAllocations = (await db.query("SELECT to_regclass('public.pmo_allocations') AS r")).rows[0].r !== null;
    if (!hasAllocations) {
      const seamSettlements = await admin.api.call("get", "/pmo/settlements");
      expect(seamSettlements.status).toBe(200);
      expect(Array.isArray(seamSettlements.body.settlements)).toBe(true);
      await admin.api.call("post", "/pmo/ticks/allocation_expiry/enable", { reason: REASON, enabled: true });
      const seamAllocRun = await admin.api.call("post", "/pmo/ticks/allocation_expiry/run");
      expect(seamAllocRun.status).toBe(200);
      expect(seamAllocRun.body).toMatchObject({ tick: "allocation_expiry", status: "skipped" });
      expect((seamAllocRun.body.result as { reason: string }).reason).toBe("allocations_not_merged");
    } else {
    const alloc = await db.query(
      `INSERT INTO pmo_allocations (site_id, region_id, person_name, skill_code, mode, hours, start_date, end_date, status, requested_by)
       VALUES ($1, 8, 'J2 PM', 'pm', 'hours', 10, $2::date, $3::date, 'requested', $4) RETURNING id`,
      [a.site.id, today, inDays(30), admin.user.id],
    );
    const allocId = alloc.rows[0].id as string;
    await db.query("UPDATE pmo_allocations SET status = 'committed' WHERE id = $1", [allocId]);
    const settlements = await admin.api.call("get", "/pmo/settlements");
    expect(settlements.status).toBe(200);
    const pending = (settlements.body.settlements as { id: string; allocation_id: string; status: string }[]).find((s) => s.allocation_id === allocId);
    expect(pending).toMatchObject({ status: "pending" });
    const settled = await admin.api.call("post", `/pmo/settlements/${pending!.id as string}/settle`, { reason: REASON, amount: 100, currency: "LYD" });
    expect(settled.status).toBe(200);
    expect(settled.body).toMatchObject({ status: "settled", amount: 100, currency: "LYD" });
    expect((await admin.api.call("post", `/pmo/settlements/${pending!.id as string}/settle`, { reason: REASON, amount: 100, currency: "LYD" })).status).toBe(422);
    const alloc2 = await db.query(
      `INSERT INTO pmo_allocations (site_id, region_id, person_name, skill_code, mode, hours, start_date, end_date, status, requested_by)
       VALUES ($1, 8, 'J2 PM', 'pm', 'hours', 10, $2::date, $3::date, 'requested', $4) RETURNING id`,
      [a.site.id, today, inDays(30), admin.user.id],
    );
    const alloc2Id = alloc2.rows[0].id as string;
    await db.query("UPDATE pmo_allocations SET status = 'committed' WHERE id = $1", [alloc2Id]);
    await db.query("UPDATE pmo_allocations SET status = 'released' WHERE id = $1", [alloc2Id]);
    const settlements2 = await admin.api.call("get", "/pmo/settlements");
    expect((settlements2.body.settlements as { allocation_id: string; status: string }[]).find((s) => s.allocation_id === alloc2Id)).toMatchObject({
      status: "voided",
    });
    }

    // the finance tick reconciles the ledger and reports the overrun rule unchecked
    await db.query(
      `INSERT INTO pmo_ledger_entries (source, entry_ref, entry_date, amount, currency, created_by)
       VALUES ('manual', 'J2-L1', $1::date, 50, 'LYD', $2)`,
      [today, admin.user.id],
    );
    await admin.api.call("post", "/pmo/ticks/finance_overrun/enable", { reason: REASON, enabled: true });
    const financeRun = await admin.api.call("post", "/pmo/ticks/finance_overrun/run");
    expect(financeRun.status).toBe(200);
    expect((financeRun.body.result as { entries: number; matched: number; unmatched: number; overrun_checked: boolean }).entries).toBeGreaterThanOrEqual(1);
    expect((financeRun.body.result as { matched: number }).matched).toBe(0);
    expect((financeRun.body.result as { overrun_checked: boolean }).overrun_checked).toBe(false);
    const recRuns = await admin.api.call("get", "/pmo/reconciliation-runs");
    expect(recRuns.status).toBe(200);
    expect((recRuns.body.runs as unknown[]).length).toBeGreaterThanOrEqual(1);

    // the risk tick journals its missing source instead of failing while #3869 is
    // unmerged; once pmo_risk_exposure_now exists it captures real snapshots and
    // reports done. The benefit tick runs through the 9678 seam over the benefits
    // register (no due benefit here, so due = 0)
    await admin.api.call("post", "/pmo/ticks/risk_snapshot/enable", { reason: REASON, enabled: true });
    const riskRun = await admin.api.call("post", "/pmo/ticks/risk_snapshot/run");
    expect(riskRun.status, JSON.stringify(riskRun.body)).toBe(200);
    const hasRiskSource =
      (await db.query("SELECT to_regprocedure('public.pmo_risk_exposure_now(uuid,uuid,integer[],integer)') AS r")).rows[0].r !== null;
    if (!hasRiskSource) {
      expect(riskRun.body).toMatchObject({ tick: "risk_snapshot", status: "skipped" });
      expect((riskRun.body.result as { reason: string }).reason).toBe("risk_source_not_merged");
    } else {
      expect(riskRun.body).toMatchObject({ tick: "risk_snapshot", status: "done" });
      expect((riskRun.body.result as { snapshots: number }).snapshots).toBeGreaterThanOrEqual(1);
      const tickSnapshots = await db.query(
        `SELECT count(*)::int AS n FROM pmo_risk_exposure_snapshots
          WHERE scope = 'portfolio' AND region_ids IS NULL AND captured_by = $1`,
        [admin.user.id],
      );
      expect(tickSnapshots.rows[0].n).toBeGreaterThanOrEqual(1);
    }
    await admin.api.call("post", "/pmo/ticks/benefit_review_due/enable", { reason: REASON, enabled: true });
    const benefitRun = await admin.api.call("post", "/pmo/ticks/benefit_review_due/run");
    expect(benefitRun.status).toBe(200);
    expect(benefitRun.body).toMatchObject({ tick: "benefit_review_due", status: "done" });
    expect((benefitRun.body.result as { due: number }).due).toBe(0);

    // the whole-portfolio review cycle: overdue escalation, opening inside the
    // notice window without duplication, and a recorded decision log entry
    const overdue = await db.query(
      `INSERT INTO pmo_portfolio_reviews (portfolio_id, cycle_key, period_start, period_end, due_date, scope)
       VALUES (NULL, 'test:overdue', $1::date, $2::date, $2::date, '{"benefits":{"basis":"live","due":1}}'::jsonb)
       RETURNING id`,
      [inDays(-30), inDays(-10)],
    );
    const overdueId = overdue.rows[0].id as string;
    await admin.api.call("post", "/pmo/ticks/portfolio_review/enable", { reason: REASON, enabled: true });
    const reviewRun = await admin.api.call("post", "/pmo/ticks/portfolio_review/run");
    expect(reviewRun.status, JSON.stringify(reviewRun.body)).toBe(200);
    expect(reviewRun.body).toMatchObject({ tick: "portfolio_review", status: "done" });
    expect((reviewRun.body.result as { escalated: number }).escalated).toBeGreaterThanOrEqual(1);
    const decided = await admin.api.call("post", `/pmo/portfolio-reviews/${overdueId}/decide`, {
      outcome: "approved_with_conditions",
      rationale: "Whole portfolio reviewed: benefits, gates, finance and demands.",
      conditions: "Re-check the late gate next cycle.",
    });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body).toMatchObject({ status: "decided", outcome: "approved_with_conditions" });
    expect((await admin.api.call("post", `/pmo/portfolio-reviews/${overdueId}/decide`, {
      outcome: "approved", rationale: "Deciding twice must be refused.",
    })).status).toBe(422);
    const reviews = await admin.api.call("get", "/pmo/portfolio-reviews");
    expect(reviews.status).toBe(200);
    expect((reviews.body.reviews as { id: string; status: string; rationale: string | null }[])
      .find((r) => r.id === overdueId)).toMatchObject({ status: "decided" });
    const audit = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'pmo_portfolio_review_decide' AND entity_id = $1",
      [overdueId],
    );
    expect(audit.rows[0].n).toBe(1);
    // opening: a 7-day cadence with a wide notice window opens this period once
    const before = await db.query("SELECT value FROM settings WHERE key = 'pmo.path'");
    await db.query(
      `UPDATE settings SET value = jsonb_set(value, '{ticks,portfolio_review}',
         '{"cadence_days":7,"notice_days":90,"escalation_days":7,"notify_board":true,
           "include_benefits":true,"include_gates":true,"include_finance":true,"include_demands":true}'::jsonb)
       WHERE key = 'pmo.path'`,
    );
    try {
      const openRun = await admin.api.call("post", "/pmo/ticks/portfolio_review/run");
      expect((openRun.body.result as { opened: number }).opened).toBeGreaterThanOrEqual(1);
      const againRun = await admin.api.call("post", "/pmo/ticks/portfolio_review/run");
      expect((againRun.body.result as { opened: number }).opened).toBe(0);
      const opened = await db.query(
        "SELECT scope FROM pmo_portfolio_reviews WHERE cycle_key LIKE '%:7' ORDER BY created_at DESC LIMIT 1",
      );
      expect(opened.rows[0].scope).toMatchObject({ benefits: { basis: expect.any(String) }, gates: { basis: "live" } });
    } finally {
      await db.query("UPDATE settings SET value = $1::jsonb WHERE key = 'pmo.path'",
        [JSON.stringify(before.rows[0].value)]);
      await admin.api.call("post", "/pmo/ticks/portfolio_review/enable", { reason: REASON, enabled: false });
    }
  });

  it("routes by PMO type, seats a named board, and measures maturity from observed state", async () => {
    const admin = await plainAdmin(app, db);
    const a: Team = await team();
    const d2 = await mkDemand({
      code: "J2-D4",
      title: "J2 demand four",
      siteId: a.site.id,
      requestedBy: a.entry.user.id,
      amount: 1000,
      score: 4.0,
    });
    await admin.api.call("post", `/pmo/demands/${d2}/accept`, { reason: REASON, funding_amount: 1000 }, { "If-Match": '"1"' });

    const types = await admin.api.call("get", "/pmo/governance/types");
    expect(types.status).toBe(200);
    expect(types.body.current).toBe("controlling");
    expect((types.body.types as { type: string }[]).map((t) => t.type).sort()).toEqual(["controlling", "directive", "strategic", "supportive"]);
    const byType = Object.fromEntries((types.body.types as { type: string; decision_rights: string }[]).map((t) => [t.type, t.decision_rights]));
    expect(byType.supportive).toBe("project");
    expect(byType.controlling).toBe("pmo");
    expect(byType.directive).toBe("pmo");
    expect(byType.strategic).toBe("portfolio_board");

    // controlling with no portfolio: the PMO members are empty, so the route falls back to the System Admins and says so
    const route = await admin.api.call("get", `/pmo/governance/route?subject_kind=demand&subject_id=${d2}&area=pmo_demand`);
    expect(route.status).toBe(200);
    expect(route.body).toMatchObject({ type: "controlling", decider_kind: "pmo_members", fallback_used: true, quorum_area: "pmo_demand" });
    expect((route.body.deciders as string[]).includes(admin.user.id)).toBe(true);

    // the named board: seat, move the seat, remove — never a duplicate member
    const pf = await admin.api.call("post", "/pmo/portfolios", { reason: REASON, code: `P-J2-${randomUUID().slice(0, 8)}`, name_en: "J2 board portfolio" });
    expect(pf.status).toBe(201);
    const portfolioId = pf.body.id as string;
    const seated = await admin.api.call("post", `/pmo/portfolios/${portfolioId}/board`, { reason: REASON, user_id: a.entry.user.id, seat: "chair" });
    expect(seated.status).toBe(201);
    expect(seated.body).toMatchObject({ portfolio_id: portfolioId, user_id: a.entry.user.id, seat: "chair" });
    const board = await admin.api.call("get", `/pmo/portfolios/${portfolioId}/board`);
    expect(board.status).toBe(200);
    expect((board.body.members as { seat: string }[]).map((m) => m.seat)).toEqual(["chair"]);
    const moved = await admin.api.call("post", `/pmo/portfolios/${portfolioId}/board`, { reason: REASON, user_id: a.entry.user.id, seat: "member" });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ seat: "member" });
    const board2 = await admin.api.call("get", `/pmo/portfolios/${portfolioId}/board`);
    expect((board2.body.members as unknown[]).length).toBe(1);
    const removed = await admin.api.call("post", `/pmo/portfolios/${portfolioId}/board/remove`, { reason: REASON, user_id: a.entry.user.id });
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ removed: true });
    const board3 = await admin.api.call("get", `/pmo/portfolios/${portfolioId}/board`);
    expect((board3.body.members as unknown[]).length).toBe(0);

    // maturity: decisions exist for this site, none with evidence on every gate, no assessment yet
    const go = await mkDecision({ gate: "plan", subjectId: a.site.id, decision: "go", decidedBy: admin.user.id, evidence: '{"reviewed": true}' });
    expect(go).toBeTruthy();
    const measured = await admin.api.call("get", `/pmo/maturity?scope=site&site_id=${a.site.id}`);
    expect(measured.status).toBe(200);
    expect(measured.body).toMatchObject({ scope: "site", level: 2, target: 3, meets_target: false });
    expect((measured.body.decisions as number)).toBeGreaterThanOrEqual(1);
    expect((measured.body.gates_with_evidence as number)).toBe(1);
    const assessed = await admin.api.call("post", "/pmo/maturity/assess", {
      reason: REASON,
      subject_kind: "site",
      subject_id: a.site.id,
      level: 2,
      note: "J2 assessment",
    });
    expect(assessed.status).toBe(201);
    const measured2 = await admin.api.call("get", `/pmo/maturity?scope=site&site_id=${a.site.id}`);
    expect(measured2.body).toMatchObject({ level: 4, assessments: 1 });
    const assessed5 = await admin.api.call("post", "/pmo/maturity/assess", {
      reason: REASON,
      subject_kind: "site",
      subject_id: a.site.id,
      level: 5,
      note: "J2 assessment five",
      evidence: { benefit_review_id: randomUUID() },
    });
    expect(assessed5.status).toBe(201);
    const measured3 = await admin.api.call("get", `/pmo/maturity?scope=site&site_id=${a.site.id}`);
    expect(measured3.body).toMatchObject({ level: 5, benefit_review_attested: true, meets_target: true });
    expect((await admin.api.call("post", "/pmo/maturity/assess", { reason: REASON, subject_kind: "site", subject_id: a.site.id, level: 6, note: "bad" })).status).toBe(422);
  });

  it("lists the PMO approval areas, checks funding quorum, and writes the pmo.path settings with metrics", async () => {
    const admin = await plainAdmin(app, db);
    const a: Team = await team();
    const d2 = await mkDemand({
      code: "J2-D5",
      title: "J2 demand five",
      siteId: a.site.id,
      requestedBy: a.entry.user.id,
      amount: 1000,
      score: 4.0,
    });
    await admin.api.call("post", `/pmo/demands/${d2}/accept`, { reason: REASON, funding_amount: 1000 }, { "If-Match": '"1"' });

    const areas = await admin.api.call("get", "/pmo/approval-areas");
    expect(areas.status).toBe(200);
    const hasApprovalEngine = (await db.query("SELECT to_regprocedure('public.approval_areas()') AS r")).rows[0].r !== null;
    if (hasApprovalEngine) {
      expect((areas.body.areas as unknown[]).length).toBeGreaterThanOrEqual(20);
    } else {
      // the approval engine carrier (#4026) is not merged: the PMO areas answer alone
      expect(areas.body.engine).toBe("unavailable_until_4026");
      expect(areas.body.areas).toEqual([]);
    }
    expect((areas.body.pmo_areas as { key: string }[]).map((x) => x.key).sort()).toEqual(["allocation", "change_control", "contract_amendment", "funding", "pmo_stage_gate"]);

    const quorum = await admin.api.call("get", `/pmo/demands/${d2}/funding-quorum`);
    expect(quorum.status).toBe(200);
    expect(quorum.body).toMatchObject({ demand_id: d2, may_fund: true, state: "no_policy" });
    const deciders = await admin.api.call("get", `/pmo/demands/${d2}/funding-deciders`);
    expect(deciders.status).toBe(200);
    expect((deciders.body.deciders as unknown[]).length).toBeGreaterThan(0);

    const settings = await admin.api.call("get", "/settings/pmo-path");
    expect(settings.status).toBe(200);
    expect(settings.body.version).toBe(1);
    expect(settings.body.demand).toMatchObject({ intake_max_open_per_site: 5, auto_create: true, dedup_window_days: 90 });
    expect(settings.body.gates).toMatchObject({ late_threshold_days: 7, kill_requires_manual_execution: true });
    expect(settings.body.ticks.contract).toMatchObject({ notice_days: 30, auto_terminate_expired: false });
    expect(settings.body.ticks.portfolio_review).toMatchObject(
      { cadence_days: 90, notice_days: 14, escalation_days: 7, notify_board: true,
        include_benefits: true, include_gates: true, include_finance: true, include_demands: true });
    expect((await a.entry.api.call("put", "/settings/pmo-path", { reason: REASON }, { "If-Match": '"1"' })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/pmo-path", { reason: REASON })).status).toBe(428);
    expect((await admin.api.call("put", "/settings/pmo-path", { reason: REASON }, { "If-Match": '"99"' })).status).toBe(412);
    const saved = await admin.api.call(
      "put",
      "/settings/pmo-path",
      { reason: REASON, gates: { late_threshold_days: 5 } },
      { "If-Match": '"1"' },
    );
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(2);
    expect(saved.body.settings.gates).toMatchObject({ late_threshold_days: 5, due_default_days: 14 });
    expect(saved.body.settings.demand).toMatchObject({ intake_max_open_per_site: 5 });
    const badThreshold = await admin.api.call(
      "put",
      "/settings/pmo-path",
      { reason: REASON, demand: { min_total_score: 4 } },
      { "If-Match": '"2"' },
    );
    expect(badThreshold.status).toBe(422);

    await mkDecision({ gate: "plan", subjectId: a.site.id, decision: "go", decidedBy: admin.user.id, evidence: '{"reviewed": true}' });
    await mkDecision({ gate: "plan", subjectId: a.site.id, decision: "go", decidedBy: admin.user.id, evidence: '{"reviewed": true}', round: 2 });
    const metrics = await admin.api.call("get", "/pmo/path/metrics");
    expect(metrics.status).toBe(200);
    expect((metrics.body.demands_total as number)).toBeGreaterThanOrEqual(5);
    expect((metrics.body.projects_from_demands as number)).toBeGreaterThanOrEqual(2);
    expect((metrics.body.gate_decisions_total as number)).toBeGreaterThanOrEqual(2);
    expect((metrics.body.automation_flows as number)).toBeGreaterThanOrEqual(1);
    const hasAllocations2 = (await db.query("SELECT to_regclass('public.pmo_allocations') AS r")).rows[0].r !== null;
    if (hasAllocations2) {
      expect((metrics.body.settlements_by_status as { settled?: number }).settled).toBeGreaterThanOrEqual(1);
    } else {
      expect(metrics.body.settlements_by_status).toBeTypeOf("object");
    }
  });

  it("never names the requester or a scorer as decider, in any PMO type (9973 late binding)", async () => {
    // 12226 sorts before 9612/9643/9674 lexicographically, so its no-self-approval
    // route was overwritten by 9674 and its backstop triggers were never created;
    // 9973 re-applies section 03 after them. Requester and scorer are both System
    // Admins here, so only the exclusion keeps them out of the decider set.
    const requester = await plainAdmin(app, db);
    const scorer = await plainAdmin(app, db);
    const independent = await plainAdmin(app, db);
    const a: Team = await team();
    const demandId = await mkDemand({
      code: `J2-NSA-${randomUUID().slice(0, 8)}`,
      title: "J2 no self approval demand",
      siteId: a.site.id,
      requestedBy: requester.user.id,
      amount: 1000,
      score: 4.0,
    });
    await db.query(
      "INSERT INTO pmo_demand_scores (demand_id, criterion_code, weight, score, scored_by) VALUES ($1, 'impact', 100, 4, $2)",
      [demandId, scorer.user.id],
    );

    // the viewer level exists and is never a decider level
    const pf = await independent.api.call("post", "/pmo/portfolios", { reason: REASON, code: `P-NSA-${randomUUID().slice(0, 8)}`, name_en: "J2 viewer portfolio" });
    expect(pf.status).toBe(201);
    await db.query(
      "INSERT INTO pmo_portfolio_members (portfolio_id, user_id, level, created_by) VALUES ($1, $2, 'viewer', $3)",
      [pf.body.id, a.entry.user.id, independent.user.id],
    );

    // pmo.type is shared with the suites that write it: serialize on their lock
    await db.query("SELECT pg_advisory_lock(386501)");
    try {
      const kinds: Record<string, string> = {
        supportive: "subject_owner",
        controlling: "pmo_members",
        directive: "pmo_office",
        strategic: "portfolio_board",
      };
      for (const [type, kind] of Object.entries(kinds)) {
        await db.query(
          "INSERT INTO public.settings (key, value, updated_at) VALUES ('pmo.type', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
          [JSON.stringify(type)],
        );
        const route = await independent.api.call("get", `/pmo/governance/route?subject_kind=demand&subject_id=${demandId}&area=pmo_demand`);
        expect(route.status).toBe(200);
        expect(route.body).toMatchObject({ type, decider_kind: kind, self_approval_blocked: true, viewer_can_decide: false });
        const deciders = route.body.deciders as string[];
        expect(deciders).not.toContain(requester.user.id);
        expect(deciders).not.toContain(scorer.user.id);
        expect(deciders).not.toContain(a.entry.user.id);
        expect(deciders).toContain(independent.user.id);
        expect(route.body.excluded_deciders as string[]).toEqual(
          expect.arrayContaining([requester.user.id, scorer.user.id]),
        );
      }
    } finally {
      await db.query("INSERT INTO public.settings (key, value, updated_at) VALUES ('pmo.type', '\"controlling\"'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()");
      await db.query("SELECT pg_advisory_unlock(386501)");
    }

    // the backstops bind direct writes too, not only the doors
    await expect(db.query(
      "UPDATE pmo_demands SET status = 'rejected', decided_by = $2, decided_at = now(), decision_reason = 'self decision' WHERE id = $1",
      [demandId, requester.user.id],
    )).rejects.toThrow(/own demand|invalid_transition/);
    await expect(db.query(
      "UPDATE pmo_demands SET status = 'rejected', decided_by = $2, decided_at = now(), decision_reason = 'scorer decision' WHERE id = $1",
      [demandId, scorer.user.id],
    )).rejects.toThrow(/scored a demand|invalid_transition/);
    await expect(db.query(
      "INSERT INTO pmo_demand_scores (demand_id, criterion_code, weight, score, scored_by) VALUES ($1, 'risk', 100, 3, $2)",
      [demandId, requester.user.id],
    )).rejects.toThrow(/own demand|invalid_transition/);
    const after = await db.query("SELECT status, decided_by FROM pmo_demands WHERE id = $1", [demandId]);
    expect(after.rows[0]).toMatchObject({ status: "scored", decided_by: null });
  });
});
