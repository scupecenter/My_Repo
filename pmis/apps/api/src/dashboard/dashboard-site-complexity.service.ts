import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { siteComplexityPutSchema } from "./dashboard-site-complexity.schema";

interface SiteComplexityJson {
  enabled: boolean;
  min_coefficient: number;
  max_coefficient: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Contracts 0.15.4682 (DAY1-16) and 0.15.9371 (DAY1-16b: the bounds of the coefficient): the Settings switch of the 0593 site-complexity weighting (setting
 * dashboard.site_complexity_weighting, default on). Reads need dashboard.view. The write goes through
 * admin_save_dash_site_complexity_weighting (admin.settings edit for all regions, reason, If-Match, audited).
 */
@Injectable()
export class DashboardSiteComplexityService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: SiteComplexityJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, enabled: j.enabled, min_coefficient: Number(j.min_coefficient), max_coefficient: Number(j.max_coefficient), updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/dashboard/site-complexity-weighting */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: SiteComplexityJson }[]>`SELECT dash_site_complexity_weighting_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/dashboard/site-complexity-weighting */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(siteComplexityPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SiteComplexityJson }[]>(Prisma.sql`
      SELECT admin_save_dash_site_complexity_weighting(${b.enabled}::boolean, ${b.min_coefficient ?? null}::numeric, ${b.max_coefficient ?? null}::numeric, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
