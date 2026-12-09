import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { pasteLimitPutSchema } from "./paste-limit.schema";

interface MaxCellsJson {
  max_cells: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * R3-4 (contract 0.15.1721): the most cells one paste or fill in a table may write (setting ui.paste_max_cells, 50 to 5000, default 500). Any signed-in person may read it
 * (the table needs it; it carries no data about records). The write goes through admin_save_paste_limit (admin.settings edit for all regions, reason, If-Match, audited).
 */
@Injectable()
export class PasteLimitService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: MaxCellsJson) {
    let updated_by: {
      id: string;
      display_name: string;
      employee_id: string | null;
    } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<
        { display_name: string; employee_id: string | null }[]
      >`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = {
        id: j.updated_by,
        display_name: u[0]?.display_name ?? "",
        employee_id: u[0]?.employee_id?.trim() ?? null,
      };
    }
    return {
      version: j.version,
      max_cells: j.max_cells,
      updated_at: j.updated_at,
      updated_by,
    };
  }

  /** GET /settings/paste-limit (any signed-in person) */
  async get(_auth: AuthContext) {
    const r = await this.db.tx.$queryRaw<
      { j: MaxCellsJson }[]
    >`SELECT paste_limit_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/paste-limit */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(pasteLimitPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: MaxCellsJson }[]>(Prisma.sql`
      SELECT admin_save_paste_limit(${b.max_cells}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
