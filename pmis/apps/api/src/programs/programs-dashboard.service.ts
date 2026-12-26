import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { PortfolioService } from "../dashboard/portfolio.service";
import { parseDocumentRef } from "../engines/document-esign";
import type { AuthorityMatrix } from "../pmo-governance/authority-matrix.rules";
import { programEscalationSchema, programUnlinkSchema } from "./programs-dashboard.schema";
import {
  canEscalateProgram, canSeeProgram, portfolioProgramsView, programEscalation,
  programPlatformScope, rollupProgram,
  type ProgramAssignment, type ProgramPosition, type ProgramProjectFigure, type ProgramRef,
} from "./programs-dashboard.rules";

type Json = Record<string, unknown>;

/**
 * Programs part 2 service. Consumes the part 1 core contract
 * (feat/programs-core): `programs` (id, code, name_en, name_ar, status),
 * `projects.program_id` nullable, `program_assignments`
 * (program_id, user_id, position) with PROGRAM_MANAGER / PROGRAM_DIRECTOR /
 * PROGRAM_COORDINATOR, FORCE RLS on every program-scoped row. Until that
 * core is unioned in, every endpoint answers 404 `not_found` naming the
 * missing core instead of inventing a parallel table or position.
 *
 * Figures come from the one dashboard engine (PortfolioService.rollup);
 * this service only groups them by program and rolls them up. Portfolio
 * totals count each project once, from projects.
 */
