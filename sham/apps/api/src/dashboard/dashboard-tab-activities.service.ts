import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { tabActivitiesPutSchema } from "./dashboard-tab-activities.schema";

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
export class DashboardTabActivitiesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: TabActivitiesJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, cw: j.cw, te: j.te, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/dashboard/tab-activities */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: TabActivitiesJson }[]>`SELECT dash_tab_activities_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/dashboard/tab-activities */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(tabActivitiesPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: TabActivitiesJson }[]>(Prisma.sql`
      SELECT admin_save_dash_tab_activities(${JSON.stringify(b.cw)}::jsonb, ${JSON.stringify(b.te)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
