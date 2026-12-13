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
import { DashboardCacheService } from "./dashboard-cache.service";
import { portfolioPutSchema } from "./portfolio.schema";

type Json = Record<string, unknown>;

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

  /** GET /portfolio/rollup */
  async rollup() {
    const regions = await this.access.requireRegions("dashboard", "view");
    const s = await this.db.tx.$queryRaw<{ j: SettingJson }[]>`SELECT portfolio_json() AS j`;
    if (!s[0]!.j.enabled) throw problems.notFound("The portfolio rollup is off.");
    const key = createHash("sha256")
      .update(JSON.stringify(["portfolio", regions, await this.memberProjectIds()]))
      .digest("hex");
    const { value } = await this.cache.getOrLoad(key, async () => {
      // portfolio_rollup_run builds the dashboard temp tables for the caller's regions, then rolls up (the application role cannot call the builders itself)
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
        Prisma.sql`SELECT portfolio_rollup_run(NULL::date, ${regions}::int[]) AS r`,
      );
      return rows[0]!.r;
    });
    const rag = await this.ragThresholds();
    const accountability = await this.accountability();
    const projects = ((value.projects ?? []) as Json[]).map((p) => {
      const id = (p.project as Json | null)?.id;
      const a = typeof id === "string" ? accountability.get(id) : undefined;
      return {
        ...p,
        rag: this.ragFor(p.spi as number | null, rag),
        // Accountable owner person, delivery team and go-live date (9647 columns);
        // unset stays null and is never invented.
        owner: a?.owner ?? null,
        team_code: a?.team_code ?? null,
        go_live_date: a?.go_live_date ?? null,
      };
    });
    return { ...value, projects };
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
