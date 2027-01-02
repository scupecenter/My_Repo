import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { forecastMethodPutSchema } from "./forecast-method.schema";
import { VersionedSettingService } from "./versioned-setting.service";

interface MethodJson {
  method: string;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Phase 5 (contract 0.15.474): the method of the dashboard forecast (setting dashboard.forecast_method: mean or linear, default mean). Reads need dashboard.view. The write goes through admin_save_forecast_method (admin.settings edit for all regions, reason, If-Match, audited).
 * The forecast is computed when the card is drawn; no forecast and no snapshot is stored or rewritten.
 */
@Injectable()
export class ForecastMethodService extends VersionedSettingService<MethodJson, typeof forecastMethodPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: forecastMethodPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: MethodJson }[]>`SELECT forecast_method_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: MethodJson }[]>(Prisma.sql`
        SELECT admin_save_forecast_method(${b.method}::text, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: j => ({ method: j.method }),
    });
  }
}
