import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { tabActivitiesPutSchema } from "./dashboard-tab-activities.schema";
import { VersionedSettingService } from "./versioned-setting.service";

interface TabActivitiesJson {
  cw: string[];
  te: string[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Contract 0.15.1220: the Project Status activities the CW and TE dashboard tabs count (setting dashboard.tab_activities). Reads need dashboard.view. The write
 * goes through admin_save_dash_tab_activities (admin.settings edit for all regions, reason, If-Match, audited).
 */
@Injectable()
export class DashboardTabActivitiesService extends VersionedSettingService<TabActivitiesJson, typeof tabActivitiesPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: tabActivitiesPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: TabActivitiesJson }[]>`SELECT dash_tab_activities_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: TabActivitiesJson }[]>(Prisma.sql`
        SELECT admin_save_dash_tab_activities(${JSON.stringify(b.cw)}::jsonb, ${JSON.stringify(b.te)}::jsonb, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: j => ({ cw: j.cw, te: j.te }),
    });
  }
}
