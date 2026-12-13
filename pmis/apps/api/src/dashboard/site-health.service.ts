import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { fetchSiteHealthInputs, siteHealthOf } from "../common/site-health";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { siteStageCtes } from "../sites/sites.service";
import { siteHealthQuerySchema } from "./site-health.schema";

type Health = "green" | "amber" | "red" | null;

/**
 * Dashboard site health list (contract 0.15.9999): one colour per site for the dashboard card, worst first. The colour is the shared
 * site health of the thresholds store (Settings > RAG thresholds, the site_* contexts, measured by common/site-health.ts, the same
 * health the sites board and the dashboard region rollup show); null while every site-health context is off or nothing colours the
 * site. Reads need dashboard.view and show only sites of the caller's dashboard regions.
 */
@Injectable()
export class SiteHealthService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /dashboard/site-health */
  async list(_auth: AuthContext, raw: unknown) {
    const regions = await this.access.requireRegions("dashboard", "view");
    const q = parse(siteHealthQuerySchema, raw);
    const search = q.q?.trim() ? `%${q.q.trim().replace(/[\\%_]/g, "\\$&")}%` : null;
    const placed = await this.db.tx.$queryRaw<
      { site_id: string; site_code: string; site_name: string; region_id: number; col: string | null; closed: boolean }[]
    >(Prisma.sql`
      WITH vis AS (
        SELECT s.id, s.site_code, s.name, s.region_id, s.workflow_version_id, s.overall_status::text AS overall_status
        FROM sites s
        WHERE s.is_active AND s.overall_status <> 'cancelled'
          ${regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`}
          ${q.region_id === undefined ? Prisma.empty : Prisma.sql`AND s.region_id = ${q.region_id}::int`}
          ${search === null ? Prisma.empty : Prisma.sql`AND (s.site_code ILIKE ${search} ESCAPE '\' OR s.name ILIKE ${search} ESCAPE '\')`}
      ), ${siteStageCtes()}
      SELECT vis.id::text AS site_id, vis.site_code, vis.name AS site_name, vis.region_id,
        CASE WHEN vis.overall_status = 'completed' OR (coalesce(ss.all_done, false) AND coalesce(ss.has_work, false)) THEN NULL
          ELSE coalesce(ss.cur_stage, (SELECT st.code FROM stage_definitions st WHERE st.workflow_id = vis.workflow_version_id AND st.is_active ORDER BY st.seq LIMIT 1)) END AS col,
        (vis.overall_status = 'completed' OR (coalesce(ss.all_done, false) AND coalesce(ss.has_work, false))) AS closed
      FROM vis LEFT JOIN ss ON ss.site_id = vis.id`);
    const open = placed.filter((x) => !x.closed && x.col !== null);
    const sh = await fetchSiteHealthInputs(this.db.tx, open.map((x) => ({ id: x.site_id, col: x.col! })), undefined, { healthOnly: true });
    const RANK: Record<string, number> = { red: 0, amber: 1, green: 2 };
    const all = placed
      .map((x) => ({
        site_id: x.site_id,
        site_code: x.site_code,
        site_name: x.site_name,
        region_id: x.region_id,
        health: (x.closed || x.col === null ? null : siteHealthOf(sh, x.site_id)) as Health,
      }))
      .sort((a, b) => (RANK[a.health ?? ""] ?? 3) - (RANK[b.health ?? ""] ?? 3) || a.site_code.localeCompare(b.site_code));
    const counts = {
      green: all.filter((x) => x.health === "green").length,
      amber: all.filter((x) => x.health === "amber").length,
      red: all.filter((x) => x.health === "red").length,
      unscored: all.filter((x) => x.health === null).length,
    };
    const filtered = q.health === undefined ? all : all.filter((x) => x.health === q.health);
    return { total: filtered.length, counts, items: filtered.slice(q.offset, q.offset + q.limit) };
  }
}
