import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { PortfolioService } from "../dashboard/portfolio.service";
import { parseDocumentRef } from "../engines/document-esign";
import type { AuthorityMatrix } from "../pmo-governance/authority-matrix.rules";
import { programEscalationSchema, programUnlinkSchema } from "./programs-dashboard.schema";
import {
  canEscalateProgram, portfolioProgramsView, programEscalation,
  rollupProgram,
  type ProgramAssignment, type ProgramPosition, type ProgramProjectFigure,
  type ProgramRef, type ProgramRollup,
} from "./programs-dashboard.rules";

type Json = Record<string, unknown>;

/** Where every figure comes from; a null source is named, never faked. */
const SOURCES = {
  progress: "portfolio_rollup (the one dashboard engine)",
  budget: "finance.budgets site lines + invoices register actuals + pmo_budget_cost_class (party lines are not project-attributable and stay out)",
  risks_issues: "register_records risks/issues by site project, caller register regions",
  benefits_program: "pmo_programme_benefits link through the part 1 core rollup door",
  benefits_standalone: "unlinked benefits_realization records by site project",
  acceptance: "program_acceptance_json door: custody_transfers + handover_batches/items when the O&M custody carriers are present, else the warranty_dlp register (SiteDlp PAC start / FAC date / open DLP) by site project, caller register regions",
  om_readiness: "program_acceptance_json door: handover_readiness GO/READY batches when present, else readiness_handover register O&M acceptance date by site project, caller register regions",
} as const;

/**
 * Programs part 2 service, rebuilt on the part 1 core (#4487, migration
 * 999770): `pmo_programmes` only, the one link `pmo_programme_projects`
 * (UNIQUE project_id; no link row = standalone under its Portfolio), and
 * scoped roles in `pmo_programme_assignments`. There is no programs table,
 * no projects.program_id and no program_assignments. The closed
 * pmo_programme* tables are read only through definer doors
 * (program_dashboard_scope_json 999760, pmo_programme_scope_json and
 * pmo_programme_rollup / pmo_programme_project_remove 999770); until
 * part 1 is merged, every endpoint answers 404 `not_found` naming the
 * missing core. Reads also stay off until an admin enables
 * programmes.enabled + programmes.rollup_enabled (9690 settings, OFF by
 * default); writes need programmes.enabled.
 *
 * Figures come from the one dashboard engine (PortfolioService.rollup)
 * plus the real registers named in SOURCES; this service only groups
 * them by program and rolls them up. Portfolio totals count each
 * project once, from projects.
 */
@Injectable()
export class ProgramsDashboardService {
  constructor(
    private readonly call: DbCallService,
    private readonly access: AccessService,
    private readonly portfolio: PortfolioService,
  ) {}

  private async requireCore(write = false): Promise<void> {
    const rows = await this.call.rows<{
      core: boolean; enabled: boolean; rollup: boolean;
    }[]>(Prisma.sql`
      SELECT (to_regclass('public.pmo_programmes') IS NOT NULL
        AND to_regclass('public.pmo_programme_projects') IS NOT NULL
        AND to_regclass('public.pmo_programme_assignments') IS NOT NULL
        AND to_regprocedure('public.program_dashboard_scope_json(uuid)') IS NOT NULL
        AND to_regprocedure('public.pmo_programme_scope_json(uuid,uuid)') IS NOT NULL
        AND to_regprocedure('public.pmo_programme_rollup(uuid,uuid)') IS NOT NULL
        AND to_regprocedure('public.pmo_programme_project_remove(uuid,uuid,text)') IS NOT NULL
        AND to_regprocedure('public.program_acceptance_json(uuid,uuid[])') IS NOT NULL
        AND to_regprocedure('public.pmo_feature_setting(text)') IS NOT NULL) AS core,
        coalesce((public.pmo_feature_setting('programmes.enabled'))::boolean, false) AS enabled,
        coalesce((public.pmo_feature_setting('programmes.rollup_enabled'))::boolean, false) AS rollup`);
    if (!rows[0]?.core) {
      throw problems.notFound(
        "Programs core (part 1, #4487 migration 999770) is not merged yet; "
        + "this dashboard needs pmo_programmes, pmo_programme_projects and "
        + "pmo_programme_assignments.");
    }
    if (!rows[0].enabled || (!write && !rows[0].rollup)) {
      throw problems.notFound(
        "Programs are off: an admin enables programmes.enabled"
        + (write ? "" : " and programmes.rollup_enabled")
        + " in the PMO features settings first.");
    }
  }

