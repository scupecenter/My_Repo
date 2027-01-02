import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { siteComplexityPutSchema } from "./dashboard-site-complexity.schema";
import { VersionedSettingService } from "./versioned-setting.service";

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
export class DashboardSiteComplexityService extends VersionedSettingService<SiteComplexityJson, typeof siteComplexityPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: siteComplexityPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: SiteComplexityJson }[]>`SELECT dash_site_complexity_weighting_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: SiteComplexityJson }[]>(Prisma.sql`
        SELECT admin_save_dash_site_complexity_weighting(${b.enabled}::boolean, ${b.min_coefficient ?? null}::numeric, ${b.max_coefficient ?? null}::numeric, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: j => ({ enabled: j.enabled, min_coefficient: Number(j.min_coefficient), max_coefficient: Number(j.max_coefficient) }),
    });
  }
}