@Injectable()
export class ProgramsDashboardService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly portfolio: PortfolioService,
  ) {}

  private async requireCore(): Promise<void> {
    const rows = await this.db.tx.$queryRaw<{ core: boolean }[]>`
      SELECT (to_regclass('public.programs') IS NOT NULL
        AND to_regclass('public.program_assignments') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'projects'
            AND column_name = 'program_id')) AS core`;
    if (!rows[0]?.core) {
      throw problems.notFound(
        "Programs core (part 1, feat/programs-core) is not merged yet; "
        + "this dashboard needs its programs table, projects.program_id and positions.");
    }
  }

  private async assignments(auth: AuthContext): Promise<ProgramAssignment[]> {
    const rows = await this.db.tx.$queryRaw<{ program_id: string; position: string }[]>(
      Prisma.sql`SELECT program_id::text AS program_id, position
        FROM program_assignments WHERE user_id = ${auth.user.id}::uuid`,
    );
    return rows.map((r) => ({
      program_id: r.program_id, position: r.position as ProgramPosition,
    }));
  }

  private async programs(): Promise<ProgramRef[]> {
    // FORCE RLS on programs scopes the rows to the caller; the assignment
    // filter in the caller of this method mirrors it, never widens it.
    return this.db.tx.$queryRaw<ProgramRef[]>`
      SELECT id::text AS id, code, name_en, name_ar, status
      FROM programs ORDER BY code`;
  }

  /** Project figures from the dashboard engine, joined to program_id. */
  private async figures(): Promise<ProgramProjectFigure[]> {
    const rollup = await this.portfolio.rollup() as Json;
    const byId = new Map<string, Json>();
    for (const p of (rollup.projects ?? []) as Json[]) {
      const project = p.project as Json | null;
      if (project && typeof project.id === "string") byId.set(project.id, p);
    }
    const rows = await this.db.tx.$queryRaw<{
      id: string; code: string; name_en: string; name_ar: string | null;
      program_id: string | null;
    }[]>`SELECT id::text AS id, code, name_en, name_ar, program_id::text AS program_id
        FROM projects ORDER BY code`;
    const extra = await this.extraFigures();
    return rows.map((r) => {
      const p = byId.get(r.id);
      const e = extra.get(r.id);
      const figure = (k: string): number | null =>
        typeof p?.[k] === "number" ? (p[k] as number) : null;
      return {
        project_id: r.id, program_id: r.program_id,
        code: r.code, name_en: r.name_en, name_ar: r.name_ar,
        sites: typeof p?.sites === "number" ? p.sites : 0,
        progress_pct: figure("progress_pct"),
        planned_pct: figure("planned_pct"),
        spi: figure("spi"),
        budget_capex_planned: e?.budget_capex_planned ?? null,
        budget_capex_actual: e?.budget_capex_actual ?? null,
        budget_opex_planned: e?.budget_opex_planned ?? null,
        budget_opex_actual: e?.budget_opex_actual ?? null,
        risks_open: e?.risks_open ?? 0,
        issues_open: e?.issues_open ?? 0,
        pac_done: e?.pac_done ?? 0, pac_total: e?.pac_total ?? 0,
        dlp_open: e?.dlp_open ?? 0,
        fac_done: e?.fac_done ?? 0, fac_total: e?.fac_total ?? 0,
        om_sites_ready: e?.om_sites_ready ?? null,
        om_sites_total: e?.om_sites_total ?? null,
        benefits_planned: e?.benefits_planned ?? null,
        benefits_realized: e?.benefits_realized ?? null,
      };
    });
  }

  /**
   * Optional per-project aggregates (budget CAPEX/OPEX, open risks/issues,
   * PAC/DLP/FAC, O&M readiness, pmo-benefits) read only when the owning
   * carrier's table and columns are present; absent carriers report
   * null/0 and are named in `sources`, never invented.
   */
  private async extraFigures(): Promise<Map<string, Partial<ProgramProjectFigure>>> {
    const out = new Map<string, Partial<ProgramProjectFigure>>();
    const merge = (id: string, patch: Partial<ProgramProjectFigure>) =>
      out.set(id, { ...(out.get(id) ?? {}), ...patch });
    const has = async (table: string, columns: string[]): Promise<boolean> => {
      const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>(
        Prisma.sql`SELECT (to_regclass(${`public.${table}`}) IS NOT NULL AND (
          SELECT count(*) FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = ${table}
            AND column_name = ANY(${columns}::text[])) = ${columns.length}) AS ok`,
      );
      return rows[0]?.ok === true;
    };
    if (await has("pmo_benefits", ["project_id", "planned_amount", "realized_amount"])) {
      const rows = await this.db.tx.$queryRaw<{ id: string; planned: number; realized: number }[]>`
        SELECT project_id::text AS id,
          coalesce(sum(planned_amount), 0)::float8 AS planned,
          coalesce(sum(realized_amount), 0)::float8 AS realized
        FROM pmo_benefits WHERE project_id IS NOT NULL GROUP BY project_id`;
      for (const r of rows) merge(r.id, { benefits_planned: r.planned, benefits_realized: r.realized });
    }
    if (await has("project_budgets", ["project_id", "capex_planned", "capex_actual", "opex_planned", "opex_actual"])) {
      const rows = await this.db.tx.$queryRaw<Record<string, number | string>[]>`
        SELECT project_id::text AS id,
          coalesce(sum(capex_planned), 0)::float8 AS capex_planned,
          coalesce(sum(capex_actual), 0)::float8 AS capex_actual,
          coalesce(sum(opex_planned), 0)::float8 AS opex_planned,
          coalesce(sum(opex_actual), 0)::float8 AS opex_actual
        FROM project_budgets GROUP BY project_id`;
      for (const r of rows) merge(String(r.id), {
        budget_capex_planned: Number(r.capex_planned), budget_capex_actual: Number(r.capex_actual),
        budget_opex_planned: Number(r.opex_planned), budget_opex_actual: Number(r.opex_actual),
      });
    }
    for (const [table, key] of [["risks", "risks_open"], ["issues", "issues_open"]] as const) {
      if (await has(table, ["project_id", "status"])) {
        const rows = await this.db.tx.$queryRaw<{ id: string; n: number }[]>(
          Prisma.sql`SELECT project_id::text AS id, count(*)::int AS n FROM ${Prisma.raw(table)}
            WHERE project_id IS NOT NULL
              AND status NOT IN ('closed', 'resolved', 'cancelled', 'complete')
            GROUP BY project_id`,
        );
        for (const r of rows) merge(r.id, { [key]: r.n } as Partial<ProgramProjectFigure>);
      }
    }
    if (await has("site_acceptance", ["project_id", "pac_done", "pac_total", "dlp_open", "fac_done", "fac_total"])) {
      const rows = await this.db.tx.$queryRaw<Record<string, number | string>[]>`
        SELECT project_id::text AS id,
          coalesce(sum(pac_done), 0)::int AS pac_done, coalesce(sum(pac_total), 0)::int AS pac_total,
          coalesce(sum(dlp_open), 0)::int AS dlp_open,
          coalesce(sum(fac_done), 0)::int AS fac_done, coalesce(sum(fac_total), 0)::int AS fac_total
        FROM site_acceptance GROUP BY project_id`;
      for (const r of rows) merge(String(r.id), {
        pac_done: Number(r.pac_done), pac_total: Number(r.pac_total), dlp_open: Number(r.dlp_open),
        fac_done: Number(r.fac_done), fac_total: Number(r.fac_total),
      });
    }
    if (await has("om_site_readiness", ["project_id", "sites_ready", "sites_total"])) {
      const rows = await this.db.tx.$queryRaw<{ id: string; ready: number; total: number }[]>`
        SELECT project_id::text AS id,
          coalesce(sum(sites_ready), 0)::int AS ready,
          coalesce(sum(sites_total), 0)::int AS total
        FROM om_site_readiness GROUP BY project_id`;
      for (const r of rows) merge(r.id, { om_sites_ready: r.ready, om_sites_total: r.total });
    }
    return out;
  }

  /** GET /programs/portfolio: programs beside standalone projects and O&M scope. */
  async portfolioView(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    const [assignments, programs, figures] = await Promise.all([
      this.assignments(auth), this.programs(), this.figures(),
    ]);
    const visible = programs.filter((p) => canSeeProgram(assignments, p.id));
    const visibleIds = new Set(visible.map((p) => p.id));
    // A project of a program the caller cannot see never leaks its figures:
    // it is excluded entirely, not relabelled standalone.
    const scoped = figures.filter(
      (f) => f.program_id === null || visibleIds.has(f.program_id));
    return {
      ...portfolioProgramsView(visible, scoped),
      scope: { standalone: "program_id IS NULL", om_included_when_present: true },
    };
  }

  /** GET /programs/:id/dashboard: rollup of that program's projects only. */
  async dashboard(auth: AuthContext, programId: string) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    const assignments = await this.assignments(auth);
    if (!canSeeProgram(assignments, programId)) throw problems.notFound();
    const program = (await this.programs()).find((p) => p.id === programId);
    if (!program) throw problems.notFound();
    const projects = (await this.figures()).filter((f) => f.program_id === programId);
    return {
      program, projects, rollup: rollupProgram(projects),
      platform: programPlatformScope(programId),
    };
  }

  /** GET /programs/:id/platform-scope: shared services on program scope. */
  async platformScope(auth: AuthContext, programId: string) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    if (!canSeeProgram(await this.assignments(auth), programId)) throw problems.notFound();
    return programPlatformScope(programId);
  }

  /**
   * POST /programs/:id/escalations: cross-project / resource / budget /
   * benefits-risk conflicts into the existing steering committee (12340)
   * with scope_type='program' + program_id; the authority matrix (12705)
   * decides PMO-inside-tolerance versus committee. No second committee.
   */
  async escalate(auth: AuthContext, programId: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    const assignments = await this.assignments(auth);
    if (!canSeeProgram(assignments, programId)) throw problems.notFound();
    if (!canEscalateProgram(assignments, programId)) {
      throw problems.forbidden("action_forbidden",
        "PROGRAM_COORDINATOR follows up and reports; escalation is manager/director.");
    }
    const { reason, ...body } = parse(programEscalationSchema, raw);
    const stored = await this.db.tx.$queryRaw<{ value: Partial<AuthorityMatrix> | null }[]>`
      SELECT value FROM settings WHERE key = 'governance.authority_matrix'`;
    const routing = programEscalation(programId, body.kind, stored[0]?.value ?? null, {
      amount: body.amount ?? null, currency: body.currency ?? null,
      schedule_delta_days: body.schedule_delta_days ?? null,
    });
    const evidence = body.evidence.map((e) => ({ ...e, ref_kind: parseDocumentRef(e.ref).kind }));
    const rows = await this.db.tx.$queryRaw<{ j: Json }[]>(
      Prisma.sql`SELECT program_steering_escalate(${programId}::uuid,
        ${JSON.stringify({
          ...body, evidence, kind: routing.steering_kind,
          scope_type: routing.scope_type, program_id: routing.program_id,
          authority: routing.authority,
        })}::jsonb, ${reason}) AS j`,
    );
    return { ...routing, submission: rows[0]?.j ?? null };
  }

  /** POST /programs/:id/projects/:projectId/unlink: clears program_id only. */
  async unlink(auth: AuthContext, programId: string, projectId: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.requireCore();
    if (!canEscalateProgram(await this.assignments(auth), programId)) {
      throw problems.forbidden("action_forbidden",
        "Unlinking a project is a program manager/director action.");
    }
    const { reason } = parse(programUnlinkSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: Json }[]>(
      Prisma.sql`SELECT program_project_unlink(${programId}::uuid, ${projectId}::uuid, ${reason}) AS j`,
    );
    return rows[0]?.j ?? { project_id: projectId, program_id: null, data_preserved: true };
  }
}
