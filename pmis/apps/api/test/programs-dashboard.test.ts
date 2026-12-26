import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_AUTHORITY_MATRIX } from "../src/pmo-governance/authority-matrix.rules";
import {
  canEscalateProgram, canSeeProgram, portfolioProgramsView, programEscalation,
  programPlatformScope, rollupProgram, unlinkProject, visibleProgramIds,
  type ProgramProjectFigure,
} from "../src/programs/programs-dashboard.rules";

const figure = (over: Partial<ProgramProjectFigure>): ProgramProjectFigure => ({
  project_id: "p1", program_id: "g1", code: "P1", name_en: "One", name_ar: null,
  sites: 10, progress_pct: 50, planned_pct: 60, spi: 0.9,
  budget_capex_planned: 100, budget_capex_actual: 80,
  budget_opex_planned: 20, budget_opex_actual: 25,
  budget_unclassified_planned: 0, budget_unclassified_actual: 0,
  risks_open: 2, issues_open: 1,
  pac_done: 3, pac_total: 4, dlp_open: 1, fac_done: 1, fac_total: 4,
  om_sites_ready: 6, om_sites_total: 10,
  benefits_planned: 200, benefits_realized: 150,
  ...over,
});
const program = (id: string) => ({
  id, code: id.toUpperCase(), name_en: id, name_ar: null, status: "active",
});

