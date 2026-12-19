import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { snapshotWeekdayPutSchema } from "./snapshot-weekday.schema";
import { VersionedSettingService } from "./versioned-setting.service";

interface WeekdayJson {
  weekday: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Settings review gap 3 (contract 0.15.430): the weekday of the weekly dashboard snapshot (setting dashboard.snapshot_weekday, 0 = Sunday ... 6 = Saturday).
 * Reads need dashboard.view. The write goes through admin_save_snapshot_weekday (admin.settings edit for all regions, reason, If-Match, audited). The nightly
 * job keeps reading the same setting; snapshots already stored are never moved.
 */
@Injectable()
export class SnapshotWeekdayService extends VersionedSettingService<WeekdayJson, typeof snapshotWeekdayPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: snapshotWeekdayPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: WeekdayJson }[]>`SELECT snapshot_weekday_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: WeekdayJson }[]>(Prisma.sql`
        SELECT admin_save_snapshot_weekday(${b.weekday}::int, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: j => ({ weekday: j.weekday }),
    });
  }
}
