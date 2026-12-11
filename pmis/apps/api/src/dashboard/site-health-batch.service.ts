import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { oneParam } from "../common/query";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";
import { DashboardService } from "./dashboard.service";

interface RollupRegion {
  region_id: number;
  region_name: string | null;
  region_name_ar: string | null;
  sites_total: number | null;
  score: number | null;
  band: string | null;
}

interface Rollup {
  score: number | null;
  band: string | null;
  bands: { green: number; amber: number } | null;
  components: unknown[];
  formula_version: number | null;
  draft_factors: string[];
  by_region: RollupRegion[];
  portfolio_score: number | null;
  computed_at: string;
}

interface LatestRow {
  party_id: string;
  has_score: boolean;
  total: number | null;
  band: string | null;
  period: string | null;
  previous_total: number | null;
  direction: string;
  delta: number | null;
  rank: number | null;
  rank_of: number | null;
}

/**
 * C5-11 (v2, migration 10545): the health badge in the site and company
 * lists (R2-15b), via ONE aggregate endpoint per page — never one request
 * per row. One source, one number: a site's badge is the dashboard rollup's
 * own region score (DashboardService.health, M5-6), and a company's badge is
 * its latest FROZEN monthly company score (K7, migration 1181), so the list
 * badge can never disagree with the chip or the ranking. A site has no
 * direction here: C5-10's history tables do not exist on this branch, and
 * the batch must not invent a previous score; the batch can read
 * site_health_history for the site direction once C5-10 lands.
 */
@Injectable()
export class BatchHealthService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly dashboard: DashboardService,
  ) {}

  /** GET /dashboard/site-health/batch?kind=site|company&ids=<comma-separated uuids, 1-100> */
  async batch(auth: AuthContext, q: Record<string, unknown>) {
    const kind = oneParam(q, "kind");
    if (kind !== "site" && kind !== "company") {
      throw problems.validation([{ path: "/kind", code: "invalid", message: "kind is site or company." }]);
    }
    const raw = oneParam(q, "ids");
    if (!raw) {
      throw problems.validation([{ path: "/ids", code: "required", message: "ids is a comma-separated list of ids." }]);
    }
    const ids = [...new Set(raw.split(",").map((x) => x.trim()).filter(Boolean))];
    if (ids.length === 0 || ids.length > 100) {
      throw problems.validation([{ path: "/ids", code: "invalid", message: "ids is 1 to 100 ids." }]);
    }
    for (const id of ids) parse(uuidSchema, id);
    return kind === "site" ? this.batchSites(auth, ids) : this.batchCompanies(auth, ids);
  }

  private async batchSites(auth: AuthContext, ids: string[]) {
    // One rollup read for the whole page; the call itself enforces the
    // dashboard right and the region scope.
    const h = (await this.dashboard.health(auth, {})) as unknown as Rollup;
    const rows = await this.db.tx.$queryRaw<{ id: string; region_id: number | null }[]>(
      Prisma.sql`SELECT id::text AS id, region_id FROM sites WHERE id = ANY(${ids}::uuid[])`,
    );
    const regionBySite = new Map(rows.map((r) => [r.id, r.region_id]));
    const scope = await this.access.regions("sites", "view");
    const byRegion = new Map(h.by_region.map((r) => [r.region_id, r]));
    const items = ids.map((id) => {
      const regionId = regionBySite.get(id) ?? null;
      // A site the caller may not see, or whose region has no score, reports
      // no score — never revealed, never a grey misleading chip.
      if (regionId === null || (scope !== null && !scope.includes(regionId))) {
        return { id, has_score: false, score: null, band: null, previous_score: null, direction: "none", delta: null, computed_at: h.computed_at };
      }
      const region = byRegion.get(regionId);
      if (!region || region.score === null || !region.band) {
        return { id, has_score: false, score: null, band: null, previous_score: null, direction: "none", delta: null, computed_at: h.computed_at };
      }
      return { id, has_score: true, score: region.score, band: region.band, previous_score: null, direction: "none", delta: null, computed_at: h.computed_at };
    });
    return { kind: "site", computed_at: h.computed_at, items };
  }

  private async batchCompanies(auth: AuthContext, ids: string[]) {
    await this.access.requireModuleView(auth, "contractors");
    const rows = await this.db.tx.$queryRaw<{ j: LatestRow[] }[]>(
      Prisma.sql`SELECT company_score_latest_json(${ids}::uuid[]) AS j`,
    );
    const byId = new Map((rows[0]?.j ?? []).map((r) => [r.party_id, r]));
    const items = ids.map((id) => {
      const r = byId.get(id);
      if (!r || !r.has_score) {
        return { id, has_score: false, score: null, band: null, previous_score: null, direction: "none", delta: null, period: null, rank: null, rank_of: null };
      }
      return { id, has_score: true, score: r.total, band: r.band, previous_score: r.previous_total, direction: r.direction, delta: r.delta, period: r.period, rank: r.rank, rank_of: r.rank_of };
    });
    return { kind: "company", computed_at: null, items };
  }
}
