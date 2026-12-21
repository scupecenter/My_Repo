import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { curveSourcePutSchema } from "./curve-source.schema";
import { VersionedSettingService } from "./versioned-setting.service";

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
export class CurveSourceService extends VersionedSettingService<SourceJson, typeof curveSourcePutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: curveSourcePutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: SourceJson }[]>`SELECT curve_source_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: SourceJson }[]>(Prisma.sql`
        SELECT admin_save_curve_source(${b.source}::text, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: j => ({ source: j.source }),
    });
  }
}
