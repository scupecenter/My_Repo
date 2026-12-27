import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor, makeSite, makeTask, plainAdmin } from "./wf-helpers";

/**
 * PMO bundle J-3 (migrations 9680-9686): the baseline and measurement API against a real
 * database. A System Admin drafts from the latest approved version, saves entries under the
 * milestone-order rule, approves with a cut-off date (superseding the previous approved version),
 * saves planned costs, matches actual costs, and reads earned value; a site with no baseline
 * reads 'unavailable' with reasons while its operational progress keeps running; financial
 * periods match by date; approved timesheet weeks feed actual hours and labour cost; one scenario
 * identity links a funding ref and a simulation ref; the rollup takes any number of project ids.
 * Region 9, versions 900000+, period J3TST26Q1, scenario j3tst-scn-a.
 */
const REGION = 9;
let app: NestExpressApplication;
let db: PgClient;
let adminId = "";

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // the suites share one database by region; this suite's region 9 is its own (the seed covers 1 to 7)
  await db.query(`INSERT INTO regions (id, code, name_en) VALUES (9, 'TEST9', 'Test 9') ON CONFLICT (id) DO NOTHING`);
});

afterAll(async () => {
  await db.query(`DELETE FROM pmo_baseline_cost_matches WHERE region_id = 9`);
  await db.query(`DELETE FROM pmo_baseline_costs WHERE region_id = 9`);
  await db.query(`DELETE FROM baseline_entries WHERE region_id = 9`);
  await db.query(`DELETE FROM baseline_versions WHERE version >= 900000`);
  await db.query(`DELETE FROM pmo_scenario_refs WHERE scenario_id IN (SELECT id FROM pmo_scenarios WHERE code LIKE 'j3tst-%')`);
  await db.query(`DELETE FROM pmo_scenarios WHERE code LIKE 'j3tst-%'`);
  await db.query(`DELETE FROM pmo_financial_periods WHERE code LIKE 'J3TST%'`);
  await db.query(`DELETE FROM pmo_person_rates WHERE person_id = $1`, [adminId]);
  await db.query(`DELETE FROM time_entries WHERE region_id = 9`);
  await db.query(`DELETE FROM timesheet_weeks WHERE person_id = $1`, [adminId]);
  await db.query(`DELETE FROM task_instances WHERE region_id = 9`);
  await db.query(`DELETE FROM notifications WHERE region_id = 9`);
  await db.query(`DELETE FROM status_updates WHERE region_id = 9`);
  await db.query(`DELETE FROM watches WHERE region_id = 9`);
  await db.query(`DELETE FROM progress_snapshots WHERE region_id = 9`);
  await db.query(`DELETE FROM site_snapshots WHERE region_id = 9`);
  await db.query(`DELETE FROM task_delay_periods WHERE region_id = 9`);
  await db.query(`DELETE FROM site_drafts WHERE region_id = 9`);
  await db.query(`DELETE FROM daily_plan_rows WHERE region_id = 9`);
  await db.query(`DELETE FROM daily_plans WHERE region_id = 9`);
  await db.query(`DELETE FROM doc_sequences WHERE region_id = 9`);
  await db.query(`DELETE FROM sla_rules WHERE region_id = 9`);
  await db.query(`DELETE FROM warehouse_region_vendors WHERE region_id = 9`);
  await db.query(`DELETE FROM saved_view_region_targets WHERE region_id = 9`);
  await db.query(`DELETE FROM task_cover_decisions WHERE region_id = 9`);
  await db.query(`DELETE FROM delegation_regions WHERE region_id = 9`);
  await db.query(`DELETE FROM role_default_regions WHERE region_id = 9`);
  // assignments that granted region 9 go whole (an assignment may not end with zero regions); the region rows cascade
  await db.query(`DELETE FROM user_role_assignments WHERE id IN (SELECT assignment_id FROM user_role_assignment_regions WHERE region_id = 9)`);
  await db.query(`DELETE FROM region_aliases WHERE region_id = 9`);
  await db.query(`DELETE FROM sites WHERE region_id = 9`);
  await db.query(`DELETE FROM regions WHERE id = 9`);
  await db.end();
  await app.close();
});

