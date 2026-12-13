import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { reportsSettingsPutSchema } from "./reports-settings.schema";

interface ReportsConfigJson {
  config: Record<string, unknown>;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  can_edit: boolean;
}

/**
 * R1-2 (migration 9906, items #677, #837): the Reports settings (Settings > Data > Reports).
 * Reads need reports.view, so every report reader sees the row limit, the default format and what is hidden.
 * The write goes through admin_set_reports_config (admin.settings edit for all regions, reason, If-Match, audited);
 * the database checks the validation rules again, so a delegate gets exactly what was delegated.
 */
@Injectable()
export class ReportsSettingsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async dto(j: ReportsConfigJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`
        SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = {
        id: j.updated_by,
        display_name: u[0]?.display_name ?? "",
        employee_id: u[0]?.employee_id?.trim() ?? null,
      };
    }
    return { config: j.config, version: j.version, updated_at: j.updated_at, updated_by, can_edit: j.can_edit };
  }

  /** GET /settings/reports */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "reports");
    const r = await this.db.tx.$queryRaw<{ j: ReportsConfigJson }[]>`SELECT reports_config_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/reports */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const { reason, ...config } = parse(reportsSettingsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ReportsConfigJson }[]>(Prisma.sql`
      SELECT admin_set_reports_config(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
