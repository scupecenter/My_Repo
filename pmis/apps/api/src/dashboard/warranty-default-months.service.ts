import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import {
  warrantyDefaultMonthsLookupSchema,
  warrantyDefaultMonthsPutSchema,
} from "./warranty-default-months.schema";

interface MonthsJson {
  rows: { contractor: string | null; scope: string | null; months: number }[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * GR-4 follow-up (contract 0.15.1366): the default warranty months by contractor and scope (setting warranty.default_months). Reads need the Warranty / DLP module view.
 * The write goes through admin_save_warranty_default_months (admin.settings edit for all regions, reason, If-Match, audited). The table only prefills the Months field of
 * a new record; no record is created or changed by it.
 */
@Injectable()
export class WarrantyDefaultMonthsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: MonthsJson) {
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
      rows: j.rows,
      updated_at: j.updated_at,
      updated_by,
    };
  }

  /** GET /settings/warranty-default-months */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "warranty_dlp");
    const r = await this.db.tx.$queryRaw<
      { j: MonthsJson }[]
    >`SELECT warranty_default_months_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/warranty-default-months */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(warrantyDefaultMonthsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: MonthsJson }[]>(Prisma.sql`
      SELECT admin_save_warranty_default_months(${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /warranty-dlp/default-months?site_id=&contractor= */
  async lookup(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "warranty_dlp");
    const q = parse(warrantyDefaultMonthsLookupSchema, raw);
    const r = await this.db.tx.$queryRaw<
      { j: { months: number | null; source: string | null } }[]
    >(
      Prisma.sql`SELECT warranty_default_months_for(${q.site_id}::uuid, ${q.contractor ?? null}::text) AS j`,
    );
    return r[0]!.j;
  }
}
