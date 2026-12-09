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
    enabled: z.boolean(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

export interface DashboardEvmDto {
  enabled: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Dashboard: the switch of the earned value cost indicators CPI and CV (N-129, migration 3180, contract 0.15.3180,
 * setting dashboard.evm). Off by default. Every signed-in user reads the state. Changing it needs a System Admin or an
 * all-regions delegate of settings edit, a reason, a step-up and If-Match; the database checks the right again, the version,
 * and writes the audit row. The indicators themselves are computed in dashboard-extras.service.ts.
 */
@Injectable()
export class DashboardEvmService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async one(sql: Prisma.Sql): Promise<DashboardEvmDto> {
    const rows = await this.db.tx.$queryRaw<{ r: DashboardEvmDto }[]>(sql);
    return rows[0]!.r;
  }

  /** GET /settings/dashboard-evm */
  get(): Promise<DashboardEvmDto> {
    return this.one(Prisma.sql`SELECT dashboard_evm_state() AS r`);
  }

  /** PUT /settings/dashboard-evm */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DashboardEvmDto> {
    const b = parse(putBody, raw);
    await this.access.requireAdmin("settings", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(
      Prisma.sql`SELECT admin_set_dashboard_evm(${b.enabled}::boolean, ${b.reason}::text, ${etag}::int) AS r`,
    );
  }
}
