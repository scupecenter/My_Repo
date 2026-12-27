import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { ragColour } from "../common/rag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { DashboardCacheService, dashboardCacheTtlMs, decimalFigureOrNull } from "./dashboard-cache.service";
import { portfolioAssignSchema, portfolioCreateSchema, portfolioPutSchema } from "./portfolio.schema";

interface PortfolioRow {
  id: string;
  code: string;
  name_en: string;
  name_ar: string | null;
  is_active: boolean;
  project_codes: string[] | null;
}

type Json = Record<string, unknown>;


/** The figure fields of a rollup row, declared number|null in the contract. */
const FIGURE_KEYS = new Set(["progress_pct", "planned_pct", "spi"]);

/** One figure as the contract declares it: a finite number, or null when nothing was measured. The jsonb answer
 * can carry a figure as a Prisma Decimal, its stripped {d, e, s} shape, or a numeric string depending on the path
 * it took (direct read, cache); all are the same figure and must reach the caller as a number, never as an object
 * or a string. A measured figure is never turned into null by its shape. */
function figureOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const n = Number(value);
    return value.trim() !== "" && Number.isFinite(n) ? n : null;
  }
  const decimal = decimalFigureOrNull(value);
  if (decimal !== null) return decimal;
  if (typeof value === "object") {
    const text = String(value).trim();
    const n = Number(text);
    return text !== "" && Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Every figure field of a rollup answer (project, region, best/worst site, portfolio, best/worst project)
 * normalized over a copy, so the project and portfolio layers can never disagree on a figure's type. */
function normalizeFigures<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => normalizeFigures(v)) as T;
  if (value !== null && typeof value === "object") {
    const out: Json = {};
    for (const [k, v] of Object.entries(value as Json)) {
      out[k] = FIGURE_KEYS.has(k) ? figureOrNull(v) : normalizeFigures(v);
    }
    return out as T;
  }
  return value;
}

interface SettingJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface RagContext {
  code: string;
  enabled: boolean;
  green: number;
  amber: number;
  direction: "higher" | "lower";
}
type RagThresholds = RagContext;

/**
 * N-133 (contract 0.15.2003): the portfolio rollup. One layer above the project: the figures of every project (the sites of
 * `sites.project_id`), per region inside it, and its best and worst site. The numbers come from portfolio_rollup (migration
 * 2640), which computes the dashboard's weighted math over the sites of the caller's dashboard regions, so nobody sees a site
 * outside their scope. The screen and the hub tile stay hidden until an admin turns the setting `dashboard.portfolio` on
 * (nothing changes on deploy); while it is off the rollup answers 404.
 *
 * The RAG of a project is coloured by the unified RAG engine (ENG-19, context `progress_spi`) and stays null until an
 * admin turns that context on in Settings > RAG thresholds.
 *
 * P-03 (contract 0.15.9343): the portfolio layer above the project. A portfolio groups projects; the one
 * portfolio model is pmo_portfolios (#3913) and project_portfolios is its consumer/adapter (migration 9343/9643); the
 * portfolio rollup reuses the project figures of portfolio_rollup verbatim and rolls them one layer up, so the dashboard,
 * the project rollup and the portfolio rollup can never disagree. The grid (#3096) reads GET /project-portfolios/rollup.
 */
