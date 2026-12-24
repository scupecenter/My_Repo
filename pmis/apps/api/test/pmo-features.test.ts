import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { approveFlex, createRec, team } from "./reg-helpers";
import { actor, makeSite, plainAdmin } from "./wf-helpers";

/**
 * PMO missing features (contract 0.15.9690, migrations 9690-9699, H-01..H-16): programmes over several
 * projects, cross-project dependencies with propagation, change control with Kill/Hold enforcement,
 * portfolio Monte Carlo (seeded, deterministic), portfolio optimization under a budget cap, capacity
 * heatmaps and forecast, AI-assisted planning (delay forecast, cost unavailable, next actions, assistant),
 * stakeholders and communications, audit packages with seals, roadmap scenarios, lessons with mandatory
 * capture, benefits rollup, comments on PMO records, controlled documents, executive portal.
 *
 * J-1 is merged, so the test builds one real portfolio with three real projects and the dependency
 * record says so: programme and dependency links resolve against them, Kill enforcement terminates
 * the project, and the benefits rollup reads the merged #3864 benefits register. The database
 * checks the rules again.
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

const REASON = "pmo features test";

describe("pmo features (contract 0.15.9690)", () => {
  it("programmes, dependencies, change control, monte carlo, optimization, capacity, ai, stakeholders, audit, roadmap, lessons, benefits, comments, documents and portal", async () => {
    const admin = await plainAdmin(app, db);
    const grants: [string, string][] = [["grid_power", "view"], ["grid_power", "create"], ["grid_power", "edit"]];
    const a = { entry: await actor(app, db, { level: "entry", grants, regions: [7], modules: null }) };
    const outsider = { entry: await actor(app, db, { level: "entry", grants, regions: [7], modules: null }) };
    // one real J-1 portfolio with three real projects (any project count works; three here)
    const pf = await admin.api.call("post", "/pmo/portfolios", { reason: REASON, code: "PF-J4", name_en: "Features portfolio", name_ar: "محفظة المزايا" });
    expect(pf.status, JSON.stringify(pf.body)).toBe(201);
    const portfolioId = pf.body.id as string;
    const mkProject = async (code: string, name: string) => {
      // Activation contract (12085): a project is created as a draft, always;
      // activation is a separate decision, so the fixture activates through
      // the same flag the activation door sets.
      const r = await admin.api.call("post", "/pmo/projects", { reason: REASON, code, name_en: name, status: "draft", portfolio_id: portfolioId });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      await db.query(`SELECT set_config('app.project_activation', '1', false)`);
      await db.query(`UPDATE projects SET status = 'active', is_active = true WHERE id = $1`, [r.body.id]);
      await db.query(`SELECT set_config('app.project_activation', '', false)`);
      return r.body.id as string;
    };
    const projectA = await mkProject("PRJ-J4-A", "Features project A");
    const projectB = await mkProject("PRJ-J4-B", "Features project B");
    const projectC = await mkProject("PRJ-J4-C", "Features project C");

    // the settings document starts at version 0 with every behaviour gate OFF
    const settings = await admin.api.call("get", "/settings/pmo-features");
    expect(settings.status, JSON.stringify(settings.body)).toBe(200);
    expect(settings.body.version).toBe(0);
    expect(settings.body.monte_carlo.iterations).toBe(2000);
    expect(settings.body.change_control.enforcement_enabled).toBe(false);
    expect(settings.body.lessons.auto_suggest_enabled).toBe(true);
    expect(settings.body.programmes).toMatchObject({ enabled: false, rollup_enabled: false,
      require_sponsor_on_active: false, require_benefits_owner_on_close: false });

    // only admin.settings edit may write; If-Match is required; a stale version is refused
    expect((await a.entry.api.call("put", "/settings/pmo-features", { reason: REASON }, { "If-Match": '"0"' })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/pmo-features", { reason: REASON })).status).toBe(428);
    expect((await admin.api.call("put", "/settings/pmo-features", { reason: REASON }, { "If-Match": '"999"' })).status).toBe(412);
    const saved = await admin.api.call("put", "/settings/pmo-features", {
      reason: REASON,
      programmes: { rollup_enabled: true },
      dependencies: { board_enabled: true },
      change_control: { enforcement_enabled: true },
      monte_carlo: { enabled: true },
      optimization: { enabled: true },
      capacity: { heatmap_enabled: true },
      ai: { forecast_enabled: true, assistant_enabled: true },
      audit: { packages_enabled: true },
      roadmap: { enabled: true },
      lessons: { mandatory_at_closure: true },
      benefits: { rollup_enabled: true },
      comments: { enabled: true },
      documents: { controlled_enabled: true },
      portal: { enabled: true },
    }, { "If-Match": '"0"' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.version).toBe(1);
    expect(saved.body.monte_carlo.enabled).toBe(true);

    // the dependency record: J-1, typed links and retention present; what-if still absent
    const refs = await admin.api.call("get", "/pmo-features/refs");
    expect(refs.status, JSON.stringify(refs.body)).toBe(200);
    const byKey = Object.fromEntries((refs.body.dependencies as { key: string; present: boolean }[]).map((d) => [d.key, d.present]));
    expect(byKey.j1_projects).toBe(true);
    expect(byKey.dep_links_3722).toBe(true);
    expect(byKey.retention_2928).toBe(true);
    expect(byKey.what_if_1933).toBe(false);

    // H-01 programmes: one programme, three projects, no fixed limit; a project sits in one programme
    const prog = await admin.api.call("post", "/pmo-features/programmes", {
      reason: REASON, portfolio_id: portfolioId, code: "PG-J4", name_en: "Features programme", name_ar: "برنامج المزايا",
      sponsor_id: admin.user.id, benefits_owner_id: admin.user.id,
      description_en: "Explicit programme entity", description_ar: "كيان برنامج صريح",
      planned_start: "2027-01-01", planned_end: "2027-12-31", budget_amount: 250000, budget_currency: "LYD",
    });
    expect(prog.status, JSON.stringify(prog.body)).toBe(201);
    expect(prog.body).toMatchObject({ sponsor_id: admin.user.id, benefits_owner_id: admin.user.id,
      planned_start: "2027-01-01", planned_end: "2027-12-31", budget_currency: "LYD" });
    expect(Number(prog.body.budget_amount)).toBe(250000);
    // planned end before start is refused
    expect((await admin.api.call("post", "/pmo-features/programmes", {
      reason: REASON, portfolio_id: portfolioId, code: "PG-J4-BAD", name_en: "Bad dates",
      planned_start: "2027-12-31", planned_end: "2027-01-01",
    })).status).toBe(422);
    const programmeId = prog.body.id as string;
    expect(prog.body.row_version).toBe(1);
    expect(prog.body.portfolio_basis).toBe("resolved");
    for (const p of [projectA, projectB, projectC]) {
      expect((await admin.api.call("post", `/pmo-features/programmes/${programmeId}/projects`, { reason: REASON, project_id: p })).status).toBe(200);
    }
    const prog2 = await admin.api.call("post", "/pmo-features/programmes", {
      reason: REASON, portfolio_id: portfolioId, code: "PG-J4-B", name_en: "Second programme",
    });
    expect(prog2.status, JSON.stringify(prog2.body)).toBe(201);
    expect((await admin.api.call("post", `/pmo-features/programmes/${prog2.body.id}/projects`, { reason: REASON, project_id: projectA })).status).toBe(409);
    const rollup = await admin.api.call("get", `/pmo-features/programmes/${programmeId}/rollup`);
    expect(rollup.status, JSON.stringify(rollup.body)).toBe(200);
    expect(rollup.body.project_count).toBe(3);
    expect(rollup.body.site_count).toBe(0);
    expect(rollup.body.site_basis).toBe("sites");
    expect(rollup.body.benefits.basis).toBe("unavailable_until_j1");

    // H-03 dependencies: typed links, no self link, no active duplicate, board, propagation, closure
    expect((await admin.api.call("post", "/pmo-features/dependencies", {
      reason: REASON, source_project_id: projectA, target_project_id: projectA, link_type: "FS", lag_days: 0,
    })).status).toBe(422);
    const dep = await admin.api.call("post", "/pmo-features/dependencies", {
      reason: REASON, source_project_id: projectA, target_project_id: projectB, link_type: "FS", lag_days: 5,
    });
    expect(dep.status, JSON.stringify(dep.body)).toBe(201);
    const depId = dep.body.id as string;
    expect((await admin.api.call("post", "/pmo-features/dependencies", {
      reason: REASON, source_project_id: projectA, target_project_id: projectB, link_type: "FS", lag_days: 1,
    })).status).toBe(409);
    await admin.api.call("post", "/pmo-features/dependencies", {
      reason: REASON, source_project_id: projectB, target_project_id: projectC, link_type: "SS", lag_days: 0,
    });
    const board = await admin.api.call("get", `/pmo-features/dependencies/board?portfolio=${portfolioId}`);
    expect(board.status, JSON.stringify(board.body)).toBe(200);
    expect(board.body.total).toBe(2);
    expect(board.body.board_basis).toBe("resolved");
    const prop = await admin.api.call("post", `/pmo-features/dependencies/${depId}/propagate`, { reason: REASON });
    expect(prop.status, JSON.stringify(prop.body)).toBe(200);
    expect(prop.body.impacted).toBe(2);
    const closure = await admin.api.call("get", `/pmo-features/dependencies/${depId}/closure`);
    expect(closure.status, JSON.stringify(closure.body)).toBe(200);
    expect(closure.body.total).toBe(2);
    expect(closure.body.graph.cycle).toBe(null);
    expect(closure.body.graph.critical_path).toEqual([projectA, projectB, projectC]);
    // P0-4: a link closing a cycle is refused by the one graph engine, path named.
    const cyclic = await admin.api.call("post", "/pmo-features/dependencies", {
      reason: REASON, source_project_id: projectC, target_project_id: projectA, link_type: "FS", lag_days: 0,
    });
    expect(cyclic.status, JSON.stringify(cyclic.body)).toBe(422);
    expect(JSON.stringify(cyclic.body)).toContain("cycle");

    // H-07 change control: board, change, decision, enforcement (kill terminates the project), change log
    const ccb = await admin.api.call("post", "/pmo-features/change-boards", {
      reason: REASON, portfolio_id: portfolioId, code: "CCB-J4", name_en: "Features board",
    });
    expect(ccb.status, JSON.stringify(ccb.body)).toBe(201);
    const boardId = ccb.body.id as string;
    expect((await admin.api.call("post", `/pmo-features/change-boards/${boardId}/members`, {
      reason: REASON, user_id: a.entry.user.id, role: "chair",
    })).status).toBe(200);
    const change = await admin.api.call("post", "/pmo-features/changes", {
      reason: REASON, board_id: boardId, portfolio_id: portfolioId, project_id: projectA,
      title: "Hold the late project", kind: "schedule", description: "The project is late; hold it at the gate.",
      impact_jsonb: [{ project_id: projectB, effect: "delay" }],
    });
    expect(change.status, JSON.stringify(change.body)).toBe(201);
    expect(change.body.code).toBe("PCC-0001");
    const changeId = change.body.id as string;
    const undecided = await admin.api.call("post", "/pmo-features/changes", {
      reason: REASON, board_id: boardId, portfolio_id: portfolioId, project_id: projectB,
      title: "Undecided change", kind: "scope", description: "No decision yet.",
    });
    expect(undecided.status, JSON.stringify(undecided.body)).toBe(201);
    expect((await admin.api.call("post", "/pmo-features/changes/enforce", {
      reason: REASON, project_id: projectB, gate_code: "G3", decision: "hold", change_id: undecided.body.id,
    })).status).toBe(422);
    const decided = await admin.api.call("post", `/pmo-features/changes/${changeId}/decide`, { reason: REASON, decision: "kill" });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body.status).toBe("rejected");
    const enforced = await admin.api.call("post", "/pmo-features/changes/enforce", {
      reason: REASON, project_id: projectA, gate_code: "G3", decision: "kill", change_id: changeId,
    });
    expect(enforced.status, JSON.stringify(enforced.body)).toBe(200);
    expect(enforced.body.enforced).toBe(true);
    expect(enforced.body.basis).toBe("enforced");
    expect(enforced.body.project_status).toBe("terminated");
    const log = await admin.api.call("get", `/pmo-features/change-log?portfolio=${portfolioId}`);
    expect(log.status, JSON.stringify(log.body)).toBe(200);
    expect((log.body.log as { action: string }[]).map((l) => l.action)).toEqual(expect.arrayContaining(["decided", "enforced"]));

    // H-04 Monte Carlo: seeded, deterministic, P50 <= P80 <= P95, finish date present
    const mcBody = {
      reason: REASON, portfolio_id: portfolioId, iterations: 100, confidence_pct: 80, seed: 7,
      inputs: [
        { project_id: projectA, optimistic_days: 10, likely_days: 20, pessimistic_days: 40, cost_low: 100, cost_likely: 200, cost_high: 400, correlation_group: "g1" },
        { project_id: projectB, optimistic_days: 5, likely_days: 10, pessimistic_days: 15, cost_low: 50, cost_likely: 100, cost_high: 150, correlation_group: "g2", actuals_jsonb: { progress_pct: 0.5, elapsed_days: 5 } },
      ],
    };
    const mc1 = await admin.api.call("post", "/pmo-features/monte-carlo/runs", mcBody);
    expect(mc1.status, JSON.stringify(mc1.body)).toBe(200);
    const mc2 = await admin.api.call("post", "/pmo-features/monte-carlo/runs", mcBody);
    expect(mc2.status, JSON.stringify(mc2.body)).toBe(200);
    expect(mc2.body.results.p50_finish_days).toBe(mc1.body.results.p50_finish_days);
    expect(mc2.body.results.p80_finish_days).toBe(mc1.body.results.p80_finish_days);
    expect(mc2.body.results.p95_finish_days).toBe(mc1.body.results.p95_finish_days);
    expect(mc1.body.results.p50_finish_days).toBeLessThanOrEqual(mc1.body.results.p80_finish_days);
    expect(mc1.body.results.p80_finish_days).toBeLessThanOrEqual(mc1.body.results.p95_finish_days);
    expect(mc1.body.results.finish_date_p80).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // H-05 optimization: the chosen funding never exceeds the cap
    const scen = await admin.api.call("post", "/pmo-features/scenarios", {
      reason: REASON, portfolio_id: portfolioId, name_en: "Tight budget",
      what_if_scenario_id: randomUUID(),
    });
    expect(scen.status, JSON.stringify(scen.body)).toBe(201);
    const scenId = scen.body.id as string;
    expect(scen.body.what_if_basis).toBe("unresolved_until_1933");
    for (const [p, amount, value] of [[projectA, 100, 80], [projectB, 200, 90], [projectC, 300, 70]] as const) {
      expect((await admin.api.call("post", `/pmo-features/scenarios/${scenId}/projects`, {
        reason: REASON, project_id: p, funded: true, funding_amount: amount, value_score: value,
      })).status).toBe(200);
    }
    const opt = await admin.api.call("post", `/pmo-features/scenarios/${scenId}/optimize`, {
      reason: REASON, method: "efficient_frontier", budget_cap: 300,
    });
    expect(opt.status, JSON.stringify(opt.body)).toBe(200);
    expect(opt.body.chosen_funding).toBeLessThanOrEqual(300);
    expect(opt.body.result_jsonb.frontier.length).toBeGreaterThan(0);
    expect(opt.body.result_jsonb.chosen).toContain(projectA);

    // H-06 capacity: allocations are owned by the allocation engine (#3868), so this door refuses
    // writes; the heatmap and forecast read the committed allocations from there
    const monday = "2026-12-07";
    expect((await admin.api.call("post", "/pmo-features/capacity/allocations", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, user_id: a.entry.user.id, week_start: monday, hours: 30,
    })).status).toBe(422);
    const heat = await admin.api.call("post", "/pmo-features/capacity/heatmap/compute", {
      reason: REASON, portfolio_id: portfolioId, ref_date: monday,
    });
    expect(heat.status, JSON.stringify(heat.body)).toBe(200);
    expect(heat.body.basis).toBe("capacity_plan_0666");
    expect(Array.isArray(heat.body.bucket_jsonb.buckets)).toBe(true);
    const fc = await admin.api.call("post", "/pmo-features/capacity/forecast", {
      reason: REASON, portfolio_id: portfolioId, horizon_weeks: 4,
    });
    expect(fc.status, JSON.stringify(fc.body)).toBe(200);
    expect(["allocations_3868", "no_allocations"]).toContain(fc.body.basis);
    expect(fc.body.forecast_jsonb.weeks).toHaveLength(fc.body.basis === "allocations_3868" ? 4 : 0);

    // H-09 AI: delay from progress, cost unavailable, next actions, assistant linked to nothing yet
    const delay = await admin.api.call("post", "/pmo-features/ai/forecasts/compute", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, forecast_kind: "delay",
      horizon_date: "2027-01-31", planned_duration_days: 20, elapsed_days: 10, progress_pct: 50,
    });
    expect(delay.status, JSON.stringify(delay.body)).toBe(200);
    expect(delay.body.predicted_value).toBe(0);
    expect(delay.body.basis).toBe("progress_extrapolation");
    const cost = await admin.api.call("post", "/pmo-features/ai/forecasts/compute", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, forecast_kind: "cost", horizon_date: "2027-01-31",
    });
    expect(cost.status, JSON.stringify(cost.body)).toBe(200);
    expect(cost.body.predicted_value).toBe(null);
    expect(cost.body.basis).toBe("unavailable_until_3872");
    const noprogress = await admin.api.call("post", "/pmo-features/ai/forecasts/compute", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectB, forecast_kind: "delay",
      horizon_date: "2027-01-31", planned_duration_days: 20, elapsed_days: 0, progress_pct: 0,
    });
    expect(noprogress.status, JSON.stringify(noprogress.body)).toBe(200);
    expect(noprogress.body.basis).toBe("unavailable_no_progress");
    const action = await admin.api.call("post", "/pmo-features/ai/next-actions", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, action: "Re-plan the late work",
      priority: "high", rationale: "The delay forecast is positive.",
    });
    expect(action.status, JSON.stringify(action.body)).toBe(201);
    expect((await admin.api.call("put", `/pmo-features/ai/next-actions/${action.body.id}`, {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, action: "Re-plan the late work",
      priority: "high", rationale: "The delay forecast is positive.", status: "done",
    }, { "If-Match": '"1"' })).status).toBe(200);
    const assist = await admin.api.call("post", "/pmo-features/ai/assistant", {
      reason: REASON, portfolio_id: portfolioId, question: "Which project needs attention first?",
    });
    expect(assist.status, JSON.stringify(assist.body)).toBe(200);
    expect(assist.body.summary).toContain("Which project needs attention first?");
    expect(assist.body.link.basis).toBe("linked");

    // H-02 stakeholders: register, influence/interest map, communications plan
    const sh = await admin.api.call("post", "/pmo-features/stakeholders", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, name: "Funder One", role: "Funder",
      influence: 5, interest: 5,
    });
    expect(sh.status, JSON.stringify(sh.body)).toBe(201);
    const map = await admin.api.call("get", `/pmo-features/stakeholder-map?portfolio=${portfolioId}`);
    expect(map.status, JSON.stringify(map.body)).toBe(200);
    expect(map.body.manage_closely).toBe(1);
    const plan = await admin.api.call("post", "/pmo-features/communication-plans", {
      reason: REASON, portfolio_id: portfolioId, name_en: "Monthly brief",
    });
    expect(plan.status, JSON.stringify(plan.body)).toBe(201);
    expect((await admin.api.call("post", `/pmo-features/communication-plans/${plan.body.id}/items`, {
      reason: REASON, audience: "Funders", channel: "email", cadence: "monthly", report_ref: "pmo-monthly",
    })).status).toBe(200);

    // H-10 audit packages: build, seal, retention basis; H-14 needs a real document file
    const pkg = await admin.api.call("post", "/pmo-features/audit-packages", {
      reason: REASON, portfolio_id: portfolioId, kind: "audit_log", period_start: "2026-12-11", period_end: "2026-12-11",
    });
    expect(pkg.status, JSON.stringify(pkg.body)).toBe(200);
    expect(pkg.body.status).toBe("draft");
    const sealed = await admin.api.call("post", `/pmo-features/audit-packages/${pkg.body.id}/seal`, { reason: REASON });
    expect(sealed.status, JSON.stringify(sealed.body)).toBe(200);
    expect(sealed.body.status).toBe("sealed");
    expect(sealed.body.evidence_jsonb.seal_sha256).toMatch(/^[0-9a-f]{64}$/);
    const ret = await admin.api.call("post", "/pmo-features/audit-packages", {
      reason: REASON, portfolio_id: portfolioId, kind: "retention", period_start: "2026-12-01", period_end: "2026-12-11",
    });
    expect(ret.status, JSON.stringify(ret.body)).toBe(200);
    expect(ret.body.retention_basis).toBe("retention_2928");
    const docType = await db.query(
      "INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, $2, now()) RETURNING id",
      [`J4-${randomUUID().slice(0, 8)}`, "J4 test type"],
    );
    const slot = await db.query(
      "INSERT INTO document_slots (site_id, region_id, doc_type_id) VALUES ($1, $2, $3) RETURNING id",
      [(await makeSite(db, 7)).id, 7, docType.rows[0].id],
    );
    const file = await db.query(
      `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, $2, 'evidence.pdf', 'evidence.pdf', 'j4/evidence.pdf', 'application/pdf', 10, 'aabbcc', $3) RETURNING id`,
      [slot.rows[0].id, randomUUID(), admin.user.id],
    );
    const fileId = file.rows[0].id as string;
    expect((await admin.api.call("post", "/pmo-features/gate-evidence", {
      reason: REASON, gate_code: "G3", project_id: projectA, document_file_id: fileId, kind: "evidence",
    })).status).toBe(200);
    // no controlled-document store: documents live in document slots (#2082), so the
    // write doors refuse and the read door consumes the slots
    expect((await admin.api.call("post", "/pmo-features/controlled-documents", {
      reason: REASON, portfolio_id: portfolioId, document_file_id: fileId, control_status: "draft", gate_code: "G3",
    })).status).toBe(422);
    expect((await admin.api.call("put", `/pmo-features/controlled-documents/${fileId}`, {
      reason: REASON, portfolio_id: portfolioId, document_file_id: fileId, control_status: "controlled", gate_code: "G3",
    }, { "If-Match": '"1"' })).status).toBe(422);
    const docs = await admin.api.call("get", `/pmo-features/controlled-documents?portfolio=${portfolioId}`);
    expect(docs.status, JSON.stringify(docs.body)).toBe(200);
    expect(docs.body.source).toBe("document_slots_2082");
    expect(Array.isArray(docs.body.documents)).toBe(true);

    // H-11 roadmap: items, scenario moves, apply moves the date
    const item = await admin.api.call("post", "/pmo-features/roadmap/items", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, milestone: "Go live", planned_date: "2027-03-01",
    });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    const rscen = await admin.api.call("post", "/pmo-features/roadmap/scenarios", {
      reason: REASON, portfolio_id: portfolioId, name_en: "Slip one month",
    });
    expect(rscen.status, JSON.stringify(rscen.body)).toBe(201);
    expect((await admin.api.call("post", `/pmo-features/roadmap/scenarios/${rscen.body.id}/moves`, {
      reason: REASON, roadmap_item_id: item.body.id, new_date: "2027-04-01", move_reason: "Vendor slipped.",
    })).status).toBe(200);
    const applied = await admin.api.call("post", `/pmo-features/roadmap/scenarios/${rscen.body.id}/apply`, { reason: REASON });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect(applied.body.moved_items).toBe(1);
    const road = await admin.api.call("get", `/pmo-features/roadmap?portfolio=${portfolioId}`);
    expect(road.status, JSON.stringify(road.body)).toBe(200);
    expect((road.body.items as { planned_date: string }[])[0]?.planned_date).toBe("2027-04-01");

    // H-13 lessons: capture at closure, required check, auto-suggest
    const lesson = await admin.api.call("post", "/pmo-features/lessons", {
      reason: REASON, portfolio_id: portfolioId, project_id: projectA, source_kind: "closure",
      source_ref: projectA, title: "Late vendor", body: "The vendor slipped by a month; order earlier next time.",
    });
    expect(lesson.status, JSON.stringify(lesson.body)).toBe(201);
    const required = await admin.api.call("get", `/pmo-features/lessons/required?project=${projectA}&kind=closure`);
    expect(required.status, JSON.stringify(required.body)).toBe(200);
    expect(required.body.required).toBe(true);
    expect(required.body.missing).toBe(false);
    const requiredOther = await admin.api.call("get", `/pmo-features/lessons/required?project=${projectB}&kind=closure`);
    expect(requiredOther.body.missing).toBe(true);
    expect((await admin.api.call("post", `/pmo-features/lessons/${lesson.body.id}/suggest`, {
      reason: REASON, project_id: projectB, suggestion: "Order the vendor a month earlier.",
    })).status).toBe(200);

    // H-15 benefits rollup: computed read-only over the merged #3864 benefits register, and
    // scoped to this portfolio: a benefit realised under PF-J4 returns to this portfolio's
    // rollup, a benefit realised under another portfolio code does not leak into it.
    const rollBefore = await admin.api.call("post", "/pmo-features/benefits/rollup", { reason: REASON, portfolio_id: portfolioId });
    expect(rollBefore.status, JSON.stringify(rollBefore.body)).toBe(200);
    expect(rollBefore.body.basis).toBe("benefit_registers_3864");
    await db.query("SELECT pg_advisory_lock(770101)"); // the benefits register suite's lock (region 2 holders)
    try {
      const bt = await team(app, db, "benefits_realization", "benefits_realization", 2);
      await db.query(`UPDATE sites SET project_id = $1 WHERE id = $2`, [projectA, bt.site.id]);
      for (const a of [bt.entry, bt.review, bt.approve]) {
        await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [projectA, a.user.id]);
        // Membership alone grants nothing (12312): the assignment must name the project too.
        await db.query(
          `INSERT INTO user_role_assignment_projects (assignment_id, project_id)
           SELECT id, $2 FROM user_role_assignments WHERE user_id = $1 ON CONFLICT DO NOTHING`,
          [a.user.id, projectA]);
      }
      const mkBenefit = async (code: string, portfolioCode: string, realized: number, target: number) => {
        const rec = await createRec(bt, {
          benefit_code: code, title: `Rollup benefit ${code}`, category: "Operational",
          business_owner: bt.entry.user.id, baseline_value: 0, baseline_date: "2026-01-01",
          target_value: target, target_date: "2027-06-30", realized_value: realized,
          status: "Planned", portfolio_code: portfolioCode,
          linkage_source: "direct", project_ref: projectA,
          responsible_user: bt.entry.user.id, due_date: "2027-01-31",
        });
        const done = await approveFlex(bt, rec.id, rec.version);
        expect(done).toMatchObject({ state: "approved", is_current: true });
      };
      const suffix = randomUUID().slice(0, 8);
      await mkBenefit(`BEN-J4-${suffix}`, "PF-J4", 70000, 100000);
      await mkBenefit(`BEN-OTH-${suffix}`, "PF-OTHER-J4", 90000, 120000);
    } finally {
      await db.query("SELECT pg_advisory_unlock(770101)");
    }
    const roll = await admin.api.call("post", "/pmo-features/benefits/rollup", { reason: REASON, portfolio_id: portfolioId });
    expect(roll.status, JSON.stringify(roll.body)).toBe(200);
    expect(roll.body.basis).toBe("benefit_registers_3864");
    expect(Number(roll.body.realized_total) - Number(rollBefore.body.realized_total)).toBe(70000);
    expect(Number(roll.body.target_total) - Number(rollBefore.body.target_total)).toBe(100000);

    // H-12 comments on PMO records, with @-mentions
    await db.query(
      "INSERT INTO comments (task_id, region_id, entity_type, entity_id, author_id, body) VALUES (NULL, 7, 'programme', $1, $2, 'Hold the programme review.')",
      [programmeId, admin.user.id],
    );
    const commentRow = await db.query(
      "SELECT id FROM comments WHERE entity_type = 'programme' AND entity_id = $1 ORDER BY created_at DESC LIMIT 1",
      [programmeId],
    );
    const commentId = commentRow.rows[0].id as string;
    await db.query("INSERT INTO comment_mentions (comment_id, user_id) VALUES ($1, $2)", [commentId, a.entry.user.id]);
    // no PMO link store: comments attach through the one comment engine, so the link door refuses
    expect((await admin.api.call("post", "/pmo-features/comments", {
      reason: REASON, comment_id: commentId, record_type: "programme", record_id: programmeId,
    })).status).toBe(422);
    const linked = await admin.api.call("get", `/pmo-features/comments?record_type=programme&record_id=${programmeId}`);
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    expect(linked.body.total).toBe(1);
    expect((linked.body.comments as { mentions: string[] }[])[0]?.mentions).toContain(a.entry.user.id);

    // H-16 portal: grants admit reads only; an expired grant and an outsider see nothing
    expect((await admin.api.call("post", "/pmo-features/portal/grants", {
      reason: REASON, portfolio_id: portfolioId, user_id: a.entry.user.id, role: "executive",
    })).status).toBe(200);
    const portal = await admin.api.call("get", `/pmo-features/portal/view?portfolio=${portfolioId}`);
    expect(portal.status, JSON.stringify(portal.body)).toBe(200);
    expect(portal.body.role).toBe("read_only");
    expect(portal.body.project_count).toBe(3);
    expect(portal.body.latest_benefits_rollup.basis).toBe("benefit_registers_3864");
    expect((await outsider.entry.api.call("get", `/pmo-features/portal/view?portfolio=${portfolioId}`)).status).toBe(404);
  });
});
