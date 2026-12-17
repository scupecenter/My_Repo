import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import { DbService } from "../db/db.service";
import { StepUpSettingService } from "./versioned-setting.service";

const putBody = z
  .object({
    manual_override: z.boolean(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

export interface DashboardTargetPolicyDto {
  manual_override: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Dashboard: the target policy (migration 0524, contract 0.15.367, setting dashboard.target_policy). Off by default: the dashboard targets are
 * derived from the scope. On: the typed numbers of Settings > Dashboard apply where set (an exception). Every signed-in user reads it. Changing it needs a
 * System Admin or an all-regions delegate of settings edit, a reason, a step-up and If-Match; the database checks the right again and writes the audit row.
 */
@Injectable()
export class DashboardTargetPolicyService extends StepUpSettingService<DashboardTargetPolicyDto, typeof putBody> {
  constructor(db: DbService, access: AccessService, stepUp: StepUpService) {
    super(db, access, stepUp, {
      schema: putBody,
      read: async (db) => (await db.tx.$queryRaw<{ r: DashboardTargetPolicyDto }[]>(Prisma.sql`SELECT dashboard_target_policy_state() AS r`))[0]!.r,
      save: async (db, b, etag) => (await db.tx.$queryRaw<{ r: DashboardTargetPolicyDto }[]>(
        Prisma.sql`SELECT admin_set_dashboard_target_policy(${b.manual_override}::boolean, ${b.reason}::text, ${etag}::int) AS r`))[0]!.r,
    });
  }
}