@Injectable()
export class PortfolioService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly cache: DashboardCacheService,
  ) {}

  /** GET /settings/dashboard/portfolio */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>`SELECT portfolio_json() AS j`;
    return this.settingDto(r[0]!.j);
  }

  /** PUT /settings/dashboard/portfolio */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(portfolioPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_portfolio(${JSON.stringify({ enabled: b.enabled })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.settingDto(r[0]!.j);
  }

  /**
   * The explicit aggregation contract (12085): reference date and metric
   * definition version are resolved once, named in the answer, and passed
   * to the rollup door as values (never NULL). A caller-supplied version
   * that is not the version in force is not silently honoured: the answer
   * declares the difference reason, so board and detail for the same user,
   * membership, date and version always reconcile.
   */
  private async rollupContract(refDate?: string, definitionVersion?: number) {
    if (refDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(refDate)) {
      throw problems.validation([{ path: "/ref_date", code: "invalid", message: "ref_date is YYYY-MM-DD." }]);
    }
    if (definitionVersion !== undefined
      && (!Number.isInteger(definitionVersion) || definitionVersion < 1)) {
      throw problems.validation([{ path: "/definition_version", code: "invalid", message: "definition_version is a positive integer." }]);
    }
    const rows = await this.db.tx.$queryRaw<{ ref_date: string; definition_version: number }[]>(
      Prisma.sql`SELECT coalesce(${refDate ?? null}::date, public.cal_today())::text AS ref_date,
                        public.pmo_metric_definition_version() AS definition_version`,
    );
    const current = rows[0]!.definition_version;
    return {
      refDate: rows[0]!.ref_date,
      definitionVersion: current,
      requestedDefinitionVersion: definitionVersion ?? current,
      differenceReason: definitionVersion !== undefined && definitionVersion !== current
        ? `definition_version_mismatch: requested ${definitionVersion}, in force ${current}`
        : null,
    };
  }

  /** GET /portfolio/rollup */
  async rollup(refDate?: string, definitionVersion?: number) {
    const regions = await this.access.requireRegions("dashboard", "view");
    await this.requireEnabled();
    const contract = await this.rollupContract(refDate, definitionVersion);
    const key = createHash("sha256")
      .update(JSON.stringify(["portfolio", regions, await this.memberProjectIds(),
        contract.refDate, contract.definitionVersion]))
      .digest("hex");
    const { value } = await this.cache.getOrLoad(key, await dashboardCacheTtlMs(this.db), async () => {
      // portfolio_rollup_run builds the dashboard temp tables for the caller's regions, then rolls up (the application role cannot call the builders itself)
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
        Prisma.sql`SELECT portfolio_rollup_run(${contract.refDate}::date, ${regions}::int[]) AS r`,
      );
      return rows[0]!.r;
    });
    const rag = await this.ragThresholds();
    const accountability = await this.accountability();
    const projects = normalizeFigures((value.projects ?? []) as Json[]).map((p) => {
      const id = (p.project as Json | null)?.id;
      const a = typeof id === "string" ? accountability.get(id) : undefined;
      return {
        ...p,
        rag: this.ragFor(figureOrNull(p.spi), rag),
        // Accountable owner person, delivery team and go-live date (9647 columns);
        // unset stays null and is never invented.
        owner: a?.owner ?? null,
        team_code: a?.team_code ?? null,
        go_live_date: a?.go_live_date ?? null,
      };
    });
    return {
      ...value, projects,
      ref_date: contract.refDate,
      definition_version: contract.definitionVersion,
      reconciliation: {
        ref_date: contract.refDate,
        definition_version: contract.definitionVersion,
        requested_definition_version: contract.requestedDefinitionVersion,
        difference_reason: contract.differenceReason,
        excluded_projects: value.excluded_projects ?? [],
      },
    };
  }

  /** Owner/team/go-live per project the caller may see (the projects read policy scopes the rows). Read fresh, outside the rollup cache. */
  private async accountability(): Promise<Map<string, { owner: { id: string; display_name: string } | null; team_code: string | null; go_live_date: string | null }>> {
    const rows = await this.db.tx.$queryRaw<
      { id: string; owner_id: string | null; owner_name: string | null; team_code: string | null; go_live_date: string | null }[]
    >`SELECT p.id::text AS id, p.owner_user_id::text AS owner_id, u.display_name AS owner_name,
             p.team_code, p.go_live_date::text AS go_live_date
        FROM projects p LEFT JOIN users u ON u.id = p.owner_user_id`;
    return new Map(
      rows.map((r) => [
        r.id,
        {
          owner: r.owner_id ? { id: r.owner_id, display_name: r.owner_name ?? "" } : null,
          team_code: r.team_code,
          go_live_date: r.go_live_date,
        },
      ]),
    );
  }

  /** GET /project-portfolios: every portfolio with the codes of its projects (P-03, contract 0.15.9343). */
  async listPortfolios() {
    const regions = await this.access.requireRegions("portfolio", "view");
    await this.requireEnabled();
    // P-L22: a project code is listed only when the caller can see one of its sites (all regions: every project)
    const rows = await this.db.tx.$queryRaw<PortfolioRow[]>`
      SELECT pf.id, pf.code, pf.name_en, pf.name_ar, pf.is_active,
        (SELECT coalesce(jsonb_agg(p.code ORDER BY p.code), '[]'::jsonb)
         FROM project_portfolio_projects pp JOIN projects p ON p.id = pp.project_id
         WHERE pp.portfolio_id = pf.id
           AND (${regions}::int[] IS NULL OR EXISTS (SELECT 1 FROM sites s WHERE s.project_id = p.id AND s.region_id = ANY(${regions}::int[])))) AS project_codes
      FROM project_portfolios pf ORDER BY pf.code`;
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      name_en: r.name_en,
      name_ar: r.name_ar,
      is_active: r.is_active,
      project_codes: r.project_codes ?? [],
    }));
  }

  /** GET /project-portfolios/rollup: the same figures rolled one layer up, per portfolio (P-03, contract 0.15.9343). */
  async portfoliosRollup(refDate?: string, definitionVersion?: number) {
    const regions = await this.access.requireRegions("portfolio", "view");
    await this.requireEnabled();
    const contract = await this.rollupContract(refDate, definitionVersion);
    const key = createHash("sha256")
      .update(JSON.stringify(["portfolios", regions, await this.memberProjectIds(),
        contract.refDate, contract.definitionVersion]))
      .digest("hex");
    const { value } = await this.cache.getOrLoad(key, await dashboardCacheTtlMs(this.db), async () => {
      // portfolios_rollup_run builds the dashboard temp tables for the caller's regions (taken in the database, P-L22), then rolls up (pmis_app cannot call the builders itself)
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
        Prisma.sql`SELECT portfolios_rollup_run(${contract.refDate}::date, ${regions}::int[]) AS r`,
      );
      return rows[0]!.r;
    });
    const rag = await this.ragThresholds();
    const portfolios = normalizeFigures((value.portfolios ?? []) as Json[]).map((p) => ({
      ...p,
      rag: this.ragFor(figureOrNull(p.spi), rag),
    }));
    return {
      ...value, portfolios, unassigned: normalizeFigures((value as Json).unassigned ?? null),
      ref_date: contract.refDate,
      definition_version: contract.definitionVersion,
      reconciliation: {
        ref_date: contract.refDate,
        definition_version: contract.definitionVersion,
        requested_definition_version: contract.requestedDefinitionVersion,
        difference_reason: contract.differenceReason,
        excluded_projects: (value as Json).excluded_projects ?? [],
      },
    };
  }

  /** POST /project-portfolios: make a portfolio (P-03, contract 0.15.9343). */
  async createPortfolio(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(portfolioCreateSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_create_portfolio(${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /project-portfolios/assign: put a project in a portfolio, or take it out (P-03, contract 0.15.9343). */
  async assignProject(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(portfolioAssignSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_assign_project_portfolio(${b.project_id}::uuid, ${b.portfolio_code}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** The rollup and the portfolio list answer 404 while the hub setting is off. */
  private async requireEnabled(): Promise<void> {
    const s = await this.db.tx.$queryRaw<{ j: SettingJson }[]>`SELECT portfolio_json() AS j`;
    if (!s[0]!.j.enabled) throw problems.notFound("The portfolio rollup is off.");
  }

  /** The projects this caller may see (the projects read policy: members and System Admins). The rollup hides the others, so the cache is keyed by them. */
  private async memberProjectIds(): Promise<string[]> {
    const r = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM projects ORDER BY id`;
    return r.map((x) => x.id);
  }

  /** ENG-19: the resolved `progress_spi` context of the unified RAG engine, or null while no admin has turned it on. */
  private async ragThresholds(): Promise<RagThresholds | null> {
    const r = await this.db.tx.$queryRaw<{ j: RagContext[] }[]>`SELECT rag_contexts_resolved() AS j`;
    const c = (r[0]!.j ?? []).find((i) => i.code === "progress_spi");
    return c && c.enabled ? c : null;
  }

  /** The one place a project's RAG is decided: the shared engine `rag_colour` semantics (higher is better), none maps to null. */
  private ragFor(spi: number | null, t: RagThresholds | null): "green" | "amber" | "red" | null {
    if (!t || spi == null) return null;
    const colour = ragColour(spi, t.green, t.amber, t.direction);
    return colour === "none" ? null : colour;
  }

  private async settingDto(j: SettingJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j.enabled, version: j.version, updated_at: j.updated_at, updated_by };
  }
}