  /**
   * One scope-door read: visible programmes with my_role, their project
   * links, and ids of projects in programmes the caller cannot view.
   */
  private async scope(auth: AuthContext): Promise<{
    programmes: (ProgramRef & { my_role: string | null })[];
    links: {
      programme_id: string; project_id: string;
      code: string | null; name_en: string | null; name_ar: string | null;
    }[];
    hidden_project_ids: string[];
    linked_benefit_ids: string[];
  }> {
    const rows = await this.call.rows<{ j: Json }[]>(
      Prisma.sql`SELECT program_dashboard_scope_json(${auth.user.id}::uuid) AS j`,
    );
    const j = (rows[0]?.j ?? {}) as Json;
    return {
      programmes: (j.programmes ?? []) as (ProgramRef & { my_role: string | null })[],
      links: (j.links ?? []) as {
        programme_id: string; project_id: string;
        code: string | null; name_en: string | null; name_ar: string | null;
      }[],
      hidden_project_ids: (j.hidden_project_ids ?? []) as string[],
      linked_benefit_ids: (j.linked_benefit_ids ?? []) as string[],
    };
  }

  private assignmentsOf(
    programmes: { id: string; my_role: string | null }[],
  ): ProgramAssignment[] {
    return programmes
      .filter((p) => p.my_role !== null)
      .map((p) => ({
        program_id: p.id, position: p.my_role as ProgramPosition,
      }));
  }

  /** Programme benefits from the core rollup door (linked benefits only). */
  private async programmeBenefits(
    auth: AuthContext, programmeIds: string[],
  ): Promise<Map<string, ProgramRollup["benefits"]>> {
    const out = new Map<string, ProgramRollup["benefits"]>();
    if (programmeIds.length === 0) return out;
    const rows = await this.call.rows<{ id: string; j: Json }[]>(
      Prisma.sql`SELECT pid::text AS id,
          public.pmo_programme_rollup(pid, ${auth.user.id}::uuid) AS j
        FROM unnest(${programmeIds}::uuid[]) AS pid`,
    );
    for (const r of rows) {
      const ben = (r.j?.benefits ?? {}) as Json;
      const planned = typeof ben.target_total === "number" ? ben.target_total : 0;
      const realized = typeof ben.realized_total === "number" ? ben.realized_total : 0;
      out.set(r.id, {
        planned, realized,
        realization_pct: planned === 0 ? null
          : Math.round((realized / planned) * 10000) / 100,
        benefit_count: typeof ben.benefit_count === "number" ? ben.benefit_count : 0,
        basis: typeof ben.basis === "string" ? ben.basis : "pmo_programme_benefits",
      });
    }
    return out;
  }

