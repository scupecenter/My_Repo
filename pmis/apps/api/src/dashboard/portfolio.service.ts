import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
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

interface RagThresholds {
  enabled: boolean;
  green: number;
  amber: number;
}

/**
 * N-133 (contract 0.15.2003): the portfolio rollup. One layer above the project: the figures of every project (the sites of
 * `sites.project_id`), per region inside it, and its best and worst site. The numbers come from portfolio_rollup (migration
 * 2640), which computes the dashboard's weighted math over the sites of the caller's dashboard regions, so nobody sees a site
 * outside their scope. The screen and the hub tile stay hidden until an admin turns the setting `dashboard.portfolio` on
 * (nothing changes on deploy); while it is off the rollup answers 404.
 *
 * The RAG of a project is coloured from the saved SPI thresholds of `dashboard.progress_rag` (0.15.432) and stays null until an
 * admin saves them. ENG-19 seam: when the unified RAG engine exists, `ragFor` is the one place that reads it instead.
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
  async rollup(auth: AuthContext) {
    const regions = await this.access.requireRegions("dashboard", "view");
    const s = await this.db.tx.$queryRaw<{ j: SettingJson }[]>`SELECT portfolio_json() AS j`;
    if (!s[0]!.j.enabled) throw problems.notFound("The portfolio rollup is off.");
    const key = createHash("sha256")
      .update(JSON.stringify(["portfolio", regions]))
      .digest("hex");
    const { value } = await this.cache.getOrLoad(key, async () => {
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>`SELECT portfolio_rollup(NULL::date) AS r`;
      return rows[0]!.r;
    });
    const rag = await this.ragThresholds();
    const projects = ((value.projects ?? []) as Json[]).map((p) => ({
      ...p,
      rag: this.ragFor(p.spi as number | null, rag),
    }));
    return { ...value, projects };
  }

  /** The saved SPI thresholds of dashboard.progress_rag, or null when no admin has turned them on. */
  private async ragThresholds(): Promise<RagThresholds | null> {
    const r = await this.db.tx.$queryRaw<{ j: { items: { code: string; enabled: boolean; green: number; amber: number }[] } }[]>`SELECT progress_rag_json() AS j`;
    const spi = r[0]!.j.items.find((i) => i.code === "spi");
    return spi && spi.enabled ? { enabled: true, green: spi.green, amber: spi.amber } : null;
  }

  /** ENG-19 seam: the one place a project's RAG is decided. Today: the saved SPI thresholds of dashboard.progress_rag. */
  private ragFor(spi: number | null, t: RagThresholds | null): "green" | "amber" | "red" | null {
    if (!t || spi == null) return null;
    if (spi >= t.green) return "green";
    if (spi >= t.amber) return "amber";
    return "red";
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
