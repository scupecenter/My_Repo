import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { dailyPlanCopyPutSchema } from "./daily-plan-copy.schema";

interface FlagJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * ENG-4 (contract 0.15.1473): the option to copy the previous working day's plan into a day as a reviewable draft (setting daily_plan.copy_previous), off by default. This service holds only the
 * option; the copy itself is POST /daily-plans/{date}/regions/{region_id}/copy-previous. The read is open to any signed-in person (it is one on/off value the Daily Plan screen needs to show the button); the write goes through admin_save_dp_copy (admin.settings edit for all regions, reason,
 * If-Match, audited). The copy is allowed to the people who may already add sites to the plan (L1 of the region), never by this option.
 */
@Injectable()
export class DailyPlanCopyService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: FlagJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, enabled: j.enabled, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/daily-plan/copy-previous */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>`SELECT dp_copy_settings_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/daily-plan/copy-previous */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(dailyPlanCopyPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>(Prisma.sql`
      SELECT admin_save_dp_copy(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