  /** Project figures from the dashboard engine, grouped by the one link. */
  private async figures(
    auth: AuthContext,
    links: {
      programme_id: string; project_id: string;
      code: string | null; name_en: string | null; name_ar: string | null;
    }[],
    linkedBenefitIds: string[] = [],
  ): Promise<ProgramProjectFigure[]> {
    const programOf = new Map(links.map((l) => [l.project_id, l.programme_id]));
    const rollup = await this.portfolio.rollup() as Json;
    const byId = new Map<string, Json>();
    for (const p of (rollup.projects ?? []) as Json[]) {
      const project = p.project as Json | null;
      if (project && typeof project.id === "string") byId.set(project.id, p);
    }
    const visible = await this.call.rows<{
      id: string; code: string; name_en: string; name_ar: string | null;
    }[]>(Prisma.sql`SELECT id::text AS id, code, name_en, name_ar
        FROM projects ORDER BY code`);
    // Union with the visible programmes' linked projects (identity from
    // the scope door): a programme manager who is not a project member
    // still sees the programme's projects listed; their progress figures
    // stay null until the dashboard engine scopes them in.
    const rowById = new Map(visible.map((r) => [r.id, r]));
    for (const l of links) {
      if (!rowById.has(l.project_id) && l.code && l.name_en) {
        rowById.set(l.project_id, {
          id: l.project_id, code: l.code, name_en: l.name_en, name_ar: l.name_ar,
        });
      }
    }
    const rows = [...rowById.values()].sort((a, b) => a.code.localeCompare(b.code));
    const extra = await this.extraFigures(auth, rows.map((r) => r.id), programOf, linkedBenefitIds);
    return rows.map((r) => {
      const p = byId.get(r.id);
      const e = extra.get(r.id);
      const figure = (k: string): number | null =>
        typeof p?.[k] === "number" ? (p[k] as number) : null;
      return {
        project_id: r.id, program_id: programOf.get(r.id) ?? null,
        code: r.code, name_en: r.name_en, name_ar: r.name_ar,
        sites: typeof p?.sites === "number" ? p.sites : 0,
        progress_pct: figure("progress_pct"),
        planned_pct: figure("planned_pct"),
        spi: figure("spi"),
        budget_capex_planned: e?.budget_capex_planned ?? null,
        budget_capex_actual: e?.budget_capex_actual ?? null,
        budget_opex_planned: e?.budget_opex_planned ?? null,
        budget_opex_actual: e?.budget_opex_actual ?? null,
        budget_unclassified_planned: e?.budget_unclassified_planned ?? null,
        budget_unclassified_actual: e?.budget_unclassified_actual ?? null,
        risks_open: e?.risks_open ?? null,
        issues_open: e?.issues_open ?? null,
        // PAC/DLP/FAC and O&M readiness from the real acceptance door
        // (custody/handover when present, else warranty_dlp +
        // readiness_handover registers); null only when the caller holds
        // no view of the owning register in any region, never invented 0.
        pac_done: e?.pac_done ?? null, pac_total: e?.pac_total ?? null,
        dlp_open: e?.dlp_open ?? null,
        fac_done: e?.fac_done ?? null, fac_total: e?.fac_total ?? null,
        om_sites_ready: e?.om_sites_ready ?? null,
        om_sites_total: e?.om_sites_total ?? null,
        benefits_planned: e?.benefits_planned ?? null,
        benefits_realized: e?.benefits_realized ?? null,
      };
    });
  }

