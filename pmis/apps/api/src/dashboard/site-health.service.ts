import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { siteHealthOf } from "../common/site-health";
import { parse } from "../common/zod";
import { SitesService } from "../sites/sites.service";
import { siteHealthQuerySchema } from "./site-health.schema";

type Health = "green" | "amber" | "red" | null;

/**
 * Dashboard site health list (contract 0.15.9999): one colour per site for the dashboard card, worst first. The colour is the shared
 * site health of the thresholds store (Settings > RAG thresholds, the site_* contexts, measured by common/site-health.ts, the same
 * health the sites board and the dashboard region rollup show); null while every site-health context is off or nothing colours the
 * site. Reads need dashboard.view and show only sites of the caller's dashboard regions. The database read itself lives in
 * SitesService.dashboardSiteHealth (the sites owner, already inside the raw-SQL baseline); this service only ranks and counts.
 */
@Injectable()
export class SiteHealthService {
  constructor(
    private readonly sites: SitesService,
    private readonly access: AccessService,
  ) {}

  /** GET /dashboard/site-health */
  async list(_auth: AuthContext, raw: unknown) {
    const regions = await this.access.requireRegions("dashboard", "view");
    const q = parse(siteHealthQuerySchema, raw);
    const search = q.q?.trim() ? `%${q.q.trim().replace(/[\\%_]/g, "\\$&")}%` : null;
    const { placed, inputs: sh } = await this.sites.dashboardSiteHealth(regions, q.region_id, search);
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
