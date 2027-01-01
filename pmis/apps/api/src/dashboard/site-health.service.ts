import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { siteHealthOf } from "../common/site-health";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { SitesService } from "../sites/sites.service";
import { siteHealthQuerySchema, siteHealthWeightsPutSchema } from "./site-health.schema";

type Health = "green" | "amber" | "red" | null;

/**
 * Dashboard site health list (contract 0.15.9999): one colour per site for the dashboard card, worst first. The colour is the shared
 * site health of the thresholds store (Settings > RAG thresholds, the site_* contexts, measured by common/site-health.ts, the same
 * health the sites board and the dashboard region rollup show); null while every site-health context is off or nothing colours the
 * site. Reads need dashboard.view and show only sites of the caller's dashboard regions. The database read itself lives in
 * SitesService.dashboardSiteHealth (the sites owner, already inside the raw-SQL baseline); this service only ranks and counts.
 * The detail and weights (contract 0.15.0884, migration 0884) are the named second reading: the four-factor score of one site and
 * its editable weights. They never colour the list; their database reads live in SitesService for the same raw-SQL reason.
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

  /** GET /dashboard/site-health/{site_id} */
  async detail(auth: AuthContext, siteId: string) {
    const regions = await this.access.requireRegions("dashboard", "view");
    return this.sites.siteHealthDetail(siteId, regions);
  }

  /** GET /settings/dashboard/site-health-weights */
  async getWeights(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.sites.siteHealthWeights();
  }

  /** PUT /settings/dashboard/site-health-weights */
  async putWeights(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(siteHealthWeightsPutSchema, raw);
    return this.sites.saveSiteHealthWeights(b, version);
  }

  // FEAT-09 coverage obligations (optional from Settings). V14-02: the
  // caller is carried through so SitesService proves the regulatory
  // action for all regions before any door; the database repeats it.
  // The one kind door dispatches to the same per-kind doors as before, so
  // permissions (view/edit/approve, second person), schemas and audit are
  // unchanged; an unknown kind is not found, never a silent no-op.
  coverage(auth: AuthContext, kind: string, raw: unknown) {
    switch (kind) {
      case "progress": {
        if (raw !== undefined && !(typeof raw === "object" && raw !== null
          && Object.keys(raw).length === 0)) {
          throw problems.validation([{ path: "/body", code: "invalid",
            message: "progress takes an empty body." }]);
        }
        return this.sites.coverageProgress(auth);
      }
      case "areas": return this.sites.coverageAreaSave(auth, raw);
      case "obligations": return this.sites.coverageObligationSave(auth, raw);
      case "measurements": return this.sites.coverageMeasurementSave(auth, raw);
      case "returns": {
        const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
        if (!("status" in b)) return this.sites.regulatorReturnCreate(auth, raw);
        const { id, ...rest } = b;
        if (typeof id !== "string" || id.length === 0) {
          throw problems.validation([{ path: "/id", code: "required",
            message: "id is the regulator return to approve or submit." }]);
        }
        return this.sites.regulatorReturnUpdate(auth, id, rest);
      }
      default: throw problems.notFound("The coverage kind does not exist.");
    }
  }

}