describe("Programs part 2 dashboard rollup", () => {
  it("rolls up progress, schedule, CAPEX/OPEX, risks, PAC/DLP/FAC, O&M and benefits", () => {
    const r = rollupProgram([
      figure({}),
      figure({
        project_id: "p2", sites: 30, progress_pct: 80, planned_pct: 70, spi: 1.1,
        budget_capex_planned: 300, budget_capex_actual: 320,
        budget_opex_planned: 40, budget_opex_actual: 30,
        risks_open: 1, issues_open: 4, pac_done: 4, pac_total: 4, dlp_open: 0,
        fac_done: 2, fac_total: 4, om_sites_ready: 9, om_sites_total: 10,
        benefits_planned: 100, benefits_realized: 100,
      }),
    ]);
    expect(r.project_count).toBe(2);
    expect(r.progress_pct).toBe(72.5);
    expect(r.spi).toBe(1.05);
    expect(r.budget).toMatchObject({
      capex_planned: 400, capex_actual: 400, opex_planned: 60, opex_actual: 55,
      planned: 460, actual: 455, variance: 5,
    });
    expect(r.risks_open).toBe(3);
    expect(r.issues_open).toBe(5);
    expect(r.acceptance).toEqual({ pac_done: 7, pac_total: 8, dlp_open: 1, fac_done: 3, fac_total: 8 });
    expect(r.om_readiness).toEqual({ sites_ready: 15, sites_total: 20, pct: 75 });
    expect(r.benefits).toEqual({ planned: 300, realized: 250, realization_pct: 83.33 });
  });

  it("portfolio totals count every project once: zero double count", () => {
    const view = portfolioProgramsView([program("g1"), program("g2")], [
      figure({}),
      figure({ project_id: "p2", program_id: "g2" }),
      figure({ project_id: "p3", program_id: null }),
      figure({}), // duplicate row of p1 must not double count
    ]);
    expect(view.counted_project_ids).toEqual(["p1", "p2", "p3"]);
    expect(view.totals.project_count).toBe(3);
    expect(view.totals.budget.planned).toBe(360);
    expect(view.standalone_projects.map((p) => p.project_id)).toEqual(["p3"]);
    // A project of a programme outside the view is excluded, never standalone.
    const hidden = portfolioProgramsView([program("g1")], [
      figure({}), figure({ project_id: "p9", program_id: "g-hidden" }),
      figure({ project_id: "p3", program_id: null }),
    ]);
    expect(hidden.counted_project_ids).toEqual(["p1", "p3"]);
    expect(hidden.standalone_projects.map((p) => p.project_id)).toEqual(["p3"]);
    expect(hidden.totals.project_count).toBe(2);
    expect(view.programs[0]!.projects.map((p) => p.project_id)).toEqual(["p1"]);
    const parts = view.programs.reduce((s, v) => s + v.rollup.budget.planned, 0)
      + view.standalone_rollup.budget.planned;
    expect(parts).toBe(view.totals.budget.planned);
  });

  it("negative: a program manager cannot see another program", () => {
    const assignments = [{ program_id: "g1", position: "PROGRAM_MANAGER" as const }];
    expect(canSeeProgram(assignments, "g1")).toBe(true);
    expect(canSeeProgram(assignments, "g2")).toBe(false);
    expect(visibleProgramIds(assignments, null)).toEqual(["g1"]);
    const coordinator = [{ program_id: "g1", position: "PROGRAM_COORDINATOR" as const }];
    expect(canSeeProgram(coordinator, "g1")).toBe(true);
    expect(canEscalateProgram(coordinator, "g1")).toBe(false);
    expect(canEscalateProgram(assignments, "g1")).toBe(true);
    expect(canEscalateProgram(assignments, "g2")).toBe(false);
  });

  it("escalation scopes to the existing steering committee, authority matrix decides", () => {
    const matrix = {
      enabled: true,
      rows: DEFAULT_AUTHORITY_MATRIX.rows.map((r) => r.kind === "investment"
        ? { ...r, max_amount: 1000, currency: "LYD" } : r),
    };
    const over = programEscalation("g1", "budget_conflict", matrix,
      { amount: 5000, currency: "LYD" });
    expect(over).toMatchObject({
      scope_type: "program", program_id: "g1", steering_kind: "investment",
      committee_table: "steering_committees",
    });
    expect(over.authority.route).toBe("steering_committee");
    const inside = programEscalation("g1", "budget_conflict", matrix,
      { amount: 500, currency: "LYD" });
    expect(inside.authority.route).toBe("pmo");
    expect(programEscalation("g1", "benefits_risk", matrix, {}).steering_kind).toBe("risk");
    expect(programEscalation("g1", "resource_conflict", matrix, {}).steering_kind).toBe("plan");
    expect(programEscalation("g1", "cross_project_conflict", matrix, {}).steering_kind).toBe("change");
  });

  it("unlinking a project deletes the link only and deletes no data", () => {
    const project = { project_id: "p1", program_id: "g1", sites: 10, registers: 43 };
    const unlinked = unlinkProject(project);
    expect(unlinked).toEqual({
      project_id: "p1", program_id: null, sites: 10, registers: 43, data_preserved: true,
    });
    expect(project.program_id).toBe("g1");
  });

  it("platform services share one engine on program scope; AI cannot execute", () => {
    const scope = programPlatformScope("g1");
    expect(scope.services.map((s) => s.service)).toContain("notifications");
    expect(scope.services.map((s) => s.service)).toContain("report_center");
    expect(scope.services.every((s) => s.scope === "programme_id" && !s.parallel_copy)).toBe(true);
    expect(scope.programme_id).toBe("g1");
    expect(scope.ai_ask).toEqual({ can_execute: false, hitl_required: true });
  });

  it("migration adds scope_type/programme_id only, mirror identical, no new committee table", () => {
    const mig = readFileSync(join(__dirname, "..", "prisma", "migrations",
      "999760_programs_steering_scope", "migration.sql"), "utf8");
    const mirror = readFileSync(join(__dirname, "..", "..", "..", "db", "sql",
      "999760_programs_steering_scope.sql"), "utf8");
    expect(mirror).toBe(mig);
    expect(mig).toContain("ADD COLUMN IF NOT EXISTS scope_type");
    expect(mig).toContain("ADD COLUMN IF NOT EXISTS programme_id");
    expect(mig).toContain("scope_type = 'program'");
    expect(mig).toContain("FORCE ROW LEVEL SECURITY");
    expect(mig).not.toContain("CREATE TABLE");
    expect(mig).not.toContain("DROP TRIGGER");
    expect(mig).not.toContain("CREATE TABLE IF NOT EXISTS public.programs");
    expect(mig).toContain("REFERENCES public.pmo_programmes (id)");
    expect(mig).toContain("program_dashboard_scope_json");
    expect(mig).toContain("program_acceptance_json");
    expect(mig).toContain("custody_transfers");
    expect(mig).toContain("warranty_dlp");
    expect(mig).toContain("readiness_handover");
    expect(mig).toContain("INSERT INTO public.nav_item_catalogue");
    expect(mig).toContain("('programs', 'steering'");
    expect(mig).toContain("REVOKE ALL ON FUNCTION public.%s FROM PUBLIC");
    expect(mig).not.toContain("REFERENCES public.programs");
    expect(mig).not.toContain("UPDATE public.projects SET program_id");
    // Item 32 FK: programme_id, RESTRICT (SET NULL would break the scope check).
    expect(mig).toContain("FOREIGN KEY (programme_id) REFERENCES public.pmo_programmes (id)");
    expect(mig).toContain("ON DELETE RESTRICT");
    expect(mig).not.toContain("ON DELETE SET NULL");
    // Escalation stamps by audited nonce and only into a global or
    // own-Portfolio committee; unlink is the one core door, not a copy.
    expect(mig).toContain("program_escalation_nonce");
    expect(mig).toContain("c.scope_kind = 'portfolio' AND c.portfolio_id = pf");
    expect(mig).not.toContain("CREATE OR REPLACE FUNCTION public.program_project_unlink");
    expect(mig).not.toContain("INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)\n    VALUES ('program_steering_escalate'");
  });
  it("service reads real sources only and gates on programmes settings", () => {
    const svc = readFileSync(join(__dirname, "..", "src", "programs",
      "programs-dashboard.service.ts"), "utf8");
    expect(svc).toContain("pmo_programme_project_remove");
    expect(svc).toContain("pmo_programme_scope_json");
    expect(svc).toContain("pmo_programme_rollup");
    expect(svc).toContain("programmes.rollup_enabled");
    expect(svc).toContain("register_records");
    expect(svc).toContain("finance_budgets_json");
    expect(svc).toContain("DbCallService");
    expect(svc).toContain("program_acceptance_json");
    expect(svc).not.toContain("$queryRaw");
    expect(svc).not.toContain("pac_done: null");
    for (const fake of ["project_budgets", "site_acceptance",
      "om_site_readiness", "program_project_unlink"]) {
      expect(svc).not.toContain(fake);
    }
  });

});
