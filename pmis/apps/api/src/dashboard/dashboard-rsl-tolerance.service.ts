import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

const putBody = z
  .object({
    tolerance_db: z.number().min(0.1).max(20),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

export interface DashboardRslToleranceDto {
  tolerance_db: number;
  default_db: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Dashboard: the MW RSL tolerance (migration 9526, contract 0.15.9526, setting dashboard.rsl_tolerance). Default 3 dB. A link whose RSL deviation is
 * more than this many dB from zero counts as outside the tolerance on the dashboard card. Every signed-in user reads it. Changing it needs a System Admin or an
 * all-regions delegate of settings edit, a reason, a step-up and If-Match; the database checks the right again and writes the audit row.
 */
@Injectable()
export class DashboardRslToleranceService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async one(sql: Prisma.Sql): Promise<DashboardRslToleranceDto> {
    const rows = await this.db.tx.$queryRaw<{ r: DashboardRslToleranceDto }[]>(sql);
    return rows[0]!.r;
  }

  /** GET /settings/dashboard-rsl-tolerance */
  get(): Promise<DashboardRslToleranceDto> {
    return this.one(Prisma.sql`SELECT dashboard_rsl_tolerance_state() AS r`);
  }

  /** PUT /settings/dashboard-rsl-tolerance */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DashboardRslToleranceDto> {
    const b = parse(putBody, raw);
    await this.access.requireAdmin("settings", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(
      Prisma.sql`SELECT admin_set_dashboard_rsl_tolerance(${b.tolerance_db}::numeric, ${b.reason}::text, ${etag}::int) AS r`,
    );
  }
}
