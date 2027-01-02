import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { forecastWindowPutSchema } from "./forecast-window.schema";
import { VersionedSettingService } from "./versioned-setting.service";

interface WeeksJson {
  weeks: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Settings review gap 4 (contract 0.15.431): the number of weeks the dashboard forecast averages the weekly gain over (setting dashboard.forecast_window_weeks, 2 to 12,
 * default 4). Reads need dashboard.view. The write goes through admin_save_forecast_window (admin.settings edit for all regions, reason, If-Match, audited).
 * The forecast is computed when the card is drawn; no forecast and no snapshot is stored or rewritten.
 */
@Injectable()
export class ForecastWindowService extends VersionedSettingService<WeeksJson, typeof forecastWindowPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: forecastWindowPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: WeeksJson }[]>`SELECT forecast_window_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: WeeksJson }[]>(Prisma.sql`
        SELECT admin_save_forecast_window(${b.weeks}::int, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: j => ({ weeks: j.weeks }),
    });
  }
}
