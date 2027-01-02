import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import {
  warrantyDefaultMonthsLookupSchema,
  warrantyDefaultMonthsPutSchema,
} from "./warranty-default-months.schema";
import { VersionedSettingService } from "./versioned-setting.service";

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
export class WarrantyDefaultMonthsService extends VersionedSettingService<MonthsJson, typeof warrantyDefaultMonthsPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "warranty_dlp",
      schema: warrantyDefaultMonthsPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: MonthsJson }[]>`SELECT warranty_default_months_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: MonthsJson }[]>(Prisma.sql`
        SELECT admin_save_warranty_default_months(${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: (j) => ({ rows: j.rows }),
    });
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