describe("pmo baseline and measurement", () => {
  it("drafts, approves with a cut-off, matches costs, reads EVM, feeds actuals, links scenarios, rolls up", async () => {
    const s1 = await makeSite(db, REGION);
    const s2 = await makeSite(db, REGION);
    const v0 = 900000 + Math.floor(Math.random() * 100000);
    const bv0 = (await db.query(`INSERT INTO baseline_versions (version, label, status, approved_at) VALUES ($1, 'j3 seed approved', 'approved', now()) RETURNING id`, [v0])).rows[0].id;
    await db.query(`INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date) VALUES ($1, $2, $3, 'MS1', '2026-01-10')`, [bv0, s1.id, REGION]);
    const taskCode = (await db.query(`SELECT td.code FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 WHERE td.counts_toward_milestone ORDER BY td.code LIMIT 1`)).rows[0].code as string;
    const taskId = await makeTask(db, s1, taskCode, "approved");

    const admin = await plainAdmin(app, db);
    adminId = admin.user.id;
    const reader = await actor(app, db, { level: "view", grants: G("sites", "view"), regions: [REGION], modules: null });
    const outsider = await actor(app, db, { level: "view", grants: G("sites", "view"), regions: [1], modules: null });

    // a reader cannot write; a draft needs a label and a reason
    expect((await reader.api.call("post", "/pmo-baseline/versions/draft", { label: "x", reason: "j3 test draft" })).status).toBe(403);
    expect((await admin.api.call("post", "/pmo-baseline/versions/draft", { label: "   ", reason: "j3 test draft" })).status).toBe(422);
    const draft = await admin.api.call("post", "/pmo-baseline/versions/draft", { label: "J3 draft one", reason: "j3 test draft", seed: "latest_approved" });
    expect(draft.status).toBe(201);
    expect(draft.body.status).toBe("draft");
    const draftId = draft.body.id as string;

    // the milestone-order rule: MS2 before MS1 is refused, MS2 after MS1 is saved
    await admin.api.call("post", `/pmo-baseline/versions/${draftId}/entries`, { site_id: s1.id, milestone_code: "MS1", baseline_date: "2026-01-10", reason: "j3 test entry" });
    expect((await admin.api.call("post", `/pmo-baseline/versions/${draftId}/entries`, { site_id: s1.id, milestone_code: "MS2", baseline_date: "2026-01-05", reason: "j3 test entry" })).status).toBe(422);
    const saved = await admin.api.call("post", `/pmo-baseline/versions/${draftId}/entries`, { site_id: s1.id, milestone_code: "MS2", baseline_date: "2026-02-01", reason: "j3 test entry" });
    expect(saved.status).toBe(200);
    expect(saved.body.entries.some((e: { milestone_code: string; baseline_date: string }) => e.milestone_code === "MS2" && e.baseline_date === "2026-02-01")).toBe(true);

    // approve needs a cut-off date while the setting is on; approval supersedes the seed version
    expect((await admin.api.call("post", `/pmo-baseline/versions/${draftId}/approve`, { reason: "j3 test approve" })).status).toBe(422);
    const approved = await admin.api.call("post", `/pmo-baseline/versions/${draftId}/approve`, { reason: "j3 test approve", cut_off_date: "2026-03-01" });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("approved");
    expect(approved.body.cut_off_date).toBe("2026-03-01");
    const old = await db.query(`SELECT status FROM baseline_versions WHERE id = $1`, [bv0]);
    expect(old.rows[0].status).toBe("superseded");

    // planned costs live on drafts only (412 precondition_failed on an approved version);
    // the match needs the approved version and its cut-off
    expect((await admin.api.call("post", `/pmo-baseline/versions/${draftId}/costs`, { site_id: s1.id, currency: "LYD", planned_cost: 100000, reason: "j3 test cost" })).status).toBe(412);
    const draft2 = await admin.api.call("post", "/pmo-baseline/versions/draft", { label: "J3 draft two", reason: "j3 test draft", seed: "latest_approved" });
    expect(draft2.status).toBe(201);
    const draft2Id = draft2.body.id as string;
    const cost = await admin.api.call("post", `/pmo-baseline/versions/${draft2Id}/costs`, { site_id: s1.id, currency: "LYD", planned_cost: 100000, reason: "j3 test cost" });
    expect(cost.status).toBe(200);
    expect(cost.body.costs.some((c: { site_id: string; planned_cost: number }) => c.site_id === s1.id && Number(c.planned_cost) === 100000)).toBe(true);
    const approved2 = await admin.api.call("post", `/pmo-baseline/versions/${draft2Id}/approve`, { reason: "j3 test approve", cut_off_date: "2026-03-01" });
    expect(approved2.status).toBe(200);
    const matched = await admin.api.call("post", `/pmo-baseline/versions/${draft2Id}/match-costs`, { reason: "j3 test match" });
    expect(matched.status).toBe(200);
    expect(matched.body.matched).toBeGreaterThanOrEqual(1);

    // earned value is valid for the matched site: progress 100, earned = planned, actual 0
    const evm = (await admin.api.call("get", `/pmo-baseline/evm/${s1.id}`)).body;
    expect(evm.status).toBe("valid");
    expect(Number(evm.planned)).toBe(100000);
    expect(Number(evm.earned)).toBe(100000);
    expect(Number(evm.actual)).toBe(0);
    expect(Number(evm.progress_pct)).toBe(100);
    expect(Number(evm.spi)).toBe(1);
    expect((await reader.api.call("get", `/pmo-baseline/evm/${s1.id}`)).status).toBe(200);
    expect((await outsider.api.call("get", `/pmo-baseline/evm/${s1.id}`)).status).toBe(404);

    // a site with no baseline is 'unavailable' with reasons, and its progress is null, not zero
    const evm2 = (await admin.api.call("get", `/pmo-baseline/evm/${s2.id}`)).body;
    expect(evm2.status).toBe("unavailable");
    expect(evm2.reasons).toContain("no_approved_baseline");
    expect(evm2.earned).toBeNull();
    expect(evm2.actual).toBeNull();
    const prog2 = (await admin.api.call("get", `/pmo-baseline/progress/${s2.id}`)).body;
    expect(prog2.total).toBe(0);
    expect(prog2.progress_pct).toBeNull();

    // financial periods: create, overlap refused, match by date, and the re-match links the period
    const period = await admin.api.call("post", "/pmo-baseline/periods", { code: "J3TST26Q1", label: "J3 test quarter", start_date: "2026-01-01", end_date: "2026-03-31", currency: "LYD", reason: "j3 test period" });
    expect(period.status).toBe(201);
    const periodId = period.body.id as string;
    expect((await admin.api.call("post", "/pmo-baseline/periods", { code: "J3TST26Q2", label: "overlap", start_date: "2026-03-01", end_date: "2026-06-30", currency: "LYD", reason: "j3 test period" })).status).toBe(422);
    const found = (await admin.api.call("get", "/pmo-baseline/periods/match?date=2026-03-01&currency=LYD")).body;
    expect(found.period.code).toBe("J3TST26Q1");
    const missing = (await admin.api.call("get", "/pmo-baseline/periods/match?date=2027-01-01&currency=LYD")).body;
    expect(missing.period).toBeNull();
    await admin.api.call("post", `/pmo-baseline/versions/${draft2Id}/match-costs`, { reason: "j3 test rematch" });
    const matchRow = await db.query(`SELECT period_id FROM pmo_baseline_cost_matches WHERE version_id = $1 AND site_id = $2`, [draft2Id, s1.id]);
    expect(matchRow.rows[0].period_id).toBe(periodId);

    // actuals: an approved week feeds 2 hours; without a rate the cost is unknown, with a rate it is 100
    const weekStart = (await db.query(`SELECT public.time_week_of('2026-02-10'::date, (public.time_cfg() ->> 'week_start'))::text AS d`)).rows[0].d as string;
    await db.query(`INSERT INTO time_entries (person_id, task_id, region_id, day, minutes, billable) VALUES ($1, $2, $3, '2026-02-10', 120, true)`, [admin.user.id, taskId, REGION]);
    await db.query(`INSERT INTO timesheet_weeks (person_id, week_start, state, decided_by) VALUES ($1, $2, 'approved', $1)`, [admin.user.id, weekStart]);
    const actuals0 = (await admin.api.call("get", `/pmo-baseline/actuals/${s1.id}`)).body;
    expect(Number(actuals0.hours_total)).toBe(2);
    expect(actuals0.cost_available).toBe(false);
    expect(Number(actuals0.hours_without_rate)).toBe(2);
    const rate = await admin.api.call("post", "/pmo-baseline/person-rates", { person_id: admin.user.id, hourly_rate: 50, currency: "LYD", reason: "j3 test rate" });
    expect(rate.status).toBe(200);
    const actuals1 = (await admin.api.call("get", `/pmo-baseline/actuals/${s1.id}`)).body;
    expect(actuals1.cost_available).toBe(true);
    expect(actuals1.labour_by_currency.some((l: { currency: string; hours: number; cost: number }) => l.currency === "LYD" && Number(l.hours) === 2 && Number(l.cost) === 100)).toBe(true);
    await admin.api.call("post", `/pmo-baseline/versions/${draft2Id}/match-costs`, { reason: "j3 test rematch labour" });
    const evm3 = (await admin.api.call("get", `/pmo-baseline/evm/${s1.id}`)).body;
    expect(Number(evm3.actual)).toBe(100);
    expect(Number(evm3.cpi)).toBe(1000);
    expect(Number(evm3.eac)).toBe(100);

    // one scenario identity links a funding ref and a simulation ref; archived is terminal
    const scn = await admin.api.call("post", "/pmo-baseline/scenarios", { code: "j3tst-scn-a", kind: "combined", label: "J3 test scenario", reason: "j3 test scenario" });
    expect(scn.status).toBe(201);
    const scnId = scn.body.id as string;
    expect((await admin.api.call("post", `/pmo-baseline/scenarios/${scnId}/status`, { status: "archived", reason: "j3 test status" })).status).toBe(412); // precondition_failed: draft activates before archiving
    const linked = await admin.api.call("post", `/pmo-baseline/scenarios/${scnId}/links`, { source_kind: "funding", source_id: "fund-1", reason: "j3 test link" });
    expect(linked.status).toBe(200);
    const linked2 = await admin.api.call("post", `/pmo-baseline/scenarios/${scnId}/links`, { source_kind: "simulation", source_id: "sim-1", reason: "j3 test link" });
    expect(linked2.status).toBe(200);
    expect(linked2.body.refs).toHaveLength(2);
    expect((await admin.api.call("post", `/pmo-baseline/scenarios/${scnId}/status`, { status: "active", reason: "j3 test status" })).status).toBe(200);
    expect((await admin.api.call("post", `/pmo-baseline/scenarios/${scnId}/status`, { status: "archived", reason: "j3 test status" })).status).toBe(200);
    expect((await admin.api.call("post", `/pmo-baseline/scenarios/${scnId}/links`, { source_kind: "funding", source_id: "fund-2", reason: "j3 test link" })).status).toBe(412); // precondition_failed: archived takes no links

    // the rollup takes any number of project ids, and the unscoped rollup carries the versions
    const { randomUUID } = await import("node:crypto");
    const rollup = (await admin.api.call("post", "/pmo-baseline/rollup", { project_ids: [randomUUID(), randomUUID(), randomUUID()] })).body;
    expect(rollup.projects).toHaveLength(3);
    expect(rollup.totals.projects).toBe(3);
    expect(rollup.j1_pending).toBe(false); // J-1 project object has landed on main (public.projects exists)
    const rollupAll = (await admin.api.call("post", "/pmo-baseline/rollup", { project_ids: null })).body;
    const unscoped = rollupAll.projects.find((p: { project_id: string | null }) => p.project_id === null);
    expect(unscoped.sites).toBeGreaterThanOrEqual(1);
    expect(unscoped.evm_valid).toBeGreaterThanOrEqual(1);

    // the approval is audited
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'baseline_version' AND entity_id = $1 ORDER BY id`, [draft2Id]);
    expect(audit.rows.map((r: { action: string }) => r.action)).toContain("baseline_version_approve");
  });
});
