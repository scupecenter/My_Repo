import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import { DbService } from "../db/db.service";
import { StepUpSettingService } from "./versioned-setting.service";

const putBody = z
  .object({
    enabled: z.boolean(),
    role_codes: z.array(z.string().min(1).max(60)).max(60),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

export interface DashboardFinanceReadersDto {
  enabled: boolean;
  role_codes: string[];
  roles: { code: string; name_en: string; name_ar: string | null }[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Dashboard: who sees the restricted financial summary card (migration 0307, contract 0.15.206, setting
 * dashboard.finance_readers). Every signed-in user reads it. Changing it needs a System Admin or an all-regions delegate of
 * settings edit, a reason, a step-up and If-Match; the database checks the right again, the version, and writes the audit row.
 */
@Injectable()
export class DashboardFinanceService extends StepUpSettingService<DashboardFinanceReadersDto, typeof putBody> {
  constructor(db: DbService, access: AccessService, stepUp: StepUpService) {
    super(db, access, stepUp, {
      schema: putBody,
      read: async (db) => (await db.tx.$queryRaw<{ r: DashboardFinanceReadersDto }[]>(Prisma.sql`SELECT dashboard_finance_readers_state() AS r`))[0]!.r,
      save: async (db, b, etag) => (await db.tx.$queryRaw<{ r: DashboardFinanceReadersDto }[]>(
        Prisma.sql`SELECT admin_set_dashboard_finance_readers(${b.enabled}::boolean, ${b.role_codes}::text[], ${b.reason}::text, ${etag}::int) AS r`))[0]!.r,
    });
  }
}