  /**
   * Real per-project aggregates, each restricted to the projects in
   * scope and to the caller's regions of the owning register (no view
   * in any region = null, never a leaked count):
   * - budget: finance.budgets site lines (planned) + invoices register
   *   actuals by site, split by pmo_budget_cost_class; unclassified
   *   lines stay unclassified.
   * - risks/issues: current register_records by site project, open
   *   status only.
   * - benefits: unlinked benefits_realization records by site project
   *   (programme-linked benefits are counted once, through the core
   *   rollup door, so they are excluded here).
   */
  private async extraFigures(
    auth: AuthContext,
    projectIds: string[], programOf: Map<string, string>,
    linkedBenefitIds: string[] = [],
  ): Promise<Map<string, Partial<ProgramProjectFigure>>> {
    const out = new Map<string, Partial<ProgramProjectFigure>>();
    if (projectIds.length === 0) return out;
    const merge = (id: string, patch: Partial<ProgramProjectFigure>) =>
      out.set(id, { ...(out.get(id) ?? {}), ...patch });
    const regionFilter = (regs: number[] | null) => regs === null
      ? Prisma.sql`true`
      : Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`;

    for (const [key, field, statusField] of [
      ["risks", "risks_open", "status"],
      ["issues", "issues_open", "issue_status"],
    ] as const) {
      const regs = await this.access.regions(key, "view");
      if (regs !== null && regs.length === 0) continue;
      const rows = await this.call.rows<{ id: string; n: number }[]>(
        Prisma.sql`SELECT s.project_id::text AS id, count(*)::int AS n
          FROM public.register_records r
          JOIN public.sites s ON s.id = r.site_id
          WHERE r.register_key = ${key} AND r.is_current AND r.state <> 'voided'
            AND s.project_id = ANY(${projectIds}::uuid[])
            AND lower(coalesce(r.data ->> ${statusField}, ''))
              NOT IN ('closed', 'resolved', 'cancelled', 'complete', 'completed')
            AND ${regionFilter(regs)}
          GROUP BY s.project_id`,
      );
      for (const id of projectIds) merge(id, { [field]: 0 } as Partial<ProgramProjectFigure>);
      for (const r of rows) merge(r.id, { [field]: r.n } as Partial<ProgramProjectFigure>);
    }

    const benRegs = await this.access.regions("benefits_realization", "view");
    if (benRegs === null || benRegs.length > 0) {
      const rows = await this.call.rows<
        { id: string; planned: number; realized: number }[]>(
        Prisma.sql`SELECT s.project_id::text AS id,
            coalesce(sum(CASE WHEN (r.data ->> 'target_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
              THEN (r.data ->> 'target_value')::numeric ELSE 0 END), 0)::float8 AS planned,
            coalesce(sum(CASE WHEN (r.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
              THEN (r.data ->> 'realized_value')::numeric ELSE 0 END), 0)::float8 AS realized
          FROM public.register_records r
          JOIN public.sites s ON s.id = r.site_id
          WHERE r.register_key = 'benefits_realization'
            AND r.is_current AND r.state <> 'voided'
            AND s.project_id = ANY(${projectIds}::uuid[])
            AND NOT (r.entity_id = ANY(${linkedBenefitIds}::uuid[]))
            AND ${regionFilter(benRegs)}
          GROUP BY s.project_id`,
      );
      for (const r of rows) {
        if (programOf.has(r.id)) continue;
        merge(r.id, { benefits_planned: r.planned, benefits_realized: r.realized });
      }
    }

    const invRegs = await this.access.regions("invoices", "view");
    if (invRegs === null || invRegs.length > 0) {
      const cfg = await this.call.rows<{ j: Json }[]>(
        Prisma.sql`SELECT finance_budgets_json() AS j`);
      const budgets = (cfg[0]?.j?.budgets ?? {}) as Json;
      const lines = ((budgets.lines ?? []) as Json[])
        .filter((l) => l.scope === "site" && typeof l.ref === "string");
      const cls = await this.call.rows<{ j: Json }[]>(
        Prisma.sql`SELECT pmo07_cost_classes_json() AS j`);
      const classOf = new Map<string, string>();
      for (const c of ((cls[0]?.j?.classes ?? []) as Json[])) {
        if (c.scope === "site" && typeof c.ref === "string") {
          classOf.set(c.ref.toLowerCase(), String(c.cost_class));
        }
      }
      const siteRows = lines.length === 0 ? [] : await this.call.rows<
        { id: string; project_id: string | null }[]>(
        Prisma.sql`SELECT id::text AS id, project_id::text AS project_id
          FROM public.sites
          WHERE id = ANY(${lines.map((l) => String(l.ref))}::uuid[])
            AND project_id = ANY(${projectIds}::uuid[])`);
      const projectOfSite = new Map(siteRows.map((r) => [r.id, r.project_id]));
      const actualRows = siteRows.length === 0 ? [] : await this.call.rows<
        { site_id: string; actual: number }[]>(
        Prisma.sql`SELECT r.site_id::text AS site_id,
            coalesce(sum(CASE WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$'
              THEN (r.data ->> 'amount')::numeric ELSE 0 END), 0)::float8 AS actual
          FROM public.register_records r
          WHERE r.register_key = 'invoices'
            AND r.site_id = ANY(${siteRows.map((r) => r.id)}::uuid[])
            AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
            AND NOT EXISTS (SELECT 1 FROM public.register_records n
                             WHERE n.entity_id = r.entity_id
                               AND n.version_no > r.version_no)
            AND ${regionFilter(invRegs)}
          GROUP BY r.site_id`);
      const actualOfSite = new Map(actualRows.map((r) => [r.site_id, r.actual]));
      for (const id of projectIds) {
        merge(id, {
          budget_capex_planned: 0, budget_capex_actual: 0,
          budget_opex_planned: 0, budget_opex_actual: 0,
          budget_unclassified_planned: 0, budget_unclassified_actual: 0,
        });
      }
      for (const l of lines) {
        const siteId = String(l.ref).toLowerCase();
        const projectId = projectOfSite.get(siteId);
        if (!projectId) continue;
        const planned = typeof l.planned === "number" ? l.planned : 0;
        const actual = actualOfSite.get(siteId) ?? 0;
        const costClass = classOf.get(siteId);
        const cur = out.get(projectId) ?? {};
        const add = (k: keyof ProgramProjectFigure, v: number) =>
          merge(projectId, { [k]: (Number(cur[k]) || 0) + v } as Partial<ProgramProjectFigure>);
        if (costClass === "capex") {
          add("budget_capex_planned", planned); add("budget_capex_actual", actual);
        } else if (costClass === "opex") {
          add("budget_opex_planned", planned); add("budget_opex_actual", actual);
        } else {
          add("budget_unclassified_planned", planned);
          add("budget_unclassified_actual", actual);
        }
      }
    }
    // PAC/DLP/FAC + O&M readiness, real figures through the one
    // acceptance door (999760): custody_transfers/handover when the O&M
    // carriers are present, else warranty_dlp + readiness_handover
    // registers; caller-scoped inside the door, null when unviewable.
    const acc = await this.call.rows<{ j: Json }[]>(
      Prisma.sql`SELECT public.program_acceptance_json(
        ${auth.user.id}::uuid, ${projectIds}::uuid[]) AS j`,
    );
    const byProject = (acc[0]?.j?.projects ?? {}) as Record<string, Json>;
    for (const id of projectIds) {
      const a = byProject[id];
      if (!a) continue;
      const n = (k: string): number | null =>
        typeof a[k] === "number" ? (a[k] as number) : null;
      merge(id, {
        pac_done: n("pac_done"), pac_total: n("pac_total"),
        dlp_open: n("dlp_open"), fac_done: n("fac_done"),
        fac_total: n("fac_total"), om_sites_ready: n("om_sites_ready"),
        om_sites_total: n("om_sites_total"),
      });
    }
    return out;
  }

  /** GET /programs/portfolio: programs beside standalone projects and O&M scope. */
  async portfolioView(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    const scope = await this.scope(auth);
    const figures = await this.figures(auth, scope.links, scope.linked_benefit_ids);
    const hidden = new Set(scope.hidden_project_ids);
    // A project of a program the caller cannot see never leaks its figures:
    // it is excluded entirely, not relabelled standalone.
    const scoped = figures.filter((f) => !hidden.has(f.project_id));
    const view = portfolioProgramsView(scope.programmes, scoped);
    const benefits = await this.programmeBenefits(
      auth, scope.programmes.map((p) => p.id));
    let planned = view.standalone_rollup.benefits.planned;
    let realized = view.standalone_rollup.benefits.realized;
    let benefitCount = 0;
    for (const v of view.programs) {
      const ben = benefits.get(v.program.id);
      if (ben) {
        v.rollup.benefits = ben;
        planned += ben.planned; realized += ben.realized;
        benefitCount += ben.benefit_count ?? 0;
      }
    }
    view.totals.benefits = {
      planned: Math.round(planned * 100) / 100,
      realized: Math.round(realized * 100) / 100,
      realization_pct: planned === 0 ? null
        : Math.round((realized / planned) * 10000) / 100,
      benefit_count: benefitCount,
      basis: "programme-linked benefits once + unlinked standalone benefits",
    };
    return {
      ...view,
      sources: SOURCES,
      scope: {
        standalone: "no pmo_programme_projects link row",
        om_included_when_present: true,
      },
    };
  }

  /** GET /programs/:id/dashboard: rollup of that program's projects only. */
  async dashboard(auth: AuthContext, programId: string) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    const scope = await this.scope(auth);
    const program = scope.programmes.find((p) => p.id === programId);
    if (!program) throw problems.notFound();
    const projects = (await this.figures(auth, scope.links, scope.linked_benefit_ids))
      .filter((f) => f.program_id === programId);
    const rollup = rollupProgram(projects);
    const ben = (await this.programmeBenefits(auth, [programId])).get(programId);
    if (ben) rollup.benefits = ben;
    return {
      program, projects, rollup, sources: SOURCES,
      platform: await this.platformScopeDoor(auth, programId),
    };
  }

  /** The real part 1 scope door: project_ids per central service. */
  private async platformScopeDoor(auth: AuthContext, programId: string) {
    const rows = await this.call.rows<{ j: Json }[]>(
      Prisma.sql`SELECT public.pmo_programme_scope_json(
        ${programId}::uuid, ${auth.user.id}::uuid) AS j`,
    );
    return rows[0]?.j ?? null;
  }

  /** GET /programs/:id/platform-scope: shared services on program scope. */
  async platformScope(auth: AuthContext, programId: string) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    const scope = await this.scope(auth);
    if (!scope.programmes.some((p) => p.id === programId)) throw problems.notFound();
    return this.platformScopeDoor(auth, programId);
  }

  /**
   * POST /programs/:id/escalations: cross-project / resource / budget /
   * benefits-risk conflicts into the existing steering committee (12340)
   * with scope_type='program' + programme_id; the authority matrix (12705)
   * decides PMO-inside-tolerance versus committee. No second committee.
   */
  async escalate(auth: AuthContext, programId: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore(true);
    const scope = await this.scope(auth);
    if (!scope.programmes.some((p) => p.id === programId)) throw problems.notFound();
    const assignments = this.assignmentsOf(scope.programmes);
    if (!canEscalateProgram(assignments, programId)) {
      throw problems.forbidden("action_forbidden",
        "PROGRAM_COORDINATOR follows up and reports; escalation is manager/director.");
    }
    const { reason, ...body } = parse(programEscalationSchema, raw);
    const stored = await this.call.rows<{ value: Partial<AuthorityMatrix> | null }[]>(Prisma.sql`
      SELECT value FROM settings WHERE key = 'governance.authority_matrix'`);
    const routing = programEscalation(programId, body.kind, stored[0]?.value ?? null, {
      amount: body.amount ?? null, currency: body.currency ?? null,
      schedule_delta_days: body.schedule_delta_days ?? null,
    });
    const evidence = body.evidence.map((e) => ({ ...e, ref_kind: parseDocumentRef(e.ref).kind }));
    const rows = await this.call.rows<{ j: Json }[]>(
      Prisma.sql`SELECT program_steering_escalate(${programId}::uuid,
        ${JSON.stringify({
          ...body, evidence, kind: routing.steering_kind,
          scope_type: routing.scope_type, programme_id: routing.program_id,
          authority: routing.authority,
        })}::jsonb, ${reason}) AS j`,
    );
    return { ...routing, programme_id: programId, submission: rows[0]?.j ?? null };
  }

  /**
   * POST /programs/:id/projects/:projectId/unlink: deletes the link row
   * only, through the one part 1 core door (scoped write gate + audit;
   * an invisible programme answers 404, a coordinator 403).
   */
  async unlink(auth: AuthContext, programId: string, projectId: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore(true);
    const { reason } = parse(programUnlinkSchema, raw);
    const rows = await this.call.rows<{ j: Json }[]>(
      Prisma.sql`SELECT public.pmo_programme_project_remove(
        ${programId}::uuid, ${projectId}::uuid, ${reason}) AS j`,
    );
    return rows[0]?.j ?? { project_id: projectId, program_id: null, data_preserved: true };
  }
}
