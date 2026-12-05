import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { curveSourcePutSchema } from "./curve-source.schema";

interface SourceJson {
  source: string;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Phase 5 (contract 0.15.1190): where the progress curve reads its figures (setting dashboard.curve_source: snapshots, tasks or tasks_reports, default snapshots). Reads need dashboard.view. The write goes through admin_save_curve_source (admin.settings edit for all regions, reason, If-Match, audited).
 * The curve is computed when the card is drawn; no snapshot is stored or rewritten.
 */
@Injectable()
export class CurveSourceService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: SourceJson) {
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
      source: j.source,
      updated_at: j.updated_at,
      updated_by,
    };
  }

  /** GET /settings/dashboard/curve-source */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<
      { j: SourceJson }[]
    >`SELECT curve_source_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/dashboard/curve-source */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(curveSourcePutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SourceJson }[]>(Prisma.sql`
      SELECT admin_save_curve_source(${b.source}::text, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
